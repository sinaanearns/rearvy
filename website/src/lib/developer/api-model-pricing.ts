/**
 * Public API prices.
 *
 * Every request is charged OpenRouter's list price for the model that actually
 * served it, plus a fixed Rearvy margin of $1 per 1M tokens (applied to input
 * and output separately). Web search is $8 per 1,000 searches — OpenRouter's
 * $7 per 1,000 (Exa, $0.007 per search) plus $1.
 *
 * The OpenRouter prices below are a snapshot of
 * https://openrouter.ai/api/v1/models and /api/v1/embeddings/models taken on
 * OPENROUTER_PRICE_SNAPSHOT_DATE. OpenRouter changes prices; refresh this
 * table deliberately and review the diff — never fetch it at request time,
 * because a hold and its settlement must use the same prices.
 */

export const OPENROUTER_PRICE_SNAPSHOT_DATE = "2026-09-23";

const MICRODOLLARS_PER_DOLLAR = 1_000_000;

/** Rearvy's margin on top of OpenRouter's price: $1 per 1M tokens. */
export const REARVY_MARKUP_MICRODOLLARS_PER_MILLION_TOKENS = 1_000_000;

/** $8 per 1,000 searches: OpenRouter's $0.007 per Exa search + $1 per 1,000. */
export const WEB_SEARCH_MICRODOLLARS_PER_SEARCH = 8_000;

/**
 * Image generation runs on NVIDIA-hosted Stable Diffusion 3, which OpenRouter
 * does not list. OpenRouter's image-generation models charge about $30 per 1M
 * image-output tokens (roughly 1,290 tokens, $0.0387, per image); with the $1
 * per 1M margin that is $0.0400 per image.
 */
export const IMAGE_GENERATION_MICRODOLLARS_PER_IMAGE = 40_000;

type OpenRouterTokenPrice = {
  /** OpenRouter's id for the same model, or null when it is not listed. */
  openRouterId: string | null;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
};

/**
 * Keyed by the model id Rearvy sends to its provider. Models OpenRouter lists
 * only as `:free` are priced at $0 before the margin.
 */
const OPENROUTER_CHAT_PRICES: Readonly<Record<string, OpenRouterTokenPrice>> = {
  "nvidia/nemotron-3.5-lightning-30b-a3b": {
    openRouterId: "nvidia/nemotron-3.5-lightning",
    inputUsdPerMillion: 0.07,
    outputUsdPerMillion: 0.2,
  },
  "stepfun-ai/step-3.7-flash": {
    openRouterId: "stepfun/step-3.7-flash",
    inputUsdPerMillion: 0.2,
    outputUsdPerMillion: 1.15,
  },
  "nvidia/nemotron-3-super-120b-a12b": {
    openRouterId: "nvidia/nemotron-3-super-120b-a12b",
    inputUsdPerMillion: 0.08,
    outputUsdPerMillion: 0.45,
  },
  "nvidia/nemotron-3-ultra-550b-a55b": {
    openRouterId: "nvidia/nemotron-3-ultra-550b-a55b",
    inputUsdPerMillion: 0.6,
    outputUsdPerMillion: 2.4,
  },
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning": {
    openRouterId: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
    inputUsdPerMillion: 0,
    outputUsdPerMillion: 0,
  },
  // Not listed on OpenRouter. It is the last vision fallback, so it is billed
  // at the primary vision model's price: an image request costs the same
  // whichever vision model answers it.
  "meta/llama-3.2-11b-vision-instruct": {
    openRouterId: null,
    inputUsdPerMillion: 0,
    outputUsdPerMillion: 0,
  },
  "google/gemma-4-31b-it": {
    openRouterId: "google/gemma-4-31b-it",
    inputUsdPerMillion: 0.09,
    outputUsdPerMillion: 0.34,
  },
  "moonshotai/kimi-k2.6": {
    openRouterId: "moonshotai/kimi-k2.6",
    inputUsdPerMillion: 0.95,
    outputUsdPerMillion: 4,
  },
  "z-ai/glm-5.2": {
    openRouterId: "z-ai/glm-5.2",
    inputUsdPerMillion: 0.6496,
    outputUsdPerMillion: 2.0416,
  },
  "z-ai/glm-5.1": {
    openRouterId: "z-ai/glm-5.1",
    inputUsdPerMillion: 0.966,
    outputUsdPerMillion: 3.036,
  },
  "deepseek-ai/deepseek-v4-pro": {
    openRouterId: "deepseek/deepseek-v4-pro",
    inputUsdPerMillion: 0.95526,
    outputUsdPerMillion: 1.91052,
  },
  // Mistral's `latest` alias; OpenRouter's newest Mistral Small is 2603.
  "mistral-small-latest": {
    openRouterId: "mistralai/mistral-small-2603",
    inputUsdPerMillion: 0.15,
    outputUsdPerMillion: 0.6,
  },
};

