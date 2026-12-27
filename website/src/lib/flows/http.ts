import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

import { FlowError } from "./types";
import type { HttpGateway, HttpRequestSpec, HttpResult } from "./services-types";

/**
 * The HTTP client behind the HTTP request node.
 *
 * Automations run on Rearvy's servers with the owner's authority, so a URL is
 * untrusted input: it must not reach internal services, cloud metadata or the
 * owner's own network. Every hop (including redirects) is resolved, checked
 * against the private address ranges, and the connection is pinned to the
 * address that was checked, so a hostname cannot change its answer between the
 * check and the connect.
 */

function ipv4ToNumber(ip: string): number {
  return ip.split(".").reduce((acc, part) => acc * 256 + Number(part), 0);
}

function inV4(ip: number, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return ((ip & mask) >>> 0) === ((ipv4ToNumber(base) & mask) >>> 0);
}

const BLOCKED_V4: Array<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];

function parseIpv6(ip: string): number[] | null {
  let text = ip.split("%")[0];
  const v4Tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4Tail) {
    const n = ipv4ToNumber(v4Tail[1]);
    text = text.replace(v4Tail[1], `${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (groups.length !== 8) return null;
  const words = groups.map((g) => parseInt(g || "0", 16));
  return words.some((w) => Number.isNaN(w) || w < 0 || w > 0xffff) ? null : words;
}

export function isPrivateAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) {
    const n = ipv4ToNumber(address);
    return BLOCKED_V4.some(([base, bits]) => inV4(n, base, bits));
  }
  if (family === 6) {
    const w = parseIpv6(address);
    if (!w) return true;
    const allZeroPrefix = w.slice(0, 5).every((x) => x === 0);
    if (allZeroPrefix && w[5] === 0xffff) return isPrivateAddress(`${w[6] >> 8}.${w[6] & 255}.${w[7] >> 8}.${w[7] & 255}`); // ::ffff:a.b.c.d
    if (w.slice(0, 6).every((x) => x === 0) && !(w[6] === 0 && w[7] <= 1)) return isPrivateAddress(`${w[6] >> 8}.${w[6] & 255}.${w[7] >> 8}.${w[7] & 255}`); // ::a.b.c.d
    if (w.every((x) => x === 0) || (w.slice(0, 7).every((x) => x === 0) && w[7] === 1)) return true; // :: and ::1
    if (w[0] === 0x64 && w[1] === 0xff9b) return isPrivateAddress(`${w[6] >> 8}.${w[6] & 255}.${w[7] >> 8}.${w[7] & 255}`); // NAT64
    if ((w[0] & 0xfe00) === 0xfc00) return true; // unique local
    if ((w[0] & 0xffc0) === 0xfe80) return true; // link local
    if ((w[0] & 0xff00) === 0xff00) return true; // multicast
    if (w[0] === 0x2001 && w[1] === 0x0db8) return true; // documentation
    if (w[0] === 0x2002) return isPrivateAddress(`${w[1] >> 8}.${w[1] & 255}.${w[2] >> 8}.${w[2] & 255}`); // 6to4
    return false;
  }
  return true;
}

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".intranet"];

export type Resolver = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const defaultResolver: Resolver = async (hostname) => dns.lookup(hostname, { all: true, verbatim: true });

export async function resolvePublicAddress(
  hostname: string,
  options: { resolver?: Resolver; allowPrivate?: boolean } = {}
): Promise<{ address: string; family: 4 | 6 }> {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) throw new FlowError("http", "The URL has no host.");
  if (!options.allowPrivate) {
    if (host === "localhost" || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
      throw new FlowError("http", `Requests to ${host} are not allowed: it is a private or internal name.`);
    }
  }
  const literal = net.isIP(host);
  const records = literal ? [{ address: host, family: literal }] : await (options.resolver ?? defaultResolver)(host).catch(() => {
    throw new FlowError("http", `Could not look up ${host}.`, { retryable: true });
  });
  if (records.length === 0) throw new FlowError("http", `Could not look up ${host}.`, { retryable: true });
  if (!options.allowPrivate && records.some((r) => isPrivateAddress(r.address))) {
    throw new FlowError("http", `Requests to ${host} are not allowed: it points at a private or internal address.`);
  }
  const chosen = records[0];
  return { address: chosen.address, family: chosen.family === 6 ? 6 : 4 };
}

const FORBIDDEN_REQUEST_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer", "proxy-authorization", "proxy-connection"]);
const BINARY_TYPES = /^(image|audio|video|font)\/|application\/(pdf|zip|gzip|octet-stream|x-tar|vnd\.|msword)/i;

function cleanHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/.test(name)) throw new FlowError("validation", `'${name.slice(0, 40)}' is not a valid header name.`);
    if (/[\r\n\0]/.test(value)) throw new FlowError("validation", `Header '${name}' contains a line break.`);
    if (FORBIDDEN_REQUEST_HEADERS.has(name.toLowerCase())) continue;
    out[name] = value;
  }
  return out;
}

type Hop = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };

function requestOnce(
  url: URL,
  method: string,
  headers: Record<string, string>,
  body: Buffer | null,
  pinned: { address: string; family: 4 | 6 },
  limits: { timeoutMs: number; maxBytes: number; signal: AbortSignal }
): Promise<Hop> {
  return new Promise<Hop>((resolve, reject) => {
    const secure = url.protocol === "https:";
    const lib = secure ? https : http;
    const finish = (fn: () => void) => { if (!done) { done = true; fn(); } };
    let done = false;
    const request = lib.request(
      {
        protocol: url.protocol,
        host: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port ? Number(url.port) : secure ? 443 : 80,
        path: `${url.pathname}${url.search}`,
        method,
        headers: { ...headers, ...(body ? { "content-length": String(body.length) } : {}) },
        servername: net.isIP(url.hostname) ? undefined : url.hostname,
        lookup: ((_host: string, opts: { all?: boolean }, cb: (...args: unknown[]) => void) =>
          opts && opts.all ? cb(null, [{ address: pinned.address, family: pinned.family }]) : cb(null, pinned.address, pinned.family)) as never,
        signal: limits.signal,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > limits.maxBytes) {
            response.destroy();
            finish(() => reject(new FlowError("http", `The response is larger than ${Math.round(limits.maxBytes / 1024 / 1024)} MB.`)));
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => finish(() => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) })));
        response.on("error", (error) => finish(() => reject(new FlowError("http", `The connection failed: ${error.message}`, { retryable: true }))));
      }
    );
    request.setTimeout(limits.timeoutMs, () => {
      request.destroy();
      finish(() => reject(new FlowError("timeout", `The request took longer than ${Math.round(limits.timeoutMs / 1000)}s.`, { retryable: true })));
    });
    request.on("error", (error) => {
      if (limits.signal.aborted) return finish(() => reject(new FlowError("canceled", "The request was cancelled.")));
      finish(() => reject(new FlowError("http", `The request failed: ${error.message}`, { retryable: true })));
    });
    if (body) request.write(body);
    request.end();
  });
}

function decode(hop: Hop, maxBytes: number): Buffer {
  const encoding = String(hop.headers["content-encoding"] ?? "").toLowerCase();
  try {
    if (encoding === "gzip" || encoding === "x-gzip") return zlib.gunzipSync(hop.body, { maxOutputLength: maxBytes });
    if (encoding === "deflate") return zlib.inflateSync(hop.body, { maxOutputLength: maxBytes });
    if (encoding === "br") return zlib.brotliDecompressSync(hop.body, { maxOutputLength: maxBytes });
  } catch {
    throw new FlowError("http", "The response was compressed in a way that could not be read, or expands beyond the size limit.");
  }
  return hop.body;
}

export function createSafeHttpGateway(
  options: { resolver?: Resolver; allowPrivateAddresses?: boolean } = {}
): HttpGateway {
  return {
    async request(spec: HttpRequestSpec): Promise<HttpResult> {
      const started = Date.now();
      let url: URL;
      try {
        url = new URL(spec.url);
      } catch {
        throw new FlowError("validation", `'${spec.url.slice(0, 80)}' is not a valid URL.`);
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new FlowError("validation", "Only http and https URLs are allowed.");
      if (url.username || url.password) throw new FlowError("validation", "Put credentials in an authentication setting, not in the URL.");
      for (const [key, value] of Object.entries(spec.query)) url.searchParams.set(key, value);

      let method = spec.method.toUpperCase();
      const headers = cleanHeaders({
        "user-agent": "RearvyAutomation/1.0 (+https://rearvy.com)",
        accept: "application/json, text/plain;q=0.9, */*;q=0.8",
        "accept-encoding": "gzip, deflate, br",
        ...spec.headers,
      });
      let body: Buffer | null = null;
      if (spec.body.kind === "json") {
        body = Buffer.from(JSON.stringify(spec.body.value ?? null));
        headers["content-type"] ??= "application/json";
      } else if (spec.body.kind === "form") {
        body = Buffer.from(new URLSearchParams(spec.body.value).toString());
        headers["content-type"] ??= "application/x-www-form-urlencoded";
      } else if (spec.body.kind === "text") {
        body = Buffer.from(spec.body.value);
        headers["content-type"] ??= spec.body.contentType;
      }
      if (body && (method === "GET" || method === "HEAD")) {
        throw new FlowError("validation", `${method} requests cannot carry a body. Use POST, PUT or PATCH.`);
      }
      if (body && body.length > 1024 * 1024) throw new FlowError("limit", "The request body is larger than 1 MB.");

      let hop: Hop | null = null;
      for (let redirects = 0; ; redirects += 1) {
        const pinned = await resolvePublicAddress(url.hostname, { resolver: options.resolver, allowPrivate: options.allowPrivateAddresses });
        const remaining = spec.timeoutMs - (Date.now() - started);
        if (remaining <= 0) throw new FlowError("timeout", "The request took too long.", { retryable: true });
        hop = await requestOnce(url, method, headers, body, pinned, { timeoutMs: remaining, maxBytes: spec.maxBytes, signal: spec.signal });
        const location = hop.headers.location;
        const redirecting = [301, 302, 303, 307, 308].includes(hop.status) && typeof location === "string";
        if (!redirecting || !spec.followRedirects) break;
        if (redirects >= 5) throw new FlowError("http", "The server redirected too many times.");
        const next = new URL(location as string, url);
        if (next.protocol !== "http:" && next.protocol !== "https:") throw new FlowError("http", "A redirect pointed at a non-web address.");
        if (next.host !== url.host) {
          // Credentials never follow a request to a different site.
          for (const name of Object.keys(headers)) if (/^(authorization|cookie|x-api-key|x-auth-token)$/i.test(name)) delete headers[name];
        }
        if (hop.status === 303 || ((hop.status === 301 || hop.status === 302) && method === "POST")) {
          method = "GET";
          body = null;
          delete headers["content-type"];
        }
        url = next;
      }

      const raw = decode(hop, spec.maxBytes);
      const contentType = String(hop.headers["content-type"] ?? "");
      let parsed: unknown;
      if (spec.method === "HEAD" || raw.length === 0) parsed = null;
      else if (BINARY_TYPES.test(contentType)) parsed = { binary: true, contentType, bytes: raw.length };
      else {
        const text = raw.toString("utf8");
        const wantJson = spec.responseFormat === "json" || (spec.responseFormat === "auto" && /json/i.test(contentType));
        if (wantJson) {
          try { parsed = JSON.parse(text); } catch {
            if (spec.responseFormat === "json") throw new FlowError("http", "The response was not valid JSON.");
            parsed = text;
          }
        } else parsed = text;
      }

      const outHeaders: Record<string, string> = {};
      for (const [name, value] of Object.entries(hop.headers).slice(0, 40)) {
        if (name === "set-cookie" || value === undefined) continue;
        outHeaders[name] = String(Array.isArray(value) ? value.join(", ") : value).slice(0, 500);
      }
      return {
        status: hop.status,
        ok: hop.status >= 200 && hop.status < 300,
        headers: outHeaders,
        body: parsed,
        url: url.toString(),
        bytes: raw.length,
        durationMs: Date.now() - started,
      };
    },
  };
}
