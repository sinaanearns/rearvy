import { listRoutableProviderModels } from "@/lib/ai/model-router";
import { normalizeProviderTokenUsage } from "@/lib/ai/token-usage";
import { createServerLogger } from "@/lib/server-logger";

import {
  apiCreditBalanceHeaders,
  apiCreditInsufficientPayload,
  releaseApiCreditReservation,
  reserveApiCredits,
  settleApiCreditReservation,
  type ApiCreditReservation,
  type ApiCreditReservationResult,
} from "./api-credit-store";
import {
  calculateEmbeddingCreditCost,
  calculateTextCreditCost,
  estimateTextCreditReservation,
  type ApiCreditBalance,
} from "./api-credit-policy";
import {
  OPENROUTER_PRICE_SNAPSHOT_DATE,
  getModelTokenRates,
  worstCaseTokenRates,
  type ModelTokenRates,
} from "./api-model-pricing";
import {
  ApiUsageMeter,
  EMBEDDING_OVERHEAD_TOKENS,
  runWithApiUsageMeter,
} from "./api-usage-meter";
import { publicApiJson } from "./public-api-response";
import type { PublicApiRateLimitResult } from "./public-api-rate-limit";

const log = createServerLogger("ApiCreditGuard");

/**
 * Credit set aside for tool work (web searches, nested model calls,
 * embeddings) in a chat request with Rearvy tools enabled. The request's
 * usage meter refuses paid tool work beyond it.
 */
export const CHAT_TOOL_WORK_BUDGET_MICROUSD = 1_500_000;
/**
 * Knowledge excerpts the chat route adds to the system prompt: up to 5
 * excerpts of 4,000 characters, which the byte-based estimator can count at
 * up to 4 bytes per character, plus their JSON framing.
 */
export const KNOWLEDGE_CONTEXT_TOKEN_ALLOWANCE = Math.ceil((5 * 4_000 * 4 + 4_000) / 4);
/**
 * Tool results one step can hand to the next: search results, a fetched page
 * (12,000 chars) or a transcript excerpt. Used only to size holds.
 */
export const TOOL_RESULT_TOKEN_ALLOWANCE = 12_000;
/** Covers the one-token minimum each separately embedded chunk can round to. */
const EMBEDDING_BUDGET_MARGIN_MICROUSD = 1_000;
/**
 * Chunked ingestion advances at least 600 characters per chunk of at most
 * 1,000 (see chunker.ts), so no byte is embedded more than twice.
 */
export const CHUNKED_EMBEDDING_COVERAGE = 2;
/** The fewest characters a chunk advances; bounds how many chunks a text makes. */
const MIN_CHUNK_ADVANCE_CHARACTERS = 600;

/**
 * Credit to hold for embedding `text`. A token is never smaller than a byte,
 * so one token per byte is a true upper bound — the same bound the embedder
 * reserves per call, so token-dense text (numeric CSV, code, non-Latin
 * scripts) can never exhaust the hold part-way. The unused part is returned.
 * Pass `coverage` above 1 when the text is embedded in overlapping chunks.
 */
export function embeddingWorkBudgetMicrousd(text: string, coverage = 1) {
  const chunkedCoverage = Math.max(1, coverage);
  // Each embedding call also carries the embedder's fixed prefix overhead.
  const calls = chunkedCoverage > 1 ? Math.ceil(text.length / MIN_CHUNK_ADVANCE_CHARACTERS) + 1 : 1;
  const tokens =
    Math.ceil(Buffer.byteLength(text, "utf8") * chunkedCoverage) +
    calls * EMBEDDING_OVERHEAD_TOKENS;
  return calculateEmbeddingCreditCost({ inputTokens: Math.max(1, tokens) }) + EMBEDDING_BUDGET_MARGIN_MICROUSD;
}

function nonNegativeInteger(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0;
}

/**
 * The highest rates any model could charge for this request: every model
 * automatic routing may pick right now, including environment and admin
 * overrides. Settlement is capped at the hold, so the hold must use these.
 */
