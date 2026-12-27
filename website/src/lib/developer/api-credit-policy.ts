/**
 * Public API credit policy.
 *
 * All values are stored in microdollars (one millionth of a US dollar) so a
 * balance never depends on JavaScript floating-point arithmetic. A request is
 * charged OpenRouter's list price for the model that served it plus $1 per 1M
 * tokens; the price table lives in api-model-pricing.ts.
 */

import {
  DEFAULT_EMBEDDING_MODEL,
  IMAGE_GENERATION_MICRODOLLARS_PER_IMAGE,
  OPENROUTER_PRICE_SNAPSHOT_DATE,
  PUBLIC_API_CHAT_MODELS,
  PUBLIC_API_VISION_MODELS,
  REARVY_MARKUP_MICRODOLLARS_PER_MILLION_TOKENS,
  WEB_SEARCH_MICRODOLLARS_PER_SEARCH,
  getEmbeddingMicrousdPerMillion,
  getModelTokenRates,
  type ModelTokenRates,
} from "./api-model-pricing";

export const API_CREDIT_CURRENCY = "USD" as const;
export const API_CREDIT_MICRODOLLARS_PER_DOLLAR = 1_000_000;
export const API_CREDIT_WELCOME_GRANT_MICRODOLLARS =
  5 * API_CREDIT_MICRODOLLARS_PER_DOLLAR;

/**
 * Every account starts each UTC day with at least this much spendable credit.
 * It is a floor, not an extra grant: purchased balance above it is untouched.
 */
export const API_CREDIT_DAILY_REFILL_MICRODOLLARS =
  5 * API_CREDIT_MICRODOLLARS_PER_DOLLAR;

export const API_CREDIT_IMAGE_GENERATION_MICRODOLLARS =
  IMAGE_GENERATION_MICRODOLLARS_PER_IMAGE;

export const API_CREDIT_WARNING_THRESHOLD_MICRODOLLARS = 2_250_000;
export const API_CREDIT_CRITICAL_THRESHOLD_MICRODOLLARS = 1_500_000;
export const API_CREDIT_RESERVATION_TTL_MS = 15 * 60 * 1_000;
export const API_CREDIT_TEXT_SYSTEM_TOKEN_ALLOWANCE = 4_096;
/**
 * A vision image costs roughly a thousand input tokens, but an inline data URL
 * is megabytes of base64. Counting those bytes would reserve hundreds of times
 * the real cost and reject a request the caller can comfortably afford, so each
 * image is reserved at a flat, deliberately generous allowance instead.
 */
export const API_CREDIT_IMAGE_INPUT_TOKEN_ALLOWANCE = 1_600;

export type ApiCreditStatus = "healthy" | "warning" | "critical" | "empty";

export type ApiCreditBalance = {
  currency: typeof API_CREDIT_CURRENCY;
  /** Total unused credit, including an in-flight reservation. */
  balance_microusd: number;
  /** Credit temporarily held for AI work already accepted by the API. */
  reserved_microusd: number;
  /** Credit available for another request right now. */
  available_microusd: number;
  available_usd: number;
  available_display: string;
  status: ApiCreditStatus;
  status_label: string;
  thresholds: {
    warning_below_usd: number;
    critical_at_or_below_usd: number;
  };
};

function finiteInteger(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0;
}

function divideCeil(value: number, divisor: number) {
  return Math.ceil(value / divisor);
}

export function microdollarsToUsd(value: number) {
  return finiteInteger(value) / API_CREDIT_MICRODOLLARS_PER_DOLLAR;
}

export function formatApiCreditMicrodollars(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: API_CREDIT_CURRENCY,
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(microdollarsToUsd(value));
}

export function getApiCreditStatus(value: number): ApiCreditStatus {
  const available = finiteInteger(value);
  if (available === 0) return "empty";
  if (available <= API_CREDIT_CRITICAL_THRESHOLD_MICRODOLLARS) return "critical";
  if (available < API_CREDIT_WARNING_THRESHOLD_MICRODOLLARS) return "warning";
  return "healthy";
}

export function getApiCreditStatusLabel(status: ApiCreditStatus) {
  switch (status) {
    case "healthy":
      return "Healthy";
    case "warning":
      return "Low balance";
    case "critical":
      return "Critical balance";
    case "empty":
      return "Credits empty";
  }
}

