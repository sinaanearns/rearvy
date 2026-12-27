import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

import { ChannelBackendError } from "./types";

export const CHANNEL_USER_AGENT =
  "Mozilla/5.0 (compatible; RearvyChannels/1.0; +https://rearvy.com)";

// ---------------------------------------------------------------------------
// Address classification
// ---------------------------------------------------------------------------

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  return octets.every((octet) => octet >= 0 && octet <= 255) ? octets : null;
}

function isNonPublicIpv4([a, b, c]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function parseIpv6(raw: string): number[] | null {
  let text = raw.split("%")[0].toLowerCase();

  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted) {
    const octets = parseIpv4(dotted[1]);
    if (!octets) return null;
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    text = `${text.slice(0, -dotted[1].length)}${high}:${low}`;
  }

  const halves = text.split("::");
  if (halves.length > 2) return null;

  const toGroups = (part: string) => (part === "" ? [] : part.split(":"));
  const head = toGroups(halves[0]);
  const tail = halves.length === 2 ? toGroups(halves[1]) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 1) return null;

  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill("0"), ...tail];
  if (groups.length !== 8) return null;

  const values = groups.map((group) =>
    /^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN
  );
  return values.every((value) => Number.isInteger(value)) ? values : null;
}

function isNonPublicIpv6(g: number[]): boolean {
  const embeddedV4 = (high: number, low: number) =>
    isNonPublicIpv4([high >> 8, high & 0xff, low >> 8, low & 0xff]);

  // ::, ::1 and the deprecated IPv4-compatible range all start with six zero groups.
  if (g.slice(0, 6).every((group) => group === 0)) return true;
  // IPv4-mapped (::ffff:a.b.c.d) is judged by the address it wraps.
  if (g.slice(0, 5).every((group) => group === 0) && g[5] === 0xffff) {
    return embeddedV4(g[6], g[7]);
  }
  // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) also wrap an IPv4 address.
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((group) => group === 0)) {
    return embeddedV4(g[6], g[7]);
  }
  if (g[0] === 0x2002) return embeddedV4(g[1], g[2]);

  return (
    (g[0] & 0xfe00) === 0xfc00 || // unique local
    (g[0] & 0xffc0) === 0xfe80 || // link local
    (g[0] & 0xffc0) === 0xfec0 || // site local (deprecated)
    (g[0] & 0xff00) === 0xff00 || // multicast
    (g[0] === 0x2001 && g[1] === 0x0db8) || // documentation
    (g[0] === 0x2001 && g[1] === 0) // Teredo
  );
}

/** True for loopback, private, link-local, reserved and otherwise non-public addresses. */
export function isNonPublicAddress(address: string): boolean {
  const version = net.isIP(address);
  if (version === 4) {
    const octets = parseIpv4(address);
    return octets ? isNonPublicIpv4(octets) : true;
  }
  if (version === 6) {
    const groups = parseIpv6(address);
    return groups ? isNonPublicIpv6(groups) : true;
  }
  return true;
}

function hostnameLooksInternal(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".home.arpa") ||
    !host.includes(".")
  );
}

/**
 * Cheap static checks on a user-supplied URL: scheme, credentials, port and a
 * hostname that is not obviously internal. Resolved addresses are checked
 * separately, at connection time, by {@link guardedLookup}.
 */
export function assertPublicChannelUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ChannelBackendError(
      "That is not a valid URL. Use a full https:// link.",
      "invalid_target",
      { fatal: true }
    );
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ChannelBackendError("Only http and https links can be read.", "invalid_target", {
      fatal: true,
    });
  }
  if (url.username || url.password) {
    throw new ChannelBackendError(
      "Links with embedded credentials are not allowed.",
      "invalid_target",
      { fatal: true }
    );
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw new ChannelBackendError("Only the standard web ports are allowed.", "blocked", {
      fatal: true,
    });
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const isLiteral = net.isIP(hostname) !== 0;
  if (isLiteral ? isNonPublicAddress(hostname) : hostnameLooksInternal(hostname)) {
    throw new ChannelBackendError(
      "Local and private-network addresses are not allowed.",
      "blocked",
      { fatal: true }
    );
  }

  return url;
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number
) => void;

/**
 * DNS lookup that refuses to hand the socket a non-public address. It runs for
 * every connection, including each redirect hop, so a hostname that resolves
 * to an internal address (or flips to one between checks) is rejected at the
 * moment of connecting rather than only at validation time.
 */
export function guardedLookup(
  hostname: string,
  options: { all?: boolean; family?: number; hints?: number },
  callback: LookupCallback
): void {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, [], undefined);
      return;
    }

    const list = addresses as LookupAddress[];
    if (list.length === 0 || list.some((entry) => isNonPublicAddress(entry.address))) {
      const blocked = Object.assign(
        new Error("Host resolves to a non-public address."),
        { code: "EBLOCKED" }
      ) as NodeJS.ErrnoException;
      callback(blocked, [], undefined);
      return;
    }

    if (options.all) {
      callback(null, list);
      return;
    }
    callback(null, list[0].address, list[0].family);
  });
}

// ---------------------------------------------------------------------------
// Public fetch (user-supplied URLs)
// ---------------------------------------------------------------------------

export interface PublicFetchResult {
  status: number;
  url: string;
  contentType: string;
  text: string;
}

export interface PublicFetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  accept?: string;
  signal?: AbortSignal;
}

