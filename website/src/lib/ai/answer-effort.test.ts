import test from "node:test";
import assert from "node:assert/strict";
import { needsDeliberation } from "./answer-effort";

test("requests that need analysis or a deliverable receive more effort", () => {
  for (const text of [
    "Make a video for Rearvy promo",
    "Take your time and verify it",
    "Compare vendors for our business",
    "Investigate why my build is broken",
    "Write a business plan for my shop",
  ])
    assert.equal(needsDeliberation(text), true, text);
});
test("simple messages and explicit speed preferences stay fast", () => {
  for (const text of [
    "hello",
    "Thanks!",
    "What is 6 + 5?",
    "Quick answer: compare vendors",
    "Explain the business plan in one sentence",
  ])
    assert.equal(needsDeliberation(text), false, text);
});