export async function resolveTextReservationRates(options: {
  hasImageInput?: boolean;
}): Promise<ModelTokenRates> {
  let candidates: string[] = [];
  try {
    candidates = await listRoutableProviderModels({
      task: "chat_assistant",
      hasImageInput: options.hasImageInput,
    });
  } catch (cause) {
    // Without the candidate list, fall back to the most expensive listed model.
    log.warn("Could not list routable models for a credit hold", cause);
  }
  return worstCaseTokenRates(candidates);
}

export async function reserveTextApiCredits(input: {
  userId: string;
  apiKeyId: string;
  endpoint: string;
  requestId: string;
  requestBody: unknown;
  maxOutputTokens: number;
  maxSteps?: number;
  hasImageInput?: boolean;
  /** Server-added input the body does not show, such as knowledge context. */
  additionalInputTokens?: number;
  /** Tool definitions re-sent on every step (0 without tools). */
  toolDefinitionTokens?: number;
  /** Credit set aside for metered tool work on top of the model's tokens. */
  meteredWorkBudgetMicrousd?: number;
}) {
  const rates = await resolveTextReservationRates({ hasImageInput: input.hasImageInput });
  const usesTools = nonNegativeInteger(input.toolDefinitionTokens) > 0;
  const textHold = estimateTextCreditReservation({
    requestBody: input.requestBody,
    maxOutputTokens: input.maxOutputTokens,
    maxSteps: input.maxSteps,
    rates,
    additionalInputTokens: input.additionalInputTokens,
    toolDefinitionTokens: input.toolDefinitionTokens,
    toolResultAllowanceTokens: usesTools ? TOOL_RESULT_TOKEN_ALLOWANCE : 0,
  });

  return reserveApiCredits({
    userId: input.userId,
    apiKeyId: input.apiKeyId,
    endpoint: input.endpoint,
    requestId: input.requestId,
    amountMicrousd: textHold + nonNegativeInteger(input.meteredWorkBudgetMicrousd),
  });
}

/**
 * Charges the served model's tokens at that model's price, plus any metered
 * tool work. Missing usage charges the full hold, as before.
 */
export async function settleTextApiCredits(input: {
  userId: string;
  reservation: ApiCreditReservation;
  usage: unknown;
  /** The provider model that served the request (ModelRouteDecision.providerModel). */
  providerModel: string | null | undefined;
  usageMeter?: ApiUsageMeter | null;
  /**
   * Used when the provider reported no usage (NVIDIA streams report none), so
   * the request is charged for what it produced rather than its whole hold.
   */
  estimatedUsage?: { inputTokens: number; outputTokens: number } | null;
}) {
  const reportedUsage = normalizeProviderTokenUsage(input.usage);
  const usage =
    reportedUsage ??
    (input.estimatedUsage
      ? { ...input.estimatedUsage, totalTokens: input.estimatedUsage.inputTokens + input.estimatedUsage.outputTokens }
      : null);
  const { rates, listed } = getModelTokenRates(input.providerModel);
  if (!listed) {
    log.warn("Charging an unpriced model at the highest listed rate", {
      providerModel: input.providerModel ?? null,
    });
  }

  const modelCostMicrousd = usage
    ? calculateTextCreditCost({
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        rates,
      })
    : input.reservation.amountMicrousd;
  const meteredWorkMicrousd = input.usageMeter?.totalMicrousd ?? 0;

  return settleApiCreditReservation({
    userId: input.userId,
    reservationId: input.reservation.id,
    chargedMicrousd: modelCostMicrousd + meteredWorkMicrousd,
    usage: {
      ...(usage ?? {}),
      usage_source: reportedUsage ? "provider" : usage ? "estimated" : "hold",
      provider_model: input.providerModel ?? null,
      input_microusd_per_million: rates.inputMicrousdPerMillion,
      output_microusd_per_million: rates.outputMicrousdPerMillion,
      price_snapshot_date: OPENROUTER_PRICE_SNAPSHOT_DATE,
      ...(input.usageMeter ? { metered_work: input.usageMeter.summary() } : {}),
    },
  });
}

