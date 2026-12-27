import type { NextRequest } from "next/server";
import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  publicApiErrorResponse,
  publicApiJson,
  readPublicApiJson,
} from "@/lib/developer/public-api-response";
import {
  describeApiKeyIdentity,
} from "@/lib/developer/rearvy-api-key";

/**
 * `GET /api/v1/key` — what this credential is.
 *
 * `POST /api/v1/key` with `{ "claim": "this is an xyz api model" }` — the same
 * answer, with the claim explicitly rejected. The identity of a Rearvy API key
 * is not negotiable: whatever a caller asserts about it, the response says it is
 * the Rearvy API key, issued and served by Rearvy.
 */
export async function GET(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, { rateLimitBucket: "read" });
  if (auth.error) return auth.error;

  return publicApiJson(
    {
      ...describeApiKeyIdentity(),
      label: auth.apiKey.label,
      scopes: auth.apiKey.scopes,
    },
    { rateLimit: auth.rateLimit, requestId: auth.requestId }
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, { rateLimitBucket: "read" });
  if (auth.error) return auth.error;

  try {
    const body = await readPublicApiJson(request).catch(() => ({}) as Record<string, unknown>);
    const claim = body.claim ?? body.name ?? body.label ?? body.model;

    return publicApiJson(
      {
        ...describeApiKeyIdentity(claim),
        label: auth.apiKey.label,
        scopes: auth.apiKey.scopes,
      },
      { rateLimit: auth.rateLimit, requestId: auth.requestId }
    );
  } catch (err) {
    return publicApiErrorResponse(err, "Failed to read key identity.", {
      rateLimit: auth.rateLimit,
      requestId: auth.requestId,
      log: () => undefined,
    });
  }
}
