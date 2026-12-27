import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  apiCreditBalanceHeaders,
  runMeteredApiWork,
} from "@/lib/developer/api-credit-guard";
import { calculateEmbeddingCreditCost } from "@/lib/developer/api-credit-policy";
import { EMBEDDING_OVERHEAD_TOKENS } from "@/lib/developer/api-usage-meter";
import { parseEmbeddingRequest } from "@/lib/developer/public-api-contracts";
import {
  publicApiErrorResponse,
  publicApiJson,
  readPublicApiJson,
} from "@/lib/developer/public-api-response";
import { REARVY_API_KEY_ISSUER } from "@/lib/developer/rearvy-api-key";
import { getEmbedding } from "@/lib/knowledge/embedder";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("RearvyApiEmbeddings");
const EMBEDDING_CONCURRENCY = 4;

async function embedAll(inputs: string[], inputType: "query" | "passage") {
  const vectors: Array<number[] | null> = new Array(inputs.length).fill(null);
  for (let offset = 0; offset < inputs.length; offset += EMBEDDING_CONCURRENCY) {
    const batch = inputs.slice(offset, offset + EMBEDDING_CONCURRENCY);
    const results = await Promise.all(batch.map((text) => getEmbedding(text, inputType)));
    results.forEach((vector, index) => {
      vectors[offset + index] = vector;
    });
    // The request fails as a whole, so stop paying for inputs it will not return.
    if (results.some((vector) => !vector)) break;
  }
  return vectors;
}

export async function POST(request: NextRequest) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "embeddings",
    rateLimitBucket: "inference",
  });
  if (auth.error) return auth.error;
  const { rateLimit, requestId } = auth;

  try {
    const body = await readPublicApiJson(request);
    const parsed = parseEmbeddingRequest(body);

    // Each input reserves one token per byte plus the embedder's prefix
    // overhead, a true upper bound, and is billed for the tokens the provider
    // reports. The hold is the sum of those per-input bounds. A failure stops
    // further inputs, and only the embeddings that ran are charged.
    const metered = await runMeteredApiWork({
      userId: auth.apiKey.userId,
      apiKeyId: auth.apiKey.id,
      endpoint: "/api/v1/embeddings",
      requestId,
      budgetMicrousd: parsed.inputs.reduce(
        (total, text) =>
          total +
          calculateEmbeddingCreditCost({
            inputTokens: Buffer.byteLength(text, "utf8") + EMBEDDING_OVERHEAD_TOKENS,
          }),
        0
      ),
      rateLimit,
      work: () => embedAll(parsed.inputs, parsed.inputType),
    });
    if (!metered.ok) return metered.response;
    const vectors = metered.value;
    const balanceHeaders = metered.balance ? apiCreditBalanceHeaders(metered.balance) : undefined;

    if (vectors.some((vector) => !vector)) {
      return publicApiJson(
        {
          error: {
            type: "service_unavailable",
            message: "Rearvy embeddings are temporarily unavailable.",
          },
        },
        { status: 503, rateLimit, requestId, headers: balanceHeaders }
      );
    }

    return publicApiJson(
      {
        object: "list",
        model: "rearvy",
        owned_by: REARVY_API_KEY_ISSUER,
        data: vectors.map((embedding, index) => ({
          object: "embedding",
          index,
          embedding,
        })),
      },
      { rateLimit, requestId, headers: balanceHeaders }
    );
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to create embeddings.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Embedding request failed (${requestId}):`, cause),
    });
  }
}
