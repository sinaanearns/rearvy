import type { NextRequest } from "next/server";
import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import { PUBLIC_API_MODEL_CATALOG } from "@/lib/developer/public-models";
import { publicApiJson } from "@/lib/developer/public-api-response";
import { REARVY_API_KEY_ISSUER } from "@/lib/developer/rearvy-api-key";

/** Every model a Rearvy API key can address. All of them are Rearvy's own. */
export async function GET(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "models",
    rateLimitBucket: "read",
  });
  if (auth.error) return auth.error;

  return publicApiJson(
    {
      object: "list",
      owned_by: REARVY_API_KEY_ISSUER,
      data: PUBLIC_API_MODEL_CATALOG,
    },
    { rateLimit: auth.rateLimit, requestId: auth.requestId }
  );
}
