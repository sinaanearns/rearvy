import { randomUUID } from "node:crypto";

export const PUBLIC_API_VERSION = "v1";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/**
 * Reuses a caller's safe correlation id or creates one for this API request.
 * Restricting the value keeps attacker-controlled delimiters out of headers
 * and structured logs while still supporting common trace-id formats.
 */
export function resolvePublicApiRequestId(
  headers: Headers,
  createId: () => string = randomUUID
): string {
  const presented = headers.get("x-request-id")?.trim();
  if (presented && REQUEST_ID_PATTERN.test(presented)) return presented;

  const generated = createId().trim();
  return REQUEST_ID_PATTERN.test(generated) ? generated : randomUUID();
}

export function publicApiRequestHeaders(requestId: string) {
  return {
    "X-Rearvy-API-Version": PUBLIC_API_VERSION,
    "X-Request-Id": requestId,
  } as const;
}

