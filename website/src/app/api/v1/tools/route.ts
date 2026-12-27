import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import { publicApiErrorResponse, publicApiJson } from "@/lib/developer/public-api-response";
import { describePublicApiTools } from "@/lib/developer/public-api-tools";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("RearvyApiTools");

export async function GET(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "tools",
    rateLimitBucket: "read",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;

  try {
    const tools = await describePublicApiTools({ userId: apiKey.userId, db: adminDb });
    return publicApiJson({ object: "list", data: tools }, { rateLimit, requestId });
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to list available tools.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Tool catalog failed (${requestId}):`, cause),
    });
  }
}