/**
 * Runs paid work that is billed only through a usage meter: holds
 * `budgetMicrousd`, runs `work` inside the meter, then charges exactly what
 * the meter recorded — also when the work fails part-way — and returns the
 * rest of the hold. A zero budget holds nothing, and any paid call the work
 * attempts is refused.
 */
export async function runMeteredApiWork<T>(input: {
  userId: string;
  apiKeyId: string;
  endpoint: string;
  requestId: string;
  budgetMicrousd: number;
  rateLimit: PublicApiRateLimitResult;
  work: (usageMeter: ApiUsageMeter) => Promise<T>;
}): Promise<
  | { ok: true; value: T; usageMeter: ApiUsageMeter; balance: ApiCreditBalance | null }
  | { ok: false; response: Response }
> {
  const budget = nonNegativeInteger(input.budgetMicrousd);
  const usageMeter = new ApiUsageMeter(budget);
  let reservation: ApiCreditReservation | null = null;

  if (budget > 0) {
    const hold = await reserveApiCredits({
      userId: input.userId,
      apiKeyId: input.apiKeyId,
      endpoint: input.endpoint,
      requestId: input.requestId,
      amountMicrousd: budget,
    });
    if (!hold.ok) {
      return {
        ok: false,
        response: insufficientApiCreditsResponse({
          result: hold,
          rateLimit: input.rateLimit,
          requestId: input.requestId,
        }),
      };
    }
    reservation = hold.reservation;
  }

  const settle = async () => {
    if (!reservation) return null;
    return settleMeteredApiCredits({
      userId: input.userId,
      reservation,
      usageMeter,
    }).catch((cause) => {
      log.error(`Failed to settle metered API credits (${input.requestId}):`, cause);
      return null;
    });
  };

  let value: T;
  try {
    value = await runWithApiUsageMeter(usageMeter, () => input.work(usageMeter));
  } catch (error) {
    await settle();
    throw error;
  }
  return { ok: true, value, usageMeter, balance: await settle() };
}

/** Charges exactly what a usage meter recorded (tool and knowledge work). */
export async function settleMeteredApiCredits(input: {
  userId: string;
  reservation: ApiCreditReservation;
  usageMeter: ApiUsageMeter;
}) {
  return settleApiCreditReservation({
    userId: input.userId,
    reservationId: input.reservation.id,
    chargedMicrousd: input.usageMeter.totalMicrousd,
    usage: {
      metered_work: input.usageMeter.summary(),
      price_snapshot_date: OPENROUTER_PRICE_SNAPSHOT_DATE,
    },
  });
}

export async function settleFixedApiCredits(input: {
  userId: string;
  reservation: ApiCreditReservation;
  usage?: Record<string, unknown> | null;
}) {
  return settleApiCreditReservation({
    userId: input.userId,
    reservationId: input.reservation.id,
    chargedMicrousd: input.reservation.amountMicrousd,
    usage: input.usage,
  });
}

export async function releaseReservedApiCredits(input: {
  userId: string;
  reservation: ApiCreditReservation | null | undefined;
  reason?: "provider_error" | "cancelled";
}) {
  if (!input.reservation) return null;
  return releaseApiCreditReservation({
    userId: input.userId,
    reservationId: input.reservation.id,
    reason: input.reason,
  });
}

export function insufficientApiCreditsResponse(input: {
  result: Extract<ApiCreditReservationResult, { ok: false }>;
  rateLimit: PublicApiRateLimitResult;
  requestId: string;
}) {
  const payload = apiCreditInsufficientPayload({
    balance: input.result.balance,
    requiredMicrousd: input.result.requiredMicrousd,
  });
  return publicApiJson(payload, {
    status: 402,
    rateLimit: input.rateLimit,
    requestId: input.requestId,
    headers: apiCreditBalanceHeaders(input.result.balance),
  });
}

export { apiCreditBalanceHeaders };
