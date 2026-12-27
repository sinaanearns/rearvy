import { NextResponse, type NextRequest } from "next/server";
import {
  REARVY_API_KEY_IDENTITY,
  REARVY_API_KEY_NAME,
  REARVY_API_KEY_PREFIX,
  extractRearvyApiKey,
  hasPresentedRearvyApiCredential,
  hasRearvyApiKeyScope,
  type RearvyApiKeyScope,
} from "./rearvy-api-key";
import { recordApiKeyUsage, verifyApiKey, type VerifiedApiKey } from "./api-key-store";
import {
  checkPublicApiRateLimit,
  publicApiRateLimitHeaders,
  type PublicApiRateLimitBucket,
  type PublicApiRateLimitResult,
} from "./public-api-rate-limit";
import {
  publicApiRequestHeaders,
  resolvePublicApiRequestId,
} from "./public-api-request-context";

export type RequireRearvyApiKeyOptions = {
  requiredScope?: RearvyApiKeyScope;
  rateLimitBucket?: PublicApiRateLimitBucket;
};

const PRIVATE_NO_STORE_HEADERS = { "Cache-Control": "private, no-store" } as const;

function privateResponseHeaders(
  requestId: string,
  extra: Record<string, string> = {}
) {
  return {
    ...publicApiRequestHeaders(requestId),
    ...PRIVATE_NO_STORE_HEADERS,
    ...extra,
  };
}

export function withPublicApiRateLimitHeaders(
  response: NextResponse,
  rateLimit: PublicApiRateLimitResult,
  requestId?: string
) {
  for (const [name, value] of Object.entries(publicApiRateLimitHeaders(rateLimit))) {
    response.headers.set(name, value);
  }
  if (requestId) {
    for (const [name, value] of Object.entries(publicApiRequestHeaders(requestId))) {
      response.headers.set(name, value);
    }
  }
  return response;
}

/**
 * Authenticates a public `/api/v1/*` request with a Rearvy API key. Usage is
 * recorded on the way through, so callers can see their own traffic in the
 * API keys tab without a separate metering path.
 */
export async function requireRearvyApiKey(
  request: NextRequest,
  options: RequireRearvyApiKeyOptions = {}
): Promise<
  | { apiKey: VerifiedApiKey; rateLimit: PublicApiRateLimitResult; requestId: string; error: null }
  | { apiKey: null; rateLimit: null; requestId: string; error: NextResponse }
> {
  const requestId = resolvePublicApiRequestId(request.headers);
  const presented = extractRearvyApiKey(request.headers);

  if (!presented) {
    const credentialPresented = hasPresentedRearvyApiCredential(request.headers);
    return {
      apiKey: null,
      rateLimit: null,
      requestId,
      error: NextResponse.json(
        {
          error: {
            type: credentialPresented ? "invalid_api_key" : "missing_api_key",
            message: credentialPresented
              ? `The supplied credential is not a valid ${REARVY_API_KEY_NAME}.`
              : `Provide a ${REARVY_API_KEY_NAME} as \`Authorization: Bearer ${REARVY_API_KEY_PREFIX}…\`. Create one in Settings › API keys; it includes $5 of API credit every day.`,
          },
          identity: REARVY_API_KEY_IDENTITY,
        },
        { status: 401, headers: privateResponseHeaders(requestId) }
      ),
    };
  }

  const apiKey = await verifyApiKey(presented);

  if (!apiKey) {
    return {
      apiKey: null,
      rateLimit: null,
      requestId,
      error: NextResponse.json(
        {
          error: {
            type: "invalid_api_key",
            message: `That ${REARVY_API_KEY_NAME} is not valid or has been revoked.`,
          },
          identity: REARVY_API_KEY_IDENTITY,
        },
        { status: 401, headers: privateResponseHeaders(requestId) }
      ),
    };
  }

  if (
    options.requiredScope &&
    !hasRearvyApiKeyScope(apiKey.scopes, options.requiredScope)
  ) {
    return {
      apiKey: null,
      rateLimit: null,
      requestId,
      error: NextResponse.json(
        {
          error: {
            type: "insufficient_scope",
            message: `This ${REARVY_API_KEY_NAME} does not grant the '${options.requiredScope}' scope.`,
          },
        },
        { status: 403, headers: privateResponseHeaders(requestId) }
      ),
    };
  }

  const rateLimit = await checkPublicApiRateLimit(
    apiKey.id,
    options.rateLimitBucket ?? "read"
  );
  if (!rateLimit.success) {
    return {
      apiKey: null,
      rateLimit: null,
      requestId,
      error: NextResponse.json(
        {
          error: {
            type: "rate_limit_exceeded",
            message: "The Rearvy API rate limit was reached. Retry after the indicated delay.",
          },
        },
        {
          status: 429,
          headers: privateResponseHeaders(requestId, publicApiRateLimitHeaders(rateLimit)),
        }
      ),
    };
  }

  void recordApiKeyUsage(apiKey.id);

  return { apiKey, rateLimit, requestId, error: null };
}

