import assert from "node:assert/strict";
import test from "node:test";
import { isAiAnswerWatchRequest, parseAiWatchVerdict } from "./ai-watch";

test("asking whether another AI has answered is a watch request", () => {
  for (const yes of [
    "has the AI answer come?",
    "did ChatGPT finish",
    "is the Claude response ready yet",
    "tell me when ChatGPT is done",
    "let me know if the AI output has come",
    "notify me when Gemini finishes",
    "check if the AI answer is ready",
  ]) assert.equal(isAiAnswerWatchRequest(yes), true, yes);
  for (const no of [
    "what is ChatGPT",
    "open Excel",
    "close the WhatsApp tab",
    "explain how AI works with a diagram",
    "hello",
  ]) assert.equal(isAiAnswerWatchRequest(no), false, no);
});

test("the vision verdict is read from its first word", () => {
  assert.deepEqual(parseAiWatchVerdict("FINISHED. ChatGPT gave a three step plan for the launch."), { state: "finished", agent: "ChatGPT", detail: "ChatGPT gave a three step plan for the launch." });
  assert.equal(parseAiWatchVerdict("WORKING - Claude is still streaming text.").state, "working");
  assert.equal(parseAiWatchVerdict("working: Claude is still streaming").agent, "Claude");
  assert.equal(parseAiWatchVerdict("NONE").state, "none");
  assert.equal(parseAiWatchVerdict("I am not sure what this is").state, "none", "unclear means none");
  assert.equal(parseAiWatchVerdict("FINISHED the answer is long").agent, "The AI");
});
