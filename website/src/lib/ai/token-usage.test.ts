import assert from "node:assert/strict";
import test from "node:test";

test("reports the configured local context budget instead of a hosted default", () => {
  const usage = buildChatTokenUsageMetadata({ providerModel: "qwen3.5:4b", contextWindowTokens: 16384, usage: { totalTokens: 1000 } });
  assert.equal(usage.contextWindowTokens, 16384);
  assert.equal(usage.remainingTokens, 15384);
});
import {
  DEEPSEEK_V4_PRO_CONTEXT_WINDOW_TOKENS,
  buildChatTokenUsageMetadata,
  getChatContextWindowTokens,
  isChatTokenUsageMetadata,
  normalizeProviderTokenUsage,
  selectBillableTokenUsage,
} from "./token-usage.ts";

test("uses the DeepSeek V4 Pro context window", () => {
  assert.equal(
    getChatContextWindowTokens("deepseek-ai/deepseek-v4-pro"),
    DEEPSEEK_V4_PRO_CONTEXT_WINDOW_TOKENS
  );
});

test("builds provider usage with remaining context tokens", () => {
  const usage = buildChatTokenUsageMetadata({
    providerModel: "deepseek-ai/deepseek-v4-pro",
    maxOutputTokens: 8192,
    usage: {
      inputTokens: 1200,
      outputTokens: 300,
      totalTokens: 1500,
      outputTokenDetails: {
        reasoningTokens: 50,
      },
    },
  });

  assert.equal(usage.source, "provider");
  assert.equal(usage.inputTokens, 1200);
  assert.equal(usage.outputTokens, 300);
  assert.equal(usage.totalTokens, 1500);
  assert.equal(usage.reasoningTokens, 50);
  assert.equal(usage.remainingTokens, DEEPSEEK_V4_PRO_CONTEXT_WINDOW_TOKENS - 1500);
  assert.equal(isChatTokenUsageMetadata(usage), true);
});

test("falls back to the full budget before provider usage arrives", () => {
  const usage = buildChatTokenUsageMetadata({
    providerModel: "deepseek-ai/deepseek-v4-pro",
  });

  assert.equal(usage.source, "budget");
  assert.equal(usage.totalTokens, 0);
  assert.equal(usage.remainingTokens, DEEPSEEK_V4_PRO_CONTEXT_WINDOW_TOKENS);
});

test("bills a tool-enabled generation on every step, not just the last", () => {
  // The AI SDK reports `usage` for the final step and `totalUsage` for all
  // steps. A 5-step tool completion billed on `usage` charges a fraction of
  // what it consumed.
  const result = {
    text: "done",
    usage: { inputTokens: 900, outputTokens: 40, totalTokens: 940 },
    totalUsage: { inputTokens: 7_400, outputTokens: 610, totalTokens: 8_010 },
  };
  assert.deepEqual(selectBillableTokenUsage(result), result.totalUsage);
  assert.equal(
    normalizeProviderTokenUsage(selectBillableTokenUsage(result))?.totalTokens,
    8_010
  );

  // A single-step generation reports the same tokens either way.
  const singleStep = {
    usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
    totalUsage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
  };
  assert.deepEqual(selectBillableTokenUsage(singleStep), singleStep.totalUsage);

  // Older shapes: a stream event with only `usage`, or a bare usage object.
  const bare = { inputTokens: 10, outputTokens: 5, totalTokens: 15 };
  assert.deepEqual(selectBillableTokenUsage({ usage: bare }), bare);
  assert.deepEqual(selectBillableTokenUsage(bare), bare);
  assert.equal(selectBillableTokenUsage(null), null);
  assert.equal(selectBillableTokenUsage(undefined), undefined);
});
