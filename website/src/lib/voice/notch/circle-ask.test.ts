import assert from "node:assert/strict";
import test from "node:test";
import { CIRCLE_NOTHING_DRAWN, CIRCLE_PROMPT, CIRCLE_QUESTION } from "./circle-ask";
import { isPointingRequest, isScreenQuestion } from "./notch-intents";

test("the circle question takes the fast, guided screen-answer path and counts as pointing", () => {
  assert.equal(isScreenQuestion(CIRCLE_QUESTION), true);
  assert.equal(isPointingRequest(CIRCLE_QUESTION), true);
});

test("the prompts name the keys and say nothing about transcribing", () => {
  assert.ok(CIRCLE_NOTHING_DRAWN.includes("Ctrl + Alt"));
  for (const text of [CIRCLE_PROMPT, CIRCLE_NOTHING_DRAWN, CIRCLE_QUESTION]) {
    assert.ok(!/transcrib/i.test(text), text);
  }
});
