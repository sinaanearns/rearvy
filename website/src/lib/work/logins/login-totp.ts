import { createHmac } from "node:crypto";

/**
 * Authenticator codes (RFC 6238 TOTP) for a saved login.
 *
 * A second factor is only useful if a worker can finish the sign-in it started,
 * so a login may carry the authenticator secret next to its password. It follows
 * the same rule as the password: it is sealed at rest, a model only ever sees the
 * placeholder, the code is computed at the moment the browser types it, only on
 * the login's own site, and the code is scrubbed from every log afterwards.
 */

export type TotpAlgorithm = "SHA1" | "SHA256" | "SHA512";

export type TotpConfig = {
  /** Base32 secret, upper-case, without padding or spaces. */
  secret: string;
  digits: 6 | 7 | 8;
  period: number;
  algorithm: TotpAlgorithm;
};

export class TotpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TotpError";
  }
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const MIN_SECRET_BYTES = 10; // RFC 4226 asks for at least 128 bits; 80 is the floor real services still use.
const MAX_SECRET_CHARS = 256;

/** Decodes RFC 4648 base32. Throws on any character outside the alphabet. */
export function decodeBase32(input: string): Buffer {
  const clean = input.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  if (!clean) throw new TotpError("The authenticator secret is empty.");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index === -1) throw new TotpError("The authenticator secret is not valid base32.");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

function normalizeAlgorithm(value: unknown): TotpAlgorithm {
  const upper = typeof value === "string" ? value.trim().toUpperCase().replace("-", "") : "SHA1";
  if (upper === "SHA1" || upper === "SHA256" || upper === "SHA512") return upper;
  throw new TotpError("That authenticator algorithm is not supported.");
}

/**
 * Accepts either a bare base32 secret (what most sites show under "can't scan
 * the code?") or the full `otpauth://totp/...` link from the QR code, which also
 * carries digits, period and algorithm.
 */
export function parseTotpInput(input: unknown): TotpConfig {
  if (typeof input !== "string" || !input.trim()) {
    throw new TotpError("An authenticator secret is required.");
  }
  const raw = input.trim();
  if (raw.length > 2_048) throw new TotpError("That authenticator secret is too long.");

  let secret = raw;
  let digits = 6;
  let period = 30;
  let algorithm: TotpAlgorithm = "SHA1";

  if (/^otpauth:\/\//i.test(raw)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new TotpError("That authenticator link is not valid.");
    }
    if (url.hostname.toLowerCase() !== "totp") {
      throw new TotpError("Only time-based authenticator codes are supported.");
    }
    secret = url.searchParams.get("secret") ?? "";
    const digitsParam = url.searchParams.get("digits");
    const periodParam = url.searchParams.get("period");
    if (digitsParam !== null) digits = Number(digitsParam);
    if (periodParam !== null) period = Number(periodParam);
    algorithm = normalizeAlgorithm(url.searchParams.get("algorithm") ?? "SHA1");
  }

  const normalized = secret.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  if (!normalized || normalized.length > MAX_SECRET_CHARS) {
    throw new TotpError("An authenticator secret is required.");
  }
  if (decodeBase32(normalized).length < MIN_SECRET_BYTES) {
    throw new TotpError("That authenticator secret is too short to be real.");
  }
  if (digits !== 6 && digits !== 7 && digits !== 8) {
    throw new TotpError("Authenticator codes must be 6, 7 or 8 digits.");
  }
  if (!Number.isInteger(period) || period < 10 || period > 120) {
    throw new TotpError("That authenticator period is not supported.");
  }
  return { secret: normalized, digits, period, algorithm };
}

function hotp(key: Buffer, counter: bigint, digits: number, algorithm: TotpAlgorithm) {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(counter);
  const digest = createHmac(algorithm.toLowerCase(), key).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/** The code valid at `nowMs`, shifted by whole periods (`windowOffset`) when needed. */
export function generateTotp(config: TotpConfig, nowMs: number = Date.now(), windowOffset = 0): string {
  const counter = BigInt(Math.floor(nowMs / 1000 / config.period) + windowOffset);
  return hotp(decodeBase32(config.secret), counter, config.digits, config.algorithm);
}

/** Seconds left before the current code changes. A step that would straddle the edge waits. */
export function secondsUntilNextCode(config: TotpConfig, nowMs: number = Date.now()) {
  const elapsed = (nowMs / 1000) % config.period;
  return config.period - elapsed;
}

/**
 * Every code a log line could plausibly carry: the previous, current and next
 * window. Used to scrub text, never to authenticate anything.
 */
export function recentTotpCodes(config: TotpConfig, nowMs: number = Date.now()) {
  return [-1, 0, 1].map((offset) => generateTotp(config, nowMs, offset));
}
