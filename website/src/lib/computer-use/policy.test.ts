import test from "node:test";
import assert from "node:assert/strict";
import { computerModelRequestSchema, modelConfiguration, actionAssessmentSchema, computerUseEnabled } from "./policy";
import { isComputerTaskIntent } from "./intent";

test("feature flag and model selection fail closed with no provider fallback", () => {
  assert.equal(computerUseEnabled({}), false);
  assert.equal(computerUseEnabled({ REARVY_AGENT_S_ENABLED: "1" }), true);
  assert.throws(() => modelConfiguration("grounding", { NVIDIA_API_KEY: "nvidia" }), /OpenRouter/);
  assert.throws(() => modelConfiguration("reasoning", { OPENROUTER_API_KEY: "openrouter" }), /NVIDIA/);
  assert.equal(modelConfiguration("grounding", { OPENROUTER_API_KEY: "test" }).maxTokens, 1024);
});
test("proxy only accepts bounded image data and allowed model aliases", () => {
  const body = { model: "rearvy-agent-s-grounding", messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AA==" } }] }] };
  assert.equal(computerModelRequestSchema.safeParse(body).success, true);
  assert.equal(computerModelRequestSchema.safeParse({ ...body, model: "arbitrary/model" }).success, false);
  assert.equal(computerModelRequestSchema.safeParse({ ...body, api_key: "override" }).success, false);
  body.messages[0].content[0].image_url.url = "https://example.com/private";
  assert.equal(computerModelRequestSchema.safeParse(body).success, false);
  assert.equal(actionAssessmentSchema.safeParse({ decision: "allow", confidence_score: 2 }).success, false);
});
test("typed and spoken desktop requests route to computer tasks, questions do not", () => {
  for (const task of ["open notepad", "Maria please click the search button", "scroll down", "write a note on my desktop"]) assert.equal(isComputerTaskIntent(task), true, task);
  for (const task of ["How does computer use work?", "Explain how to click the button", "What is Agent S?"]) assert.equal(isComputerTaskIntent(task), false, task);
});