/**
 * Scopes an unidentified caller gets.
 *
 * Model inference only. `tools`, `knowledge`, and `automations` are absent by
 * construction, and the routes that serve them keep using
 * `requireRearvyApiKey` — so there is no path, scope check or not, by which an
 * anonymous request reaches a Rearvy user's connected accounts, documents, or
 * scheduled work.
 */
export const ANONYMOUS_API_SCOPES = ["chat", "models", "vision"] as const;

/**
 * Anonymous inference is deliberately opt-in. A pay-as-you-go key would be
 * bypassable if a caller could simply omit it, so hosted anonymous traffic is
 * only enabled for an explicitly configured sandbox.
 */
export function anonymousInferenceEnabled(
  environment: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  return environment.REARVY_ANONYMOUS_INFERENCE === "1";
}

/**
 * Best-effort client address, used only as a rate-limit key.
 *
 * These headers are spoofable by anyone talking to the origin directly, so this
 * is a speed bump for casual abuse, not an identity. Behind a proxy that sets
 * `x-forwarded-for` correctly it is accurate for ordinary traffic.
 */
export function anonymousRateLimitKey(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  const address = first || request.headers.get("x-real-ip")?.trim() || "unknown";
  return `anon:${address}`;
}

/**
 * A caller of the inference endpoints: either a real key or an anonymous one.
 *
 * `userId` is null for anonymous callers, which is what keeps tenant-scoped
 * work impossible rather than merely forbidden — there is no account to scope to.
 */
export type PublicApiCaller = {
  id: string;
  userId: string | null;
  label: string;
  scopes: readonly string[];
  anonymous: boolean;
};

/**
 * Authenticates an inference request, allowing anonymous access.
 *
 * When the explicit sandbox switch is on, a request with no credential is
 * served rather than refused. A request that *does* present a key
 * is still verified strictly: a revoked or mistyped key fails with 401 instead
 * of silently degrading to anonymous, because a caller who thinks they are
 * authenticated should be told they are not.
 */
export async function requirePublicApiAccess(
  request: NextRequest,
  options: RequireRearvyApiKeyOptions = {}
): Promise<
  | { caller: PublicApiCaller; rateLimit: PublicApiRateLimitResult; requestId: string; error: null }
  | { caller: null; rateLimit: null; requestId: string; error: NextResponse }
> {
  const credentialPresented = hasPresentedRearvyApiCredential(request.headers);

  if (credentialPresented) {
    const result = await requireRearvyApiKey(request, options);
    if (result.error) {
      return { caller: null, rateLimit: null, requestId: result.requestId, error: result.error };
    }

    return {
      caller: { ...result.apiKey, anonymous: false },
      rateLimit: result.rateLimit,
      requestId: result.requestId,
      error: null,
    };
  }

  const requestId = resolvePublicApiRequestId(request.headers);

  if (!anonymousInferenceEnabled()) {
    return {
      caller: null,
      rateLimit: null,
      requestId,
      error: NextResponse.json(
        {
          error: {
            type: "missing_api_key",
            message: `Provide a ${REARVY_API_KEY_NAME} as \`Authorization: Bearer ${REARVY_API_KEY_PREFIX}…\`. Create one in Settings › API keys; it includes $5 of API credit every day.`,
          },
          identity: REARVY_API_KEY_IDENTITY,
        },
        { status: 401, headers: privateResponseHeaders(requestId) }
      ),
    };
  }

  if (options.requiredScope && !ANONYMOUS_API_SCOPES.includes(options.requiredScope as never)) {
    return {
      caller: null,
      rateLimit: null,
      requestId,
      error: NextResponse.json(
        {
          error: {
            type: "insufficient_scope",
            message: `'${options.requiredScope}' needs a ${REARVY_API_KEY_NAME}, because it works against your own account's data. Create one in Settings › API keys; it includes $5 of API credit every day.`,
          },
          identity: REARVY_API_KEY_IDENTITY,
        },
        { status: 403, headers: privateResponseHeaders(requestId) }
      ),
    };
  }

  const rateLimitKey = anonymousRateLimitKey(request);
  const rateLimit = await checkPublicApiRateLimit(rateLimitKey, "anonymous_inference");
  if (!rateLimit.success) {
    return {
      caller: null,
      rateLimit: null,
      requestId,
      error: NextResponse.json(
        {
          error: {
            type: "rate_limit_exceeded",
            message: `The anonymous rate limit was reached. Sign in and use a ${REARVY_API_KEY_NAME} for a higher limit, or retry after the indicated delay.`,
          },
        },
        {
          status: 429,
          headers: privateResponseHeaders(requestId, publicApiRateLimitHeaders(rateLimit)),
        }
      ),
    };
  }

  return {
    caller: {
      id: rateLimitKey,
      // No account, so nothing tenant-scoped can be reached.
      userId: null,
      label: `${REARVY_API_KEY_NAME} (anonymous)`,
      scopes: ANONYMOUS_API_SCOPES,
      anonymous: true,
    },
    rateLimit,
    requestId,
    error: null,
  };
}