const OPENROUTER_EMBEDDING_PRICES: Readonly<Record<string, OpenRouterTokenPrice>> = {
  "nvidia/nemotron-3-embed-1b": {
    openRouterId: "nvidia/nemotron-3-embed-1b:free",
    inputUsdPerMillion: 0,
    outputUsdPerMillion: 0,
  },
};

/**
 * An embedding model missing from the table is priced at the most expensive
 * embedding model OpenRouter listed in the snapshot (google/gemini-embedding-2,
 * $0.20 per 1M), so a configuration change never undercharges.
 */
const UNLISTED_EMBEDDING_USD_PER_MILLION = 0.2;

/** The chat models the public `rearvy` model is routed to by default. */
export const PUBLIC_API_CHAT_MODELS = [
  "nvidia/nemotron-3.5-lightning-30b-a3b",
  "stepfun-ai/step-3.7-flash",
  "nvidia/nemotron-3-super-120b-a12b",
  "google/gemma-4-31b-it",
  "mistral-small-latest",
] as const;

/** The models that serve public requests with image input by default. */
export const PUBLIC_API_VISION_MODELS = [
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  "stepfun-ai/step-3.7-flash",
  "meta/llama-3.2-11b-vision-instruct",
] as const;

export const DEFAULT_EMBEDDING_MODEL = "nvidia/nemotron-3-embed-1b";

export type ModelTokenRates = {
  inputMicrousdPerMillion: number;
  outputMicrousdPerMillion: number;
};

function withMarkup(usdPerMillion: number) {
  return (
    Math.round(usdPerMillion * MICRODOLLARS_PER_DOLLAR) +
    REARVY_MARKUP_MICRODOLLARS_PER_MILLION_TOKENS
  );
}

function ratesFor(price: OpenRouterTokenPrice): ModelTokenRates {
  return {
    inputMicrousdPerMillion: withMarkup(price.inputUsdPerMillion),
    outputMicrousdPerMillion: withMarkup(price.outputUsdPerMillion),
  };
}

function normalizeModelId(model: string | null | undefined) {
  return typeof model === "string" ? model.trim().toLowerCase() : "";
}

/**
 * A model missing from the table (for example one set through an environment
 * or admin override) is priced at the table's highest input and output rates,
 * so a configuration change can never make a request cheaper than its cost.
 */
export const HIGHEST_LISTED_TOKEN_RATES: ModelTokenRates = Object.values(
  OPENROUTER_CHAT_PRICES
).reduce<ModelTokenRates>(
  (highest, price) => {
    const rates = ratesFor(price);
    return {
      inputMicrousdPerMillion: Math.max(
        highest.inputMicrousdPerMillion,
        rates.inputMicrousdPerMillion
      ),
      outputMicrousdPerMillion: Math.max(
        highest.outputMicrousdPerMillion,
        rates.outputMicrousdPerMillion
      ),
    };
  },
  { inputMicrousdPerMillion: 0, outputMicrousdPerMillion: 0 }
);

const CHAT_PRICES_BY_ID = new Map(
  Object.entries(OPENROUTER_CHAT_PRICES).map(([id, price]) => [id.toLowerCase(), price])
);

/** Rates for one served chat model. `listed` is false when it fell back. */
export function getModelTokenRates(providerModel: string | null | undefined): {
  rates: ModelTokenRates;
  listed: boolean;
} {
  const price = CHAT_PRICES_BY_ID.get(normalizeModelId(providerModel));
  return price
    ? { rates: ratesFor(price), listed: true }
    : { rates: HIGHEST_LISTED_TOKEN_RATES, listed: false };
}

/**
 * The highest input and output rates across the models that could serve a
 * request. A hold sized with these rates covers whichever model is chosen.
 */
export function worstCaseTokenRates(models: Iterable<string>): ModelTokenRates {
  const all = [...models].map((model) => getModelTokenRates(model).rates);
  // No candidate at all (for example no provider configured): assume the most
  // expensive listed model rather than a free one.
  if (all.length === 0) return HIGHEST_LISTED_TOKEN_RATES;
  return {
    inputMicrousdPerMillion: Math.max(...all.map((rates) => rates.inputMicrousdPerMillion)),
    outputMicrousdPerMillion: Math.max(...all.map((rates) => rates.outputMicrousdPerMillion)),
  };
}

export function getEmbeddingMicrousdPerMillion(model: string | null | undefined) {
  const price = OPENROUTER_EMBEDDING_PRICES[normalizeModelId(model)];
  return withMarkup(price ? price.inputUsdPerMillion : UNLISTED_EMBEDDING_USD_PER_MILLION);
}

/** Every priced chat model with its OpenRouter source, for audits and tests. */
export function listPricedChatModels() {
  return Object.entries(OPENROUTER_CHAT_PRICES).map(([model, price]) => ({
    model,
    openRouterId: price.openRouterId,
    ...ratesFor(price),
  }));
}
