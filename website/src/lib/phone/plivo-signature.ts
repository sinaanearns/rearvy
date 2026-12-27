import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifies that a webhook really came from Plivo (X-Plivo-Signature-V3), per
 * Plivo's documented scheme. The signed string is:
 *
 *   <full URL, including scheme, host, port and query>
 *   . <POST parameters sorted by name, each as name+value, case-sensitive sort>   (POST only)
 *   . <nonce from X-Plivo-Signature-V3-Nonce>
 *
 * signed with HMAC-SHA256 using the account's auth token and base64-encoded.
 * When more than one auth token is active Plivo sends a comma-separated list of
 * signatures, and any one matching is enough. Without a valid signature a
 * request is rejected: anyone could otherwise post a fake STOP message and
 * silently opt real customers out.
 */

export function plivoSignedString(input: {
  method: string;
  url: string;
  nonce: string;
  params?: Record<string, string>;
}): string {
  const isPost = input.method.toUpperCase() === "POST";
  let signed = input.url;
  if (isPost) {
    const names = Object.keys(input.params ?? {}).sort();
    signed += `.${names.map((name) => `${name}${(input.params ?? {})[name]}`).join("")}`;
  }
  return `${signed}.${input.nonce}`;
}

export function computePlivoSignature(authToken: string, signed: string): string {
  return createHmac("sha256", authToken).update(signed).digest("base64");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function verifyPlivoSignature(input: {
  authToken: string;
  method: string;
  url: string;
  nonce: string | null;
  /** The X-Plivo-Signature-V3 (or -Ma-V3) header value, possibly a comma-separated list. */
  signatureHeader: string | null;
  params?: Record<string, string>;
}): boolean {
  if (!input.authToken || !input.nonce || !input.signatureHeader) return false;
  const expected = computePlivoSignature(
    input.authToken,
    plivoSignedString({ method: input.method, url: input.url, nonce: input.nonce, params: input.params })
  );
  return input.signatureHeader
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .some((candidate) => safeEqual(candidate, expected));
}
