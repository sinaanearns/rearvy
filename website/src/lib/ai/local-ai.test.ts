import assert from "node:assert/strict";
import test from "node:test";
import { readLocalAIConfig } from "./local-ai.ts";

test("local inference is opt-in and does not need a provider key", () => {
  assert.equal(readLocalAIConfig({}).configured, false);
  const config = readLocalAIConfig({ LOCAL_AI_ENABLED: "1", LOCAL_AI_ONLY: "1" });
  assert.equal(config.configured, true);
  assert.equal(config.only, true);
  assert.equal(config.baseUrl, "http://127.0.0.1:11434/v1");
});

test("local-only inference rejects remote endpoints, credentials and cloud models", () => {
  for (const baseUrl of ["https://example.com/v1", "http://127.0.0.1.evil.test/v1", "http://user:pass@localhost/v1", "http://localhost/v1?key=secret", "invalid"]) {
    assert.equal(readLocalAIConfig({ LOCAL_AI_ENABLED: "1", LOCAL_AI_BASE_URL: baseUrl }).configured, false, baseUrl);
  }
  for (const model of ["qwen3.5:cloud", "gpt-oss:120b-cloud"]) {
    assert.equal(readLocalAIConfig({ LOCAL_AI_ENABLED: "1", LOCAL_AI_MODEL: model }).configured, false, model);
  }
  assert.equal(readLocalAIConfig({ LOCAL_AI_ENABLED: "1", LOCAL_AI_VISION_MODEL: "qwen3.5:cloud" }).configured, false);
});
