import assert from "node:assert/strict";
import test from "node:test";
import { isTeachRequest } from "./teach";

test("teaching requests are recognised in natural wording", () => {
  for (const spoken of [
    "Teach me this",
    "teach me how to use the timeline",
    "can you teach me that",
    "I want to learn how this works",
    "show me how to export",
    "walk me through this form",
    "explain this to me step by step",
    "draw how this works",
    "give me a tutorial",
  ]) {
    assert.equal(isTeachRequest(spoken), true, spoken);
  }
});

test("ordinary questions and actions are not lessons", () => {
  for (const spoken of ["what is this", "where is the export button", "email David", "how much AI usage do I have left", "what's the capital of France", ""]) {
    assert.equal(isTeachRequest(spoken), false, spoken);
  }
});

test("a video tag is removed from the lesson and becomes a search", async () => {
  const { extractVideoQuery } = await import("./teach");
  assert.deepEqual(
    extractVideoQuery("Open your editor first. [VIDEO:video editing basics for beginners] Then we can start."),
    { text: "Open your editor first. Then we can start.", query: "video editing basics for beginners" },
  );
  assert.deepEqual(extractVideoQuery("No tag here."), { text: "No tag here.", query: null });
  assert.deepEqual(extractVideoQuery("Broken [VIDEO:half"), { text: "Broken", query: null });
});
