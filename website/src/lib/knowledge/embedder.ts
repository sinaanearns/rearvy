import { createServerLogger } from "@/lib/server-logger";
import { NVIDIA_MODEL_IDS } from "@/lib/ai/model-catalog";
import { currentApiUsageMeter } from "@/lib/developer/api-usage-meter";

const log = createServerLogger("Knowledge:Embedder");

export type EmbeddingInputType = "passage" | "query";

interface EmbeddingResponse {
  data?: Array<{ embedding?: unknown }>;
  usage?: { prompt_tokens?: unknown; total_tokens?: unknown };
}

function billableEmbeddingTokens(payload: EmbeddingResponse, text: string) {
  const reported = payload.usage?.prompt_tokens ?? payload.usage?.total_tokens;
  return typeof reported === "number" && Number.isFinite(reported) && reported > 0
    ? reported
    : Math.ceil(Buffer.byteLength(text, "utf8") / 4);
}

export function embeddingModel() {
  return process.env.EMBEDDING_MODEL || NVIDIA_MODEL_IDS.nemotronEmbed;
}

/**
 * Generates an NVIDIA retrieval embedding. Passage and query embeddings must
 * use their respective modes, otherwise retrieval quality degrades sharply.
 */
export async function getEmbedding(
  text: string,
  inputType: EmbeddingInputType
): Promise<number[] | null> {
  const apiKey =
    process.env.NVIDIA_EMBEDDING_API_KEY ||
    process.env.NVIDIA_EMBEDDINGS_API_KEY ||
    process.env.NVIDIA_API_KEY ||
    "";
  const baseURL =
    process.env.NVIDIA_EMBEDDINGS_BASE_URL ||
    "https://integrate.api.nvidia.com/v1";
  const model = embeddingModel();

  if (!apiKey) {
    log.warn(
      "No NVIDIA_EMBEDDING_API_KEY or NVIDIA_API_KEY configured for embedding generation. Skipping vector retrieval."
    );
    return null;
  }

  // Inside a public API request the embedding reserves one token per byte
  // (a true upper bound) and is then billed for the tokens it used. A refused
  // reservation is thrown to the caller rather than reported as a provider
  // failure.
  const settleEmbedding = currentApiUsageMeter()?.reserveEmbedding(model, text);
  let billedTokens = 0;
  try {
    const response = await fetch(`${baseURL}/embeddings`, {
      method: "POST",
      signal: AbortSignal.timeout(inputType === "query" ? 3_000 : 15_000),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        input: text.replace(/\n/g, " "),
        model,
        input_type: inputType,
        encoding_format: "float",
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Embedding request failed: ${response.status} ${errText}`);
    }

    const payload = (await response.json()) as EmbeddingResponse;
    const embedding = payload.data?.[0]?.embedding;
    if (!Array.isArray(embedding) || embedding.length === 0 || !embedding.every(Number.isFinite)) {
      throw new Error("Embedding response did not contain a valid numeric vector.");
    }

    billedTokens = billableEmbeddingTokens(payload, text);
    return embedding;
  } catch (error) {
    log.error("Failed to generate embedding", error);
    return null;
  } finally {
    settleEmbedding?.(billedTokens);
  }
}
