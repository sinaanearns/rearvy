import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifies a `Stripe-Signature` header against the raw request body.
 *
 * Stripe signs `${timestamp}.${rawBody}` with HMAC-SHA256 and sends the result
 * in a header shaped like `t=1719000000,v1=<hex>,v1=<hex>`. A webhook that
 * skips this check is an unauthenticated write endpoint: anyone who learns the
 * URL can post fabricated payment events.
 *
 * Implemented directly rather than through the `stripe` SDK, which this project
 * does not depend on. The scheme is stable and fully specified by Stripe.
 */
export const DEFAULT_STRIPE_TOLERANCE_SECONDS = 300;

export type StripeSignatureVerification =
  | { verified: true }
  | { verified: false; reason: string };

type ParsedSignatureHeader = {
  timestamp: number | null;
  signatures: string[];
};

export function parseStripeSignatureHeader(header: unknown): ParsedSignatureHeader {
  if (typeof header !== "string" || !header.trim()) {
    return { timestamp: null, signatures: [] };
  }

  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of header.split(",")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;

    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!value) continue;

    if (key === "t") {
      const parsed = Number(value);
      // Stripe sends whole seconds; anything else is malformed.
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        timestamp = parsed;
      }
    } else if (key === "v1") {
      signatures.push(value);
    }
  }

  return { timestamp, signatures };
}

function hexEquals(left: string, right: string): boolean {
  if (left.length !== right.length || !/^[0-9a-f]+$/i.test(left)) {
    return false;
  }
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

export function verifyStripeWebhookSignature(input: {
  rawBody: string;
  header: unknown;
  secret: string;
  /** Seconds since the epoch; injected so the check is testable. */
  nowSeconds: number;
  toleranceSeconds?: number;
}): StripeSignatureVerification {
  const { rawBody, header, secret, nowSeconds } = input;
  const tolerance = input.toleranceSeconds ?? DEFAULT_STRIPE_TOLERANCE_SECONDS;

  if (!secret) {
    return { verified: false, reason: "missing_secret" };
  }

  const { timestamp, signatures } = parseStripeSignatureHeader(header);
  if (timestamp === null || signatures.length === 0) {
    return { verified: false, reason: "malformed_signature_header" };
  }

  // Reject stale and future-dated events so a captured request cannot be
  // replayed later.
  if (Math.abs(nowSeconds - timestamp) > tolerance) {
    return { verified: false, reason: "timestamp_outside_tolerance" };
  }

  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");

  // Stripe may send several v1 signatures during a secret rotation.
  const matched = signatures.some((candidate) => hexEquals(candidate, expected));
  return matched ? { verified: true } : { verified: false, reason: "signature_mismatch" };
}
