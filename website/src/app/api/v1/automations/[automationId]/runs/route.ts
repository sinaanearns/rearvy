import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  enforcePublicApiAutomationApproval,
  serializePublicAutomationRun,
} from "@/lib/developer/public-api-automations";
import {
  beginPublicApiIdempotency,
  completePublicApiIdempotency,
  failPublicApiIdempotency,
  requirePublicApiIdempotencyKey,
  type PublicApiIdempotencyClaim,
} from "@/lib/developer/public-api-idempotency";
import { publicApiErrorResponse, publicApiJson } from "@/lib/developer/public-api-response";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";
import { queueWorkAutomationRun } from "@/lib/work/runtime";

const log = createServerLogger("RearvyApiAutomationRuns");
type RouteContext = { params: Promise<{ automationId: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "automations",
    rateLimitBucket: "write",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;
  let claim: PublicApiIdempotencyClaim | null = null;

  try {
    const { automationId } = await context.params;
    const begin = await beginPublicApiIdempotency(adminDb, {
      apiKeyId: apiKey.id,
      operation: "automation.run",
      idempotencyKey: requirePublicApiIdempotencyKey(request.headers),
      payload: { automationId },
    });
    if (begin.replay) {
      return publicApiJson(begin.replay.body, {
        status: begin.replay.status,
        rateLimit,
        requestId,
        headers: { "Idempotent-Replayed": "true" },
      });
    }
    claim = begin.claim;

    const owned = await enforcePublicApiAutomationApproval(adminDb, {
      userId: apiKey.userId,
      apiKeyId: apiKey.id,
      automationId,
    });
    if (!owned) {
      const response = { error: { type: "not_found", message: "Automation not found." } };
      await completePublicApiIdempotency(claim, 404, response);
      return publicApiJson(response, { status: 404, rateLimit, requestId });
    }

    const run = await queueWorkAutomationRun(adminDb, {
      userId: apiKey.userId,
      automationId,
      trigger: "manual",
      runId: `api_${claim.ref.id.slice(0, 32)}_${claim.requestHash.slice(0, 32)}`,
    });
    if (!run) throw new Error("The automation disappeared before it could be queued.");
    if (run.status !== "awaiting_approval" || run.approval_state !== "required") {
      throw new Error("Public API automation approval enforcement failed closed.");
    }

    const response = {
      run: serializePublicAutomationRun(run.id, run as unknown as Record<string, unknown>),
      next_step: "Approve this run in Rearvy before it can execute.",
    };
    await completePublicApiIdempotency(claim, 202, response);
    return publicApiJson(response, { status: 202, rateLimit, requestId });
  } catch (error) {
    if (claim) await failPublicApiIdempotency(claim).catch(() => undefined);
    return publicApiErrorResponse(error, "Failed to queue the automation run.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Automation run failed (${requestId}):`, cause),
    });
  }
}