export function createApiCreditBalance(input: {
  balanceMicrousd: number;
  reservedMicrousd?: number;
}): ApiCreditBalance {
  const balance = finiteInteger(input.balanceMicrousd);
  const reserved = Math.min(balance, finiteInteger(input.reservedMicrousd));
  const available = Math.max(0, balance - reserved);
  const status = getApiCreditStatus(available);

  return {
    currency: API_CREDIT_CURRENCY,
    balance_microusd: balance,
    reserved_microusd: reserved,
    available_microusd: available,
    available_usd: microdollarsToUsd(available),
    available_display: formatApiCreditMicrodollars(available),
    status,
    status_label: getApiCreditStatusLabel(status),
    thresholds: {
      warning_below_usd: microdollarsToUsd(
        API_CREDIT_WARNING_THRESHOLD_MICRODOLLARS
      ),
      critical_at_or_below_usd: microdollarsToUsd(
        API_CREDIT_CRITICAL_THRESHOLD_MICRODOLLARS
      ),
    },
  };
}

/** A conservative token estimate for a parsed JSON request. */
export function estimateJsonTokens(value: unknown) {
  let serialized = "";
  try {
    serialized = JSON.stringify(value) ?? "";
  } catch {
    // Route handlers only call this after parsed JSON validation, but fail
    // closed if an unexpected value cannot be represented.
    return 1_000_000;
  }

  return Math.max(1, divideCeil(Buffer.byteLength(serialized, "utf8"), 4));
}

/** Charges tokens at one model's rates (see api-model-pricing.ts). */
export function calculateTextCreditCost(input: {
  inputTokens?: number | null;
  outputTokens?: number | null;
  rates: ModelTokenRates;
}) {
  const inputTokens = finiteInteger(input.inputTokens);
  const outputTokens = finiteInteger(input.outputTokens);
  const inputCost = divideCeil(
    inputTokens * input.rates.inputMicrousdPerMillion,
    1_000_000
  );
  const outputCost = divideCeil(
    outputTokens * input.rates.outputMicrousdPerMillion,
    1_000_000
  );
  return Math.max(1, inputCost + outputCost);
}

/**
 * Estimates the input tokens for a request, pricing image parts at a flat
 * allowance rather than by the size of their encoded payload.
 */
export function estimateRequestInputTokens(value: unknown) {
  let images = 0;

  // Only a real image part gets the flat allowance. A bare string is sent to
  // the model as text whatever it starts with, so it is counted by its size —
  // otherwise a message beginning with "data:" would shrink the hold and the
  // estimate to a fraction of what the provider processes.
  const strip = (node: unknown): unknown => {
    if (typeof node === "string") return node;

    if (Array.isArray(node)) {
      return node.map(strip);
    }

    if (node && typeof node === "object") {
      const record = node as Record<string, unknown>;
      // An image part costs one image whether it is inline or remote — in
      // the OpenAI request shape (image_url, input_image) and in the parsed
      // shape routes hand to the model (image, file).
      if (
        record.type === "image_url" ||
        record.type === "input_image" ||
        record.type === "image" ||
        record.type === "file"
      ) {
        images += 1;
        return { type: record.type };
      }

      const next: Record<string, unknown> = {};
      for (const [key, nested] of Object.entries(record)) {
        next[key] = strip(nested);
      }
      return next;
    }

    return node;
  };

  const withoutImagePayloads = strip(value);
  return (
    estimateJsonTokens(withoutImagePayloads) +
    images * API_CREDIT_IMAGE_INPUT_TOKEN_ALLOWANCE
  );
}

/**
 * Sizes a hold. Rates must be the worst case across every model that could
 * serve the request: settlement is capped at the hold, so an undersized hold
 * silently undercharges.
 */
export function estimateTextCreditReservation(input: {
  requestBody: unknown;
  maxOutputTokens: number;
  maxSteps?: number;
  rates: ModelTokenRates;
  /** Server-added input the body does not show, such as knowledge context. */
  additionalInputTokens?: number;
  /** Tool names, descriptions and schemas, re-sent on every step. */
  toolDefinitionTokens?: number;
  /** Largest tool result one step can add to the next step's input. */
  toolResultAllowanceTokens?: number;
}) {
  const steps = Math.max(1, Math.min(5, finiteInteger(input.maxSteps) || 1));
  const firstStepInputTokens =
    estimateRequestInputTokens(input.requestBody) +
    API_CREDIT_TEXT_SYSTEM_TOKEN_ALLOWANCE +
    finiteInteger(input.additionalInputTokens) +
    finiteInteger(input.toolDefinitionTokens);
  const outputTokens = finiteInteger(input.maxOutputTokens);
  // Each later step re-sends everything before it plus the previous step's
  // output and tool results, so step k's input grows by (k - 1) of those.
  const growthPerStep = outputTokens + finiteInteger(input.toolResultAllowanceTokens);
  const growthTokens = (growthPerStep * steps * (steps - 1)) / 2;

  return calculateTextCreditCost({
    inputTokens: firstStepInputTokens * steps + growthTokens,
    outputTokens: outputTokens * steps,
    rates: input.rates,
  });
}

