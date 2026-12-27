import { PublicApiValidationError } from "./public-api-contracts";
import { PublicApiIdempotencyConflictError } from "./public-api-errors";

const IDEMPOTENCY_KEY_PATTERN = /^[\x21-\x7E]{8,200}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function requirePublicApiIdempotencyKey(headers: Headers) {
  const key = headers.get("idempotency-key")?.trim() || "";
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new PublicApiValidationError(
      "invalid_request",
      "Provide an Idempotency-Key header containing 8 to 200 visible ASCII characters."
    );
  }
  return key;
}

export function resolvePublicApiIdempotencyState(
  data: Record<string, unknown> | undefined,
  requestHash: string,
  now: number
):
  | { action: "claim" }
  | { action: "replay"; status: number; body: Record<string, unknown> } {
  if (!data || Number(data.expires_at_ms || 0) <= now) {
    return { action: "claim" };
  }
  if (data.request_hash !== requestHash) {
    throw new PublicApiIdempotencyConflictError(
      "This Idempotency-Key was already used with a different request."
    );
  }
  if (data.status === "succeeded" && isRecord(data.response_body)) {
    return {
      action: "replay",
      status: Number(data.response_status || 200),
      body: data.response_body,
    };
  }
  if (data.status === "in_progress" && Number(data.lease_expires_at_ms || 0) > now) {
    throw new PublicApiIdempotencyConflictError(
      "A request with this Idempotency-Key is already in progress."
    );
  }
  return { action: "claim" };
}
