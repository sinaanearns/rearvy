import { NextResponse } from "next/server";

import { PublicApiValidationError } from "./public-api-contracts";
import { PublicApiIdempotencyConflictError } from "./public-api-errors";
import {
  publicApiRateLimitHeaders,
  type PublicApiRateLimitResult,
} from "./public-api-rate-limit";
import {
  publicApiRequestHeaders,
  resolvePublicApiRequestId,
} from "./public-api-request-context";

export class PublicApiBodyError extends Error {
  constructor(
    readonly code: "invalid_request" | "request_too_large",
    message: string,
    readonly status: 400 | 413
  ) {
    super(message);
    this.name = "PublicApiBodyError";
  }
}

export async function readPublicApiJson(
  request: Request,
  maxBytes = 2 * 1024 * 1024
): Promise<Record<string, unknown>> {
  const declaredLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new PublicApiBodyError(
      "request_too_large",
      `Request body cannot exceed ${maxBytes} bytes.`,
      413
    );
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    throw new PublicApiBodyError(
      "request_too_large",
      `Request body cannot exceed ${maxBytes} bytes.`,
      413
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new PublicApiBodyError("invalid_request", "Invalid JSON body.", 400);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PublicApiBodyError(
      "invalid_request",
      "Request body must be a JSON object.",
      400
    );
  }

  return parsed as Record<string, unknown>;
}

export function publicApiJson(
  data: unknown,
  options: {
    status?: number;
    rateLimit?: PublicApiRateLimitResult | null;
    headers?: HeadersInit;
    requestId?: string;
  } = {}
) {
  const headers = new Headers(options.headers);
  const requestId = options.requestId ?? resolvePublicApiRequestId(new Headers());
  headers.set("Cache-Control", "private, no-store");
  for (const [name, value] of Object.entries(publicApiRequestHeaders(requestId))) {
    headers.set(name, value);
  }
  if (options.rateLimit) {
    for (const [name, value] of Object.entries(
      publicApiRateLimitHeaders(options.rateLimit)
    )) {
      headers.set(name, value);
    }
  }
  return NextResponse.json(data, {
    status: options.status ?? 200,
    headers,
  });
}

export function publicApiErrorResponse(
  error: unknown,
  fallbackMessage: string,
  options: {
    rateLimit?: PublicApiRateLimitResult | null;
    log?: (error: unknown) => void;
    requestId?: string;
  } = {}
) {
  if (error instanceof PublicApiValidationError) {
    return publicApiJson(
      {
        error: {
          type: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
      },
      { status: error.status, rateLimit: options.rateLimit, requestId: options.requestId }
    );
  }

  if (error instanceof PublicApiBodyError) {
    return publicApiJson(
      { error: { type: error.code, message: error.message } },
      { status: error.status, rateLimit: options.rateLimit, requestId: options.requestId }
    );
  }

  if (error instanceof PublicApiIdempotencyConflictError) {
    return publicApiJson(
      { error: { type: "idempotency_conflict", message: error.message } },
      { status: error.status, rateLimit: options.rateLimit, requestId: options.requestId }
    );
  }

  // Paid work beyond the credit this request held was refused (see
  // api-usage-meter.ts). Matched by name to keep this module free of billing
  // imports.
  if (error instanceof Error && error.name === "ApiUsageBudgetExceededError") {
    return publicApiJson(
      { error: { type: "credit_hold_exceeded", message: error.message } },
      { status: 402, rateLimit: options.rateLimit, requestId: options.requestId }
    );
  }

  options.log?.(error);
  return publicApiJson(
    { error: { type: "internal_error", message: fallbackMessage } },
    { status: 500, rateLimit: options.rateLimit, requestId: options.requestId }
  );
}