export function estimateTextTokens(text: string) {
  return divideCeil(Buffer.byteLength(text, "utf8"), 4);
}

export type GeneratedStepText = {
  /** Text, reasoning and tool-call arguments the model produced in the step. */
  outputText: string;
  /** Tool results the step returned, which the next step reads as input. */
  toolResultText: string;
};

/**
 * Token usage for a generation the provider reported no usage for (NVIDIA's
 * streaming endpoint sends none), built from what was actually sent and
 * produced: the real prompt and knowledge context (not the hold's
 * allowances), each step's output including reasoning, and — for later
 * steps — the earlier outputs and tool results they re-read. Without this,
 * such a request would be charged its whole worst-case hold.
 */
export function estimateGeneratedTextUsage(input: {
  /** The conversation and system prompt as actually sent. */
  baseInputTokens: number;
  toolDefinitionTokens?: number;
  steps: GeneratedStepText[];
}) {
  const steps = input.steps.length > 0 ? input.steps : [{ outputText: "", toolResultText: "" }];
  const firstStepInput = finiteInteger(input.baseInputTokens) + finiteInteger(input.toolDefinitionTokens);
  let inputTokens = 0;
  let outputTokens = 0;
  let carriedTokens = 0;
  for (const step of steps) {
    inputTokens += firstStepInput + carriedTokens;
    const stepOutput = estimateTextTokens(step.outputText);
    outputTokens += stepOutput;
    carriedTokens += stepOutput + estimateTextTokens(step.toolResultText);
  }
  return { inputTokens, outputTokens };
}

export function calculateEmbeddingCreditCost(input: {
  inputTokens: number;
  model?: string | null;
}) {
  return Math.max(
    1,
    divideCeil(
      finiteInteger(input.inputTokens) *
        getEmbeddingMicrousdPerMillion(
          input.model ?? (process.env.EMBEDDING_MODEL?.trim() || DEFAULT_EMBEDDING_MODEL)
        ),
      1_000_000
    )
  );
}

export function calculateWebSearchCreditCost(searches: number) {
  return finiteInteger(searches) * WEB_SEARCH_MICRODOLLARS_PER_SEARCH;
}

const PUBLISHED_CHAT_RATES = [...PUBLIC_API_CHAT_MODELS, ...PUBLIC_API_VISION_MODELS].map(
  (model) => getModelTokenRates(model).rates
);

function publishedRate(
  pick: (rates: ModelTokenRates) => number,
  choose: (...values: number[]) => number
) {
  return microdollarsToUsd(choose(...PUBLISHED_CHAT_RATES.map(pick)));
}

/**
 * The published price schedule. `input_per_million_usd` and
 * `output_per_million_usd` keep their original names for existing clients and
 * now carry the highest rate a public request can be charged; the `_min`
 * fields carry the lowest.
 */
export const API_CREDIT_PRICING = {
  basis: "openrouter_price_plus_markup",
  description:
    "Each request is charged OpenRouter's list price for the model that served it, plus $1 per 1M tokens. Web search is $8 per 1,000 searches.",
  price_snapshot_date: OPENROUTER_PRICE_SNAPSHOT_DATE,
  markup_per_million_tokens_usd: microdollarsToUsd(
    REARVY_MARKUP_MICRODOLLARS_PER_MILLION_TOKENS
  ),
  input_per_million_usd: publishedRate((rates) => rates.inputMicrousdPerMillion, Math.max),
  output_per_million_usd: publishedRate((rates) => rates.outputMicrousdPerMillion, Math.max),
  input_per_million_usd_min: publishedRate((rates) => rates.inputMicrousdPerMillion, Math.min),
  output_per_million_usd_min: publishedRate((rates) => rates.outputMicrousdPerMillion, Math.min),
  embeddings_per_million_usd: microdollarsToUsd(
    getEmbeddingMicrousdPerMillion(DEFAULT_EMBEDDING_MODEL)
  ),
  image_generation_usd: microdollarsToUsd(API_CREDIT_IMAGE_GENERATION_MICRODOLLARS),
  web_search_per_thousand_usd: microdollarsToUsd(WEB_SEARCH_MICRODOLLARS_PER_SEARCH * 1_000),
} as const;

/**
 * Microdollars to add so an account starts a new UTC day at the daily floor.
 * Zero when today's refill was already applied or the balance is at or above it.
 */
export function dailyRefillTopUpMicrousd(input: {
  balanceMicrousd: number;
  lastRefillDay: string;
  today: string;
}): number {
  if (input.lastRefillDay === input.today) return 0;
  return Math.max(0, API_CREDIT_DAILY_REFILL_MICRODOLLARS - input.balanceMicrousd);
}
