import assert from "node:assert/strict";
import test from "node:test";

import {
  API_CREDIT_CRITICAL_THRESHOLD_MICRODOLLARS,
  API_CREDIT_PRICING,
  API_CREDIT_WARNING_THRESHOLD_MICRODOLLARS,
  API_CREDIT_WELCOME_GRANT_MICRODOLLARS,
  calculateEmbeddingCreditCost,
  dailyRefillTopUpMicrousd,
  calculateTextCreditCost,
  calculateWebSearchCreditCost,
  createApiCreditBalance,
  estimateGeneratedTextUsage,
  estimateRequestInputTokens,
  estimateTextCreditReservation,
  formatApiCreditMicrodollars,
} from "./api-credit-policy";
import {
  PUBLIC_API_VISION_MODELS,
  getModelTokenRates,
  worstCaseTokenRates,
} from "./api-model-pricing";

// Stepfun Step 3.7 Flash: OpenRouter $0.20 in / $1.15 out per 1M, plus $1.
const STEP_FLASH_RATES = getModelTokenRates("stepfun-ai/step-3.7-flash").rates;
const VISION_RATES = worstCaseTokenRates(PUBLIC_API_VISION_MODELS);

test("gives each API account a visible five-dollar welcome balance", () => {
  const balance = createApiCreditBalance({
    balanceMicrousd: API_CREDIT_WELCOME_GRANT_MICRODOLLARS,
  });

  assert.equal(balance.available_display, "$5.00");
  assert.equal(balance.status, "healthy");
  assert.equal(balance.status_label, "Healthy");
});

test("uses the requested green, yellow, and red warning boundaries", () => {
  assert.equal(
    createApiCreditBalance({
      balanceMicrousd: API_CREDIT_WARNING_THRESHOLD_MICRODOLLARS,
    }).status,
    "healthy"
  );
  assert.equal(
    createApiCreditBalance({
      balanceMicrousd: API_CREDIT_WARNING_THRESHOLD_MICRODOLLARS - 1,
    }).status,
    "warning"
  );
  assert.equal(
    createApiCreditBalance({
      balanceMicrousd: API_CREDIT_CRITICAL_THRESHOLD_MICRODOLLARS,
    }).status,
    "critical"
  );
  assert.equal(createApiCreditBalance({ balanceMicrousd: 0 }).status, "empty");
});

test("subtracts in-flight reservations before accepting another request", () => {
  const balance = createApiCreditBalance({
    balanceMicrousd: 3_000_000,
    reservedMicrousd: 1_250_000,
  });

  assert.equal(balance.available_microusd, 1_750_000);
  assert.equal(balance.available_display, "$1.75");
  assert.equal(balance.status, "warning");
});

test("prices tokens at the serving model's OpenRouter price plus $1 per 1M", () => {
  assert.equal(
    calculateTextCreditCost({
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      rates: STEP_FLASH_RATES,
    }),
    1_200_000 + 2_150_000
  );
  assert.equal(
    calculateTextCreditCost({ inputTokens: 1, outputTokens: 0, rates: STEP_FLASH_RATES }),
    2
  );
});

test("publishes OpenRouter-based ranges, embeddings, images and search", () => {
  assert.equal(API_CREDIT_PRICING.basis, "openrouter_price_plus_markup");
  assert.equal(API_CREDIT_PRICING.markup_per_million_tokens_usd, 1);
  assert.equal(API_CREDIT_PRICING.input_per_million_usd_min, 1);
  assert.equal(API_CREDIT_PRICING.input_per_million_usd, 1.2);
  assert.equal(API_CREDIT_PRICING.output_per_million_usd_min, 1);
  assert.equal(API_CREDIT_PRICING.output_per_million_usd, 2.15);
  assert.equal(API_CREDIT_PRICING.embeddings_per_million_usd, 1);
  assert.equal(API_CREDIT_PRICING.image_generation_usd, 0.04);
  assert.equal(API_CREDIT_PRICING.web_search_per_thousand_usd, 8);
});

