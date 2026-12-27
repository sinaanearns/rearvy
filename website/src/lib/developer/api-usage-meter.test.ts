import assert from "node:assert/strict";
import test from "node:test";

import {
  ApiUsageBudgetExceededError,
  ApiUsageMeter,
  currentApiUsageMeter,
  runWithApiUsageMeter,
} from "./api-usage-meter";

test("charges $8 per 1,000 searches and refuses searches past the budget", () => {
  const meter = new ApiUsageMeter(20_000);

  meter.reserveSearch();
  meter.reserveSearch();
  assert.equal(meter.totalMicrousd, 16_000);

  // A third search would cost 24,000, more than the 20,000 held.
  assert.throws(() => meter.reserveSearch(), ApiUsageBudgetExceededError);
  assert.equal(meter.summary().web_searches, 2);

  // A search that found nothing is refunded.
  meter.refundSearch();
  assert.equal(meter.totalMicrousd, 8_000);
  assert.equal(meter.summary().web_searches, 1);
});

test("a tool with no budget cannot start paid work", () => {
  const meter = new ApiUsageMeter(0);
  assert.throws(() => meter.reserveSearch(), ApiUsageBudgetExceededError);
  assert.throws(() => meter.assertWithinBudget(), ApiUsageBudgetExceededError);
  assert.equal(meter.totalMicrousd, 0);
});

test("nested model calls are priced by the model that served them", () => {
  const meter = new ApiUsageMeter(1_000_000);
  const settle = meter.reserveModelCall({ prompt: "x".repeat(30_000), maxOutputTokens: 1_000 });
  // nemotron-3-ultra: OpenRouter $0.60 in / $2.40 out, plus $1 each.
  settle(
    meter.modelCallCost("nvidia/nemotron-3-ultra-550b-a55b", {
      inputTokens: 10_000,
      outputTokens: 1_000,
    })
  );
  assert.equal(meter.totalMicrousd, 16_000 + 3_400);
  assert.equal(meter.summary().model_calls, 1);

  // Missing usage costs nothing rather than guessing; settling twice is a no-op.
  assert.equal(meter.modelCallCost("nvidia/nemotron-3-ultra-550b-a55b", null), 0);
  settle(999_999);
  assert.equal(meter.totalMicrousd, 16_000 + 3_400);
});

test("parallel paid calls cannot together overspend the budget", async () => {
  // Enough for about three worst-case nested calls, not thirty.
  const meter = new ApiUsageMeter(60_000);
  const outcomes = await Promise.allSettled(
    Array.from({ length: 30 }, async () => {
      const settle = meter.reserveModelCall({ prompt: "brief", maxOutputTokens: 3_200 });
      await new Promise((resolve) => setTimeout(resolve, 5));
      settle(15_000);
    })
  );
  const ran = outcomes.filter((outcome) => outcome.status === "fulfilled").length;

  // Every call reserved before any finished, so only the affordable ones ran.
  assert.ok(ran >= 1 && ran <= 3, `${ran} calls ran`);
  assert.ok(meter.totalMicrousd <= meter.budgetMicrousd);
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") {
      assert.ok(outcome.reason instanceof ApiUsageBudgetExceededError);
    }
  }
});

test("embeddings reserve one token per byte and are billed for tokens used", () => {
  const meter = new ApiUsageMeter(100_000);
  const settle = meter.reserveEmbedding("nvidia/nemotron-3-embed-1b", "x".repeat(20_000));
  // The 20,000-token reservation is held until the provider reports usage.
  assert.throws(
    () => meter.reserve(100_000 - 20_000 + 1),
    ApiUsageBudgetExceededError
  );
  settle(5_000);
  assert.equal(meter.totalMicrousd, 5_000);
  assert.equal(meter.summary().embedding_tokens, 5_000);

  // A failed embedding costs nothing.
  meter.reserveEmbedding("nvidia/nemotron-3-embed-1b", "query")(0);
  assert.equal(meter.totalMicrousd, 5_000);
});

test("paid work is attributed to the meter it runs inside, across awaits", async () => {
  const first = new ApiUsageMeter(100_000);
  const second = new ApiUsageMeter(100_000);
  assert.equal(currentApiUsageMeter(), null);

  const simulatedSearch = async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    currentApiUsageMeter()?.reserveSearch();
  };

  await Promise.all([
    runWithApiUsageMeter(first, async () => {
      await simulatedSearch();
      await simulatedSearch();
    }),
    runWithApiUsageMeter(second, simulatedSearch),
  ]);

  assert.equal(first.summary().web_searches, 2);
  assert.equal(second.summary().web_searches, 1);
  // Work outside any public API request is never metered.
  await simulatedSearch();
  assert.equal(currentApiUsageMeter(), null);
});

test("a callback invoked from another context still bills the request that owns it", async () => {
  const meter = new ApiUsageMeter(100_000);
  // The AI SDK may run a tool's execute from a stream consumer's context. The
  // public tool registry re-enters the meter around execute for this reason.
  const execute = () => {
    currentApiUsageMeter()?.reserveSearch();
    return Promise.resolve("done");
  };
  const meteredExecute = () => runWithApiUsageMeter(meter, execute);

  // Invoke from outside any meter, as a stream consumer would.
  await meteredExecute();
  assert.equal(meter.summary().web_searches, 1);
});
