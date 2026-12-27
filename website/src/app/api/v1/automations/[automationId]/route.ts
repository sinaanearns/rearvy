import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  deletePublicApiAutomation,
  getOwnedPublicApiAutomation,
  updatePublicApiAutomation,
} from "@/lib/developer/public-api-automations";
import { normalizeAutomationPatchInput } from "@/lib/developer/public-api-contracts";
import {
  publicApiErrorResponse,
  publicApiJson,
  readPublicApiJson,
} from "@/lib/developer/public-api-response";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";
import type { PublicApiRateLimitResult } from "@/lib/developer/public-api-rate-limit";

const log = createServerLogger("RearvyApiAutomation");
type RouteContext = { params: Promise<{ automationId: string }> };

function notFound(rateLimit: PublicApiRateLimitResult, requestId: string) {
  return publicApiJson(
    { error: { type: "not_found", message: "Automation not found." } },
    { status: 404, rateLimit, requestId }
  );
}

export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "automations",
    rateLimitBucket: "read",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;
  try {
    const { automationId } = await context.params;
    const owned = await getOwnedPublicApiAutomation(adminDb, {
      userId: apiKey.userId,
      apiKeyId: apiKey.id,
      automationId,
    });
    return owned
      ? publicApiJson({ automation: owned.serialized }, { rateLimit, requestId })
      : notFound(rateLimit, requestId);
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to read the automation.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Automation read failed (${requestId}):`, cause),
    });
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "automations",
    rateLimitBucket: "write",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;
  try {
    const { automationId } = await context.params;
    const values = normalizeAutomationPatchInput(await readPublicApiJson(request));
    const automation = await updatePublicApiAutomation(adminDb, {
      userId: apiKey.userId,
      apiKeyId: apiKey.id,
      automationId,
      values,
    });
    return automation
      ? publicApiJson({ automation }, { rateLimit, requestId })
      : notFound(rateLimit, requestId);
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to update the automation.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Automation update failed (${requestId}):`, cause),
    });
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "automations",
    rateLimitBucket: "write",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;
  try {
    const { automationId } = await context.params;
    const deleted = await deletePublicApiAutomation(adminDb, {
      userId: apiKey.userId,
      apiKeyId: apiKey.id,
      automationId,
    });
    return deleted
      ? publicApiJson(
          { object: "automation.deleted", id: automationId, deleted: true },
          { rateLimit, requestId }
        )
      : notFound(rateLimit, requestId);
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to delete the automation.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Automation deletion failed (${requestId}):`, cause),
    });
  }
}
