import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Email as a way to talk to your agent.
 *
 * The owner links an address exactly like any other channel (one-time code,
 * posted from the address they want to steer with), and from then on a message
 * from that address is a message to their agent. Email is the easiest channel
 * to forge, so two things are required before anything is trusted:
 *  - the webhook itself is signed (Svix style, as Resend signs its webhooks, or
 *    an HMAC header for a custom forwarder such as an email worker), and
 *  - the forwarder vouches that the sender passed DMARC, or both SPF and DKIM.
 * A message that fails either is dropped, never answered.
 */

const TOLERANCE_MS = 5 * 60_000;
const MAX_TEXT = 4_000;

export type InboundEmail = {
  messageId: string | null;
  from: string;
  subject: string;
  text: string;
};

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Svix signature check (the scheme Resend webhooks use). */
export function verifySvixSignature(body: string, headers: Headers, secret: string, now = Date.now()) {
  const id = headers.get("svix-id") || "";
  const timestamp = headers.get("svix-timestamp") || "";
  const signatures = headers.get("svix-signature") || "";
  if (!secret || !id || !timestamp || !signatures) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(now - seconds * 1000) > TOLERANCE_MS) return false;
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return signatures.split(" ").some((entry) => {
    const [version, value] = entry.split(",");
    return version === "v1" && Boolean(value) && safeEqual(value, expected);
  });
}

/** HMAC check for a custom forwarder: `x-rearvy-signature` is the hex HMAC-SHA256 of the body. */
export function verifyHmacSignature(body: string, headers: Headers, secret: string) {
  const signature = (headers.get("x-rearvy-signature") || "").trim().toLowerCase();
  if (!secret || !signature) return false;
  return safeEqual(signature, createHmac("sha256", secret).update(body).digest("hex"));
}

export function verifyEmailWebhook(body: string, headers: Headers, secret: string, now = Date.now()) {
  return verifySvixSignature(body, headers, secret, now) || verifyHmacSignature(body, headers, secret);
}

/** `Name <a@b.com>` or `a@b.com` to a lowercase address, or null. */
export function normalizeEmailAddress(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /<([^<>\s]+@[^<>\s]+)>/.exec(value) ?? /^\s*([^<>\s,;]+@[^<>\s,;]+)\s*$/.exec(value);
  const address = match?.[1]?.toLowerCase() ?? null;
  return address && address.length <= 254 ? address : null;
}

/** The new part of a reply: everything above the quoted history and the signature. */
export function stripQuotedReply(text: string) {
  const kept: string[] = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith(">")) break;
    if (/^on .{5,200} wrote:?$/i.test(trimmed)) break;
    if (/^-{2,}\s*(original message|forwarded message)/i.test(trimmed)) break;
    if (trimmed === "--" || trimmed === "-- ") break;
    kept.push(line);
  }
  return kept.join("\n").trim().slice(0, MAX_TEXT);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Whether the forwarder says the sender is authentic: an explicit
 * `authenticated: true`, DMARC pass, or SPF and DKIM both passing.
 */
export function senderIsAuthenticated(payload: Record<string, unknown>) {
  if (payload.authenticated === true) return true;
  const headers = record(payload.headers);
  const results = String(headers["authentication-results"] ?? headers["Authentication-Results"] ?? payload.authentication_results ?? "").toLowerCase();
  if (/dmarc=pass/.test(results)) return true;
  return /spf=pass/.test(results) && /dkim=pass/.test(results);
}

/** Reads a Resend `email.received` event or a plain forwarder payload; null if it is unusable or unauthenticated. */
export function parseInboundEmail(payload: unknown): InboundEmail | null {
  const root = record(payload);
  const data = Object.keys(record(root.data)).length > 0 ? record(root.data) : root;
  if (!senderIsAuthenticated({ ...data, ...(root.authenticated === true ? { authenticated: true } : {}) })) return null;
  const from = normalizeEmailAddress(data.from);
  const rawText = typeof data.text === "string" ? data.text : "";
  if (!from || !rawText.trim()) return null;
  const messageId = [data.message_id, data.email_id, root.id].find((value): value is string => typeof value === "string" && value.length > 0);
  return {
    messageId: messageId ?? null,
    from,
    subject: typeof data.subject === "string" ? data.subject.slice(0, 200) : "",
    text: stripQuotedReply(rawText),
  };
}
