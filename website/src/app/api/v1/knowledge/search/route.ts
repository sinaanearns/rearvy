import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  apiCreditBalanceHeaders,
  embeddingWorkBudgetMicrousd,
  runMeteredApiWork,
} from "@/lib/developer/api-credit-guard";
import { parseKnowledgeSearchRequest } from "@/lib/developer/public-api-contracts";
import { serializeKnowledgeSearchResult } from "@/lib/developer/public-api-knowledge";
import {
  publicApiErrorResponse,
  publicApiJson,
  readPublicApiJson,
} from "@/lib/developer/public-api-response";
import { resolveApiKeyTenant } from "@/lib/tenancy/api-key-tenant";
import { retrieveKnowledge } from "@/lib/knowledge/retriever";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("RearvyApiKnowledgeSearch");

export async function POST(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "knowledge",
    rateLimitBucket: "inference",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;

  const startMs = Date.now();

  try {
    const input = parseKnowledgeSearchRequest(await readPublicApiJson(request));
    // The query embedding is billed at the embedding model's price.
    const metered = await runMeteredApiWork({
      userId: apiKey.userId,
      apiKeyId: apiKey.id,
      endpoint: "/api/v1/knowledge/search",
      requestId,
      budgetMicrousd: embeddingWorkBudgetMicrousd(input.query ?? ""),
      rateLimit,
      work: async () => {
        const { audience, ...query } = input;
        const tenant = await resolveApiKeyTenant(apiKey.userId, audience);
        return retrieveKnowledge({ userId: apiKey.userId, tenant, ...query });
      },
    });
    if (!metered.ok) return metered.response;
    const results = metered.value;

    return publicApiJson(
      { object: "list", data: results.map(serializeKnowledgeSearchResult) },
      {
        rateLimit,
        requestId,
        headers: metered.balance ? apiCreditBalanceHeaders(metered.balance) : undefined,
      }
    );
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to search Rearvy Knowledge.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Knowledge search failed (${requestId}):`, cause),
    });
  }
}
