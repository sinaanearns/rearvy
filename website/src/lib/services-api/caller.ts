import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  checkPublicApiRateLimit,
  publicApiRateLimitHeaders,
  type PublicApiRateLimitBucket,
} from "@/lib/developer/public-api-rate-limit";
import { publicApiRequestHeaders } from "@/lib/developer/public-api-request-context";
import type { ServiceCaller } from "./hosted-calls";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

function refuse(requestId: string, status: number, type: string, message: string, extra: Record<string, string> = {}) {
  return NextResponse.json(
    { error: { type, message } },
    { status, headers: { ...NO_STORE, ...publicApiRequestHeaders(requestId), ...extra } }
  );
}

/**
 * Who is calling the services API, and for whom: a person's own Rearvy API key
 * with the `tools` scope, acting as themselves. Each caller gets its own rate
 * limit.
 */
export async function requireServiceCaller(
  request: NextRequest,
  bucket: PublicApiRateLimitBucket
): Promise<{ caller: ServiceCaller; requestId: string; error: null } | { caller: null; requestId: string; error: NextResponse }> {
  const auth = await requireRearvyApiKey(request, { requiredScope: "tools", rateLimitBucket: bucket });
  if (auth.error) return { caller: null, requestId: auth.requestId, error: auth.error };
  const requestId = auth.requestId;
  const caller: ServiceCaller = {
    userId: auth.apiKey.userId,
    callerId: `key:${auth.apiKey.id}`,
    callerName: auth.apiKey.label,
  };

  const subject = createHash("sha256").update(caller.userId).digest("hex").slice(0, 32);
  const rateLimit = await checkPublicApiRateLimit(`services:${caller.callerId}:${subject}`, bucket);
  if (!rateLimit.success) {
    return {
      caller: null,
      requestId,
      error: refuse(
        requestId,
        429,
        "rate_limit_exceeded",
        "The Rearvy services rate limit was reached. Retry after the indicated delay.",
        publicApiRateLimitHeaders(rateLimit)
      ),
    };
  }
  return { caller, requestId, error: null };
}

export function servicesApiJson(requestId: string, body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...publicApiRequestHeaders(requestId) } });
}
