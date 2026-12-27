import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  createPublicApiAutomation,
  listPublicApiAutomations,
  parseAutomationListQuery,
} from "@/lib/developer/public-api-automations";
import { normalizeAutomationCreateInput } from "@/lib/developer/public-api-contracts";
import {
  beginPublicApiIdempotency,
  completePublicApiIdempotency,
  failPublicApiIdempotency,
  requirePublicApiIdempotencyKey,
  type PublicApiIdempotencyClaim,
} from "@/lib/developer/public-api-idempotency";
import {
  publicApiErrorResponse,
  publicApiJson,
  readPublicApiJson,
} from "@/lib/developer/public-api-response";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("RearvyApiAutomations");

export async function GET(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "automations",
    rateLimitBucket: "read",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;

  try {
    const page = await listPublicApiAutomations(adminDb, {
      userId: apiKey.userId,
      apiKeyId: apiKey.id,
      ...parseAutomationListQuery(request.nextUrl),
    });
    return publicApiJson(
      { object: "list", data: page.data, next_cursor: page.nextCursor },
      { rateLimit, requestId }
    );
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to list automations.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Automation list failed (${requestId}):`, cause),
    });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "automations",
    rateLimitBucket: "write",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;
  let claim: PublicApiIdempotencyClaim | null = null;

  try {
    const input = normalizeAutomationCreateInput(await readPublicApiJson(request));
    const begin = await beginPublicApiIdempotency(adminDb, {
      apiKeyId: apiKey.id,
      operation: "automation.create",
      idempotencyKey: requirePublicApiIdempotencyKey(request.headers),
      payload: input,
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

    const automation = await createPublicApiAutomation(adminDb, {
      userId: apiKey.userId,
      apiKeyId: apiKey.id,
      values: input,
      documentId: `api_${claim.ref.id.slice(0, 32)}_${claim.requestHash.slice(0, 32)}`,
    });
    const response = { automation };
    await completePublicApiIdempotency(claim, 201, response);
    return publicApiJson(response, { status: 201, rateLimit, requestId });
  } catch (error) {
    if (claim) await failPublicApiIdempotency(claim).catch(() => undefined);
    return publicApiErrorResponse(error, "Failed to create the automation.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Automation creation failed (${requestId}):`, cause),
    });
  }
}
