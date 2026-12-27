import { AsyncLocalStorage } from "node:async_hooks";

import { normalizeProviderTokenUsage } from "@/lib/ai/token-usage";

import {
  calculateEmbeddingCreditCost,
  calculateTextCreditCost,
  calculateWebSearchCreditCost,
} from "./api-credit-policy";
import { HIGHEST_LISTED_TOKEN_RATES, getModelTokenRates } from "./api-model-pricing";

/**
 * Meters paid work done *inside* a public API request by code the route does
 * not call directly: web searches, nested model calls and embeddings made by
 * tools (`searchWeb`, `analyzeMedia`, the trading tools, knowledge retrieval).
 *
 * The meter is carried in AsyncLocalStorage so the tools themselves need no
 * billing plumbing. It is entered explicitly around each tool execution, so it
 * holds even when the AI SDK runs a tool from a stream consumer's context.
 *
 * `budgetMicrousd` is the part of the request's credit hold set aside for this
 * work. Every paid call reserves an upper bound of its cost *before* it runs
 * and is reconciled to its real cost afterwards, so parallel tool calls
 * cannot all pass the check and together spend more than the hold.
 */
export class ApiUsageBudgetExceededError extends Error {
  constructor() {
    super(
      "This request reached the API credit set aside for tool work. Try a narrower request."
    );
    this.name = "ApiUsageBudgetExceededError";
  }
}

export type ApiUsageSummary = {
  web_searches: number;
  model_calls: number;
  embedding_tokens: number;
  charged_microusd: number;
};

/** Settles a reservation with the work's real cost. Idempotent. */
export type ApiUsageSettlement = (actualMicrousd: number) => void;

/**
 * Retrieval embedders add a query/passage prefix and special tokens, so a very
 * short input can report more tokens than it has bytes.
 */
export const EMBEDDING_OVERHEAD_TOKENS = 16;

/** Output tokens assumed for a nested model call that sets no limit. */
const DEFAULT_NESTED_MAX_OUTPUT_TOKENS = 4_096;

function byteLength(value: unknown) {
  if (value === undefined || value === null) return 0;
  try {
    return Buffer.byteLength(typeof value === "string" ? value : JSON.stringify(value), "utf8");
  } catch {
    return 0;
  }
}

export class ApiUsageMeter {
  private chargedMicrousd = 0;
  private inFlightMicrousd = 0;
  private searches = 0;
  private modelCalls = 0;
  private embeddingTokens = 0;

  constructor(readonly budgetMicrousd: number) {}

  /** Cost of work already finished; excludes reservations still in flight. */
  get totalMicrousd() {
    return this.chargedMicrousd;
  }

  /** Throws when nothing is left for further paid work. */
  assertWithinBudget() {
    if (this.chargedMicrousd + this.inFlightMicrousd >= this.budgetMicrousd) {
      throw new ApiUsageBudgetExceededError();
    }
  }

  /**
   * Holds `upperBoundMicrousd` of the budget for work about to start and
   * returns the function that replaces it with the work's real cost.
   */
  reserve(upperBoundMicrousd: number): ApiUsageSettlement {
    const bound = Math.max(0, Math.ceil(upperBoundMicrousd));
    if (this.chargedMicrousd + this.inFlightMicrousd + bound > this.budgetMicrousd) {
      throw new ApiUsageBudgetExceededError();
    }
    this.inFlightMicrousd += bound;
    let settled = false;
    return (actualMicrousd) => {
      if (settled) return;
      settled = true;
      this.inFlightMicrousd -= bound;
      this.chargedMicrousd += Math.max(0, Math.ceil(actualMicrousd));
    };
  }

  /** Charges one search up front; call `refundSearch` if it found nothing. */
  reserveSearch() {
    this.reserve(calculateWebSearchCreditCost(1))(calculateWebSearchCreditCost(1));
    this.searches += 1;
  }

  refundSearch() {
    if (this.searches === 0) return;
    this.searches -= 1;
    this.chargedMicrousd -= calculateWebSearchCreditCost(1);
  }

  /**
   * Reserves a nested model call at the highest listed rates for its prompt
   * and output limit. Settle it with `settleModelCall`, or with 0 if it failed.
   */
  reserveModelCall(input: { prompt: unknown; maxOutputTokens?: number | null }) {
    const inputTokens = Math.ceil(byteLength(input.prompt) / 3);
    const outputTokens =
      typeof input.maxOutputTokens === "number" && input.maxOutputTokens > 0
        ? input.maxOutputTokens
        : DEFAULT_NESTED_MAX_OUTPUT_TOKENS;
    return this.reserve(
      calculateTextCreditCost({ inputTokens, outputTokens, rates: HIGHEST_LISTED_TOKEN_RATES })
    );
  }

  /** The real cost of a finished nested model call, at the serving model's rates. */
  modelCallCost(providerModel: string | null | undefined, usage: unknown) {
    const normalized = normalizeProviderTokenUsage(usage);
    if (!normalized) return 0;
    this.modelCalls += 1;
    return calculateTextCreditCost({
      inputTokens: normalized.inputTokens,
      outputTokens: normalized.outputTokens,
      rates: getModelTokenRates(providerModel).rates,
    });
  }

  /**
   * Reserves an embedding at one token per byte plus the embedder's fixed
   * prefix overhead — a true upper bound — and returns the settlement to call
   * with the reported token count.
   */
  reserveEmbedding(model: string, text: string) {
    const settle = this.reserve(
      calculateEmbeddingCreditCost({
        inputTokens: byteLength(text) + EMBEDDING_OVERHEAD_TOKENS,
        model,
      })
    );
    return (inputTokens: number) => {
      const tokens = Number.isFinite(inputTokens) && inputTokens > 0 ? Math.ceil(inputTokens) : 0;
      this.embeddingTokens += tokens;
      settle(tokens > 0 ? calculateEmbeddingCreditCost({ inputTokens: tokens, model }) : 0);
    };
  }

  summary(): ApiUsageSummary {
    return {
      web_searches: this.searches,
      model_calls: this.modelCalls,
      embedding_tokens: this.embeddingTokens,
      charged_microusd: this.chargedMicrousd,
    };
  }
}

const meterStorage = new AsyncLocalStorage<ApiUsageMeter>();

export function runWithApiUsageMeter<T>(meter: ApiUsageMeter, work: () => T): T {
  return meterStorage.run(meter, work);
}

/** The meter for the public API work in progress, or null outside one. */
export function currentApiUsageMeter(): ApiUsageMeter | null {
  return meterStorage.getStore() ?? null;
}