function decodeBody(buffer: Buffer, encoding: string | undefined): Buffer {
  switch ((encoding ?? "").toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return zlib.gunzipSync(buffer);
    case "deflate":
      return zlib.inflateSync(buffer);
    case "br":
      return zlib.brotliDecompressSync(buffer);
    default:
      return buffer;
  }
}

function requestOnce(
  url: URL,
  options: Required<Pick<PublicFetchOptions, "maxBytes" | "timeoutMs">> &
    Pick<PublicFetchOptions, "accept" | "signal">
): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const request = transport.request(
      url,
      {
        method: "GET",
        lookup: guardedLookup as unknown as net.LookupFunction,
        timeout: options.timeoutMs,
        headers: {
          "User-Agent": CHANNEL_USER_AGENT,
          Accept: options.accept ?? "*/*",
          "Accept-Encoding": "gzip, deflate, br",
        },
        signal: options.signal,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let received = 0;

        response.on("data", (chunk: Buffer) => {
          received += chunk.length;
          if (received > options.maxBytes) {
            request.destroy(
              new ChannelBackendError(
                "The response is larger than the allowed size.",
                "blocked",
                { fatal: true }
              )
            );
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          try {
            resolve({
              status: response.statusCode ?? 0,
              headers: response.headers,
              body: decodeBody(
                Buffer.concat(chunks),
                response.headers["content-encoding"]
              ),
            });
          } catch (error) {
            reject(error);
          }
        });
        response.on("error", reject);
      }
    );

    request.on("timeout", () => request.destroy(new Error("The request timed out.")));
    request.on("error", reject);
    request.end();
  });
}

/**
 * GET a URL a user or a page supplied. Only public hosts are reachable: the
 * URL is validated, every connection is DNS-guarded, and each redirect hop is
 * validated again. The body is size-capped and decoded as UTF-8 text.
 */
export async function fetchPublicText(
  rawUrl: string,
  options: PublicFetchOptions = {}
): Promise<PublicFetchResult> {
  const maxBytes = options.maxBytes ?? 2_000_000;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxRedirects = options.maxRedirects ?? 4;

  let current = assertPublicChannelUrl(rawUrl);

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    let response: Awaited<ReturnType<typeof requestOnce>>;
    try {
      response = await requestOnce(current, {
        maxBytes,
        timeoutMs,
        accept: options.accept,
        signal: options.signal,
      });
    } catch (error) {
      if (error instanceof ChannelBackendError) throw error;
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "EBLOCKED") {
        throw new ChannelBackendError(
          "Local and private-network addresses are not allowed.",
          "blocked",
          { fatal: true }
        );
      }
      throw new ChannelBackendError(
        error instanceof Error ? error.message : "The request failed.",
        "unavailable"
      );
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.location;
      if (!location) {
        throw new ChannelBackendError("The server redirected without a location.", "failed");
      }
      current = assertPublicChannelUrl(new URL(location, current).toString());
      continue;
    }

    return {
      status: response.status,
      url: current.toString(),
      contentType: String(response.headers["content-type"] ?? ""),
      text: response.body.toString("utf8"),
    };
  }

  throw new ChannelBackendError("The link redirected too many times.", "failed");
}

// ---------------------------------------------------------------------------
// API fetch (fixed, trusted hosts)
// ---------------------------------------------------------------------------

export interface ApiFetchOptions {
  headers?: Record<string, string>;
  method?: "GET" | "POST";
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

export interface ApiFetchResult {
  status: number;
  headers: Headers;
  text: string;
}

/**
 * Request to a host the code itself chose (GitHub, Reddit, Algolia, YouTube).
 * Not for user-supplied URLs — use {@link fetchPublicText} for those.
 */
export async function fetchApi(
  url: string,
  options: ApiFetchOptions = {}
): Promise<ApiFetchResult> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 15_000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      body: options.body,
      headers: { "User-Agent": CHANNEL_USER_AGENT, ...options.headers },
      signal,
      redirect: "follow",
    });
  } catch (error) {
    throw new ChannelBackendError(
      error instanceof Error ? error.message : "The request failed.",
      "unavailable"
    );
  }

  const maxBytes = options.maxBytes ?? 4_000_000;
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > maxBytes) {
    await response.body?.cancel();
    throw new ChannelBackendError("The response is larger than the allowed size.", "blocked", {
      fatal: true,
    });
  }

  const text = await response.text();
  if (text.length > maxBytes) {
    throw new ChannelBackendError("The response is larger than the allowed size.", "blocked", {
      fatal: true,
    });
  }

  return { status: response.status, headers: response.headers, text };
}

export function parseJson<T>(text: string, what: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ChannelBackendError(`${what} returned a response that is not valid JSON.`, "failed");
  }
}

// ---------------------------------------------------------------------------
// Small TTL cache
// ---------------------------------------------------------------------------

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * A bounded in-memory cache for unauthenticated public reads. GitHub's
 * anonymous limit is shared by every user of a server, so repeated reads of
 * the same repository must not each spend it.
 */
export class TtlCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries: number
  ) {}

  get(key: string, now = Date.now()): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, now = Date.now()): void {
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.set(key, { value, expiresAt: now + this.ttlMs });
  }
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

export function clip(value: string | null | undefined, maxChars: number): string {
  const text = (value ?? "").trim();
  return text.length > maxChars ? `${text.slice(0, maxChars - 1).trimEnd()}…` : text;
}
