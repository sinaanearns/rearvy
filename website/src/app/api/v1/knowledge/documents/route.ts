import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  CHUNKED_EMBEDDING_COVERAGE,
  apiCreditBalanceHeaders,
  embeddingWorkBudgetMicrousd,
  runMeteredApiWork,
} from "@/lib/developer/api-credit-guard";
import { parseKnowledgeIngestRequest } from "@/lib/developer/public-api-contracts";
import {
  listOwnedKnowledgeDocuments,
  parseKnowledgeListQuery,
} from "@/lib/developer/public-api-knowledge";
import {
  publicApiErrorResponse,
  publicApiJson,
  readPublicApiJson,
} from "@/lib/developer/public-api-response";
import { adminDb } from "@/lib/firebase/admin";
import { ingestDocument } from "@/lib/knowledge/ingestion-pipeline";
import { createServerLogger } from "@/lib/server-logger";

export const maxDuration = 300;
const log = createServerLogger("RearvyApiKnowledgeDocuments");

export async function GET(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "knowledge",
    rateLimitBucket: "read",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;

  try {
    const page = await listOwnedKnowledgeDocuments(adminDb, {
      userId: apiKey.userId,
      ...parseKnowledgeListQuery(request.nextUrl),
    });
    return publicApiJson(
      { object: "list", data: page.data, next_cursor: page.nextCursor },
      { rateLimit, requestId }
    );
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to list knowledge documents.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Knowledge list failed (${requestId}):`, cause),
    });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "knowledge",
    rateLimitBucket: "write",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;

  try {
    const input = parseKnowledgeIngestRequest(await readPublicApiJson(request));
    // Each chunk's embedding is billed at the embedding model's price. Chunks
    // overlap, so the hold covers more than the raw text.
    const metered = await runMeteredApiWork({
      userId: apiKey.userId,
      apiKeyId: apiKey.id,
      endpoint: "/api/v1/knowledge/documents",
      requestId,
      budgetMicrousd: embeddingWorkBudgetMicrousd(input.text, CHUNKED_EMBEDDING_COVERAGE),
      rateLimit,
      work: () => ingestDocument({ userId: apiKey.userId, ...input }),
    });
    if (!metered.ok) return metered.response;
    return publicApiJson(
      { object: "knowledge.document", id: metered.value, status: "ready" },
      {
        status: 201,
        rateLimit,
        requestId,
        headers: metered.balance ? apiCreditBalanceHeaders(metered.balance) : undefined,
      }
    );
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to ingest the knowledge document.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Knowledge ingestion failed (${requestId}):`, cause),
    });
  }
}