test("web search costs $8 per 1,000 and embeddings $1 per 1M tokens", () => {
  assert.equal(calculateWebSearchCreditCost(1), 8_000);
  assert.equal(calculateWebSearchCreditCost(1_000), 8_000_000);
  assert.equal(calculateWebSearchCreditCost(0), 0);
  assert.equal(calculateEmbeddingCreditCost({ inputTokens: 1_000_000 }), 1_000_000);
  assert.equal(calculateEmbeddingCreditCost({ inputTokens: 10 }), 10);
});

test("a stream without reported usage is estimated from what it produced", () => {
  const requestBody = { messages: [{ role: "user", content: "hello" }] };
  const estimate = estimateGeneratedTextUsage({
    baseInputTokens: 700,
    steps: [{ outputText: "x".repeat(400), toolResultText: "" }],
  });
  // The prompt as actually sent, not the hold's 4,096-token allowance.
  assert.equal(estimate.inputTokens, 700);
  assert.equal(estimate.outputTokens, 100);

  // Charging the estimate costs far less than the worst-case hold would.
  const hold = estimateTextCreditReservation({
    requestBody,
    maxOutputTokens: 8_192,
    rates: STEP_FLASH_RATES,
  });
  const charge = calculateTextCreditCost({ ...estimate, rates: STEP_FLASH_RATES });
  assert.ok(charge < hold / 2, `estimate ${charge} should be well under the hold ${hold}`);
});

test("a multi-step estimate counts reasoning, and later steps re-read earlier work", () => {
  const estimate = estimateGeneratedTextUsage({
    baseInputTokens: 1_000,
    toolDefinitionTokens: 500,
    steps: [
      // Step 1: reasoning plus a tool call, which returns 4,000 bytes of results.
      { outputText: "r".repeat(800) + '{"q":"x"}', toolResultText: "t".repeat(4_000) },
      // Step 2: the final answer.
      { outputText: "a".repeat(400), toolResultText: "" },
    ],
  });
  const step1Output = Math.ceil((800 + 9) / 4);
  const step2Input = 1_500 + step1Output + 1_000;
  assert.equal(estimate.outputTokens, step1Output + 100);
  assert.equal(estimate.inputTokens, 1_500 + step2Input);
});

test("a tool-enabled hold covers definitions and the growth of later steps", () => {
  const requestBody = { messages: [{ role: "user", content: "hello" }] };
  const withoutTools = estimateTextCreditReservation({
    requestBody,
    maxOutputTokens: 1_000,
    maxSteps: 5,
    rates: STEP_FLASH_RATES,
  });
  const withTools = estimateTextCreditReservation({
    requestBody,
    maxOutputTokens: 1_000,
    maxSteps: 5,
    rates: STEP_FLASH_RATES,
    toolDefinitionTokens: 3_000,
    toolResultAllowanceTokens: 12_000,
  });
  // Both holds re-read each step's output on later steps; tools add their
  // definitions on all 5 steps and 10 step-growths of tool results.
  const extraInputTokens = 3_000 * 5 + 12_000 * 10;
  const expectedExtra = Math.ceil((extraInputTokens * STEP_FLASH_RATES.inputMicrousdPerMillion) / 1_000_000);
  assert.ok(withTools - withoutTools >= expectedExtra - 1);
});

test("a message that merely starts with data: is counted as text, not as an image", () => {
  const text = `data:${"x".repeat(100_000)}`;
  const tokens = estimateRequestInputTokens({ messages: [{ role: "user", content: text }] });
  assert.ok(tokens > 20_000, `a 100KB string must not be estimated at ${tokens} tokens`);
});

test("reserves enough credit for the requested completion and possible tool steps", () => {
  const single = estimateTextCreditReservation({
    requestBody: { messages: [{ role: "user", content: "hello" }] },
    maxOutputTokens: 100,
    rates: STEP_FLASH_RATES,
  });
  const toolRun = estimateTextCreditReservation({
    requestBody: { messages: [{ role: "user", content: "hello" }] },
    maxOutputTokens: 100,
    maxSteps: 5,
    rates: STEP_FLASH_RATES,
  });

  assert.ok(toolRun > single);
  assert.equal(formatApiCreditMicrodollars(2_250_000), "$2.25");
});

