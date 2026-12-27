import assert from "node:assert/strict";
import test from "node:test";
import {
  CHAT_MODEL_OPTIONS,
  DEFAULT_CHAT_MODEL_TIER,
  getAvailableChatModels,
  resolveChatModelTier,
  resolveChatProviderModel,
} from "./models.ts";

test("Kimi built-in model uses Moonshot Kimi K2.6 on NVIDIA", () => {
  assert.equal(CHAT_MODEL_OPTIONS["kimi-k2.5"].label, "Kimi K2.6");
  assert.equal(
    resolveChatProviderModel("kimi-k2.5"),
    "moonshotai/kimi-k2.6"
  );
});

test("Nemotron Omni built-in model uses NVIDIA reasoning model ID", () => {
  assert.equal(
    CHAT_MODEL_OPTIONS["nemotron-omni"].label,
    "Nemotron 3 Nano Omni 30B A3B"
  );
  assert.equal(
    resolveChatProviderModel("nemotron-omni"),
    "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"
  );
});

test("legacy built-in routing options remain resolvable internally", () => {
  assert.equal(CHAT_MODEL_OPTIONS["rearvy-general-5.5"].label, "Rearvy General 5.5");
  assert.equal(CHAT_MODEL_OPTIONS["rearvy-expert-2.7"].label, "Rearvy Expert 2.7");
  assert.ok(resolveChatProviderModel("rearvy-general-5.5"));
  assert.ok(resolveChatProviderModel("rearvy-expert-2.7"));
});

test("Rearvy is the only user-selectable chat model", () => {
  assert.equal(DEFAULT_CHAT_MODEL_TIER, "auto");
  assert.equal(CHAT_MODEL_OPTIONS.auto.label, "Rearvy");
  assert.deepEqual(
    getAvailableChatModels("pro").map((model) => model.id),
    ["auto"]
  );
  assert.equal(resolveChatModelTier("free", "pro"), "auto");
  assert.equal(resolveChatModelTier("auto", "pro"), "auto");
});

test("specialist model options resolve to their full provider IDs", () => {
  assert.equal(
    resolveChatProviderModel("nemotron-super"),
    "nvidia/nemotron-3-super-120b-a12b"
  );
  assert.equal(
    resolveChatProviderModel("step-3.7-flash"),
    "stepfun-ai/step-3.7-flash"
  );
  assert.equal(
    resolveChatProviderModel("nemotron-ultra"),
    "nvidia/nemotron-3-ultra-550b-a55b"
  );
});

test("deprecated GLM and DeepSeek Pro options stay resolvable but are not advertised", () => {
  const visibleIds = getAvailableChatModels("pro").map((model) => model.id);
  assert.equal(visibleIds.includes("glm-5.2"), false);
  assert.equal(visibleIds.includes("glm-5.1"), false);
  assert.equal(visibleIds.includes("deepseek-v4-pro"), false);
  assert.equal(resolveChatModelTier("glm-5.2", "pro"), "glm-5.2");
});

test("explicit built-in chat models still resolve to their provider IDs", () => {
  assert.equal(
    resolveChatProviderModel("deepseek-v4-pro"),
    "deepseek-ai/deepseek-v4-pro"
  );
  assert.equal(
    resolveChatProviderModel("deepseek-v4-pro", { hasImageInput: true }),
    "deepseek-ai/deepseek-v4-pro"
  );
  assert.equal(resolveChatModelTier("kimi-k2.5", "pro"), "kimi-k2.5");
});
