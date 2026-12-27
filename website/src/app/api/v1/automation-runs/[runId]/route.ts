import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import { getOwnedPublicApiAutomationRun } from "@/lib/developer/public-api-automations";
import { publicApiErrorResponse, publicApiJson } from "@/lib/developer/public-api-response";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("RearvyApiAutomationRun");
type RouteContext = { params: Promise<{ runId: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "automations",
    rateLimitBucket: "read",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;
  try {
    const { runId } = await context.params;
    const run = await getOwnedPublicApiAutomationRun(adminDb, {
      userId: apiKey.userId,
      apiKeyId: apiKey.id,
      runId,
    });
    return run
      ? publicApiJson({ run }, { rateLimit, requestId })
      : publicApiJson(
          { error: { type: "not_found", message: "Automation run not found." } },
          { status: 404, rateLimit, requestId }
        );
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to read the automation run.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Automation run read failed (${requestId}):`, cause),
    });
  }
}