test("an inline vision image is priced as an image, not as megabytes of base64", () => {
  // A ~1MB PNG becomes ~1.37MB of base64 in the request body.
  const inlineImage = `data:image/png;base64,${"A".repeat(1_370_000)}`;
  const visionRequest = {
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "What is in this picture?" },
          { type: "image_url", image_url: { url: inlineImage } },
        ],
      },
    ],
  };

  const tokens = estimateRequestInputTokens(visionRequest);

  // Counting the payload bytes would estimate ~343,000 tokens for one image.
  assert.ok(
    tokens < 5_000,
    `one image must not be estimated at ${tokens} tokens`
  );
  // It still costs more than the same request without a picture.
  const textOnly = estimateRequestInputTokens({
    messages: [{ role: "user", content: [{ type: "text", text: "What is in this picture?" }] }],
  });
  assert.ok(tokens > textOnly, "an image must still cost more than plain text");
});

test("a remote image url is charged the same allowance as an inline one", () => {
  const remote = estimateRequestInputTokens({
    messages: [
      {
        role: "user",
        content: [{ type: "image_url", image_url: { url: "https://example.com/a.png" } }],
      },
    ],
  });
  const inline = estimateRequestInputTokens({
    messages: [
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:image/png;base64,${"A".repeat(50_000)}` } },
        ],
      },
    ],
  });

  assert.ok(Math.abs(remote - inline) < 50, "image pricing must not depend on payload size");
});

test("each image is counted once and plain text is unaffected", () => {
  const one = estimateRequestInputTokens({
    messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }] }],
  });
  const two = estimateRequestInputTokens({
    messages: [
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
          { type: "image_url", image_url: { url: "data:image/png;base64,BBBB" } },
        ],
      },
    ],
  });
  assert.ok(two > one, "two images cost more than one");

  const plain = { messages: [{ role: "user", content: "hello" }] };
  assert.equal(estimateRequestInputTokens(plain), estimateRequestInputTokens(plain));
  assert.ok(estimateRequestInputTokens(plain) < 100);
});

test("a vision request no longer reserves an unaffordable amount", () => {
  const inlineImage = `data:image/png;base64,${"A".repeat(1_370_000)}`;
  const reservation = estimateTextCreditReservation({
    requestBody: {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Describe this" },
            { type: "image_url", image_url: { url: inlineImage } },
          ],
        },
      ],
    },
    maxOutputTokens: 1_024,
    rates: VISION_RATES,
  });

  // The $5 welcome grant is 5_000_000 microdollars; one vision call must sit
  // far below it rather than exhausting the balance.
  assert.ok(
    reservation < 500_000,
    `a single vision request reserved ${reservation} microdollars`
  );
});

test("a parsed image part is priced as an image, not as its base64", () => {
  const inline = `data:image/png;base64,${"A".repeat(1_370_000)}`;
  // The shape parseChatCompletionRequest hands to the model.
  const parsed = { messages: [{ role: "user", content: [{ type: "text", text: "What is this?" }, { type: "image", image: inline }] }] };
  const tokens = estimateRequestInputTokens(parsed);
  assert.ok(tokens < 5_000, `one parsed image must not be estimated at ${tokens} tokens`);
  const remote = estimateRequestInputTokens({ messages: [{ role: "user", content: [{ type: "image", image: "https://example.com/a.png" }] }] });
  assert.ok(remote >= 1_600, "a remote image still costs an image");
});

test("daily refill tops a low balance up to the $5 floor once per UTC day", () => {
  assert.equal(dailyRefillTopUpMicrousd({ balanceMicrousd: 1_200_000, lastRefillDay: "2026-10-05", today: "2026-10-06" }), 3_800_000);
  assert.equal(dailyRefillTopUpMicrousd({ balanceMicrousd: 0, lastRefillDay: "", today: "2026-10-06" }), 5_000_000);
});

test("daily refill never adds to a balance at or above the floor or twice in a day", () => {
  assert.equal(dailyRefillTopUpMicrousd({ balanceMicrousd: 20_000_000, lastRefillDay: "2026-10-05", today: "2026-10-06" }), 0);
  assert.equal(dailyRefillTopUpMicrousd({ balanceMicrousd: 1_000_000, lastRefillDay: "2026-10-06", today: "2026-10-06" }), 0);
});
