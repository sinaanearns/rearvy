import assert from "node:assert/strict";
import test from "node:test";

import {
  HIGHEST_LISTED_TOKEN_RATES,
  PUBLIC_API_CHAT_MODELS,
  PUBLIC_API_VISION_MODELS,
  REARVY_MARKUP_MICRODOLLARS_PER_MILLION_TOKENS,
  getEmbeddingMicrousdPerMillion,
  getModelTokenRates,
  listPricedChatModels,
  worstCaseTokenRates,
} from "./api-model-pricing";

test("every priced model is OpenRouter's price plus exactly $1 per 1M tokens", () => {
  for (const entry of listPricedChatModels()) {
    assert.ok(
      entry.inputMicrousdPerMillion >= REARVY_MARKUP_MICRODOLLARS_PER_MILLION_TOKENS,
      `${entry.model} input includes the $1 margin`
    );
    assert.ok(
      entry.outputMicrousdPerMillion >= REARVY_MARKUP_MICRODOLLARS_PER_MILLION_TOKENS,
      `${entry.model} output includes the $1 margin`
    );
  }

  // nvidia/nemotron-3.5-lightning on OpenRouter: $0.07 in / $0.20 out.
  assert.deepEqual(getModelTokenRates("nvidia/nemotron-3.5-lightning-30b-a3b").rates, {
    inputMicrousdPerMillion: 1_070_000,
    outputMicrousdPerMillion: 1_200_000,
  });
  // Listed on OpenRouter only as free: $0 + $1.
  assert.deepEqual(getModelTokenRates("nvidia/nemotron-3-nano-omni-30b-a3b-reasoning").rates, {
    inputMicrousdPerMillion: 1_000_000,
    outputMicrousdPerMillion: 1_000_000,
  });
});

test("every model the public API routes to has a price", () => {
  for (const model of [...PUBLIC_API_CHAT_MODELS, ...PUBLIC_API_VISION_MODELS]) {
    assert.equal(getModelTokenRates(model).listed, true, `${model} must be priced`);
  }
  // Lookups tolerate case and surrounding whitespace.
  assert.equal(getModelTokenRates("  StepFun-AI/Step-3.7-Flash ").listed, true);
});

test("an unpriced model is charged the highest listed rate, never less", () => {
  const unknown = getModelTokenRates("someone/new-model-override");
  assert.equal(unknown.listed, false);
  assert.deepEqual(unknown.rates, HIGHEST_LISTED_TOKEN_RATES);
  for (const entry of listPricedChatModels()) {
    assert.ok(unknown.rates.inputMicrousdPerMillion >= entry.inputMicrousdPerMillion);
    assert.ok(unknown.rates.outputMicrousdPerMillion >= entry.outputMicrousdPerMillion);
  }
  assert.deepEqual(getModelTokenRates(null).rates, HIGHEST_LISTED_TOKEN_RATES);
});

test("a hold uses the most expensive candidate for input and output separately", () => {
  const rates = worstCaseTokenRates([
    "nvidia/nemotron-3.5-lightning-30b-a3b", // $1.07 / $1.20
    "stepfun-ai/step-3.7-flash", // $1.20 / $2.15
    "mistral-small-latest", // $1.15 / $1.60
  ]);
  assert.deepEqual(rates, {
    inputMicrousdPerMillion: 1_200_000,
    outputMicrousdPerMillion: 2_150_000,
  });

  // An override to an unpriced model raises the hold to the highest rate.
  assert.deepEqual(
    worstCaseTokenRates(["stepfun-ai/step-3.7-flash", "someone/new-model"]),
    HIGHEST_LISTED_TOKEN_RATES
  );
  // No candidate at all never means free.
  assert.deepEqual(worstCaseTokenRates([]), HIGHEST_LISTED_TOKEN_RATES);
});

test("embeddings cost OpenRouter's price plus $1 per 1M tokens", () => {
  assert.equal(getEmbeddingMicrousdPerMillion("nvidia/nemotron-3-embed-1b"), 1_000_000);
  // An unlisted embedding model is priced at the costliest OpenRouter listing.
  assert.equal(getEmbeddingMicrousdPerMillion("someone/embed-model"), 1_200_000);
});
