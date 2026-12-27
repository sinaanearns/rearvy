import assert from "node:assert/strict";
import test from "node:test";
import type { ChatOnFinishCallback, UIMessage } from "ai";
import { shouldPlayChatCompletionSound } from "./response-completion.ts";

type FinishEvent = Parameters<ChatOnFinishCallback<UIMessage>>[0];
const answer: UIMessage = {
  id: "answer", role: "assistant", parts: [{ type: "text", text: "Done." }],
};
function event(overrides: Partial<FinishEvent> = {}): FinishEvent {
  return {
    message: answer, messages: [answer], finishReason: "stop",
    isAbort: false, isDisconnect: false, isError: false, ...overrides,
  };
}

test("completed text and generated files earn a completion cue", () => {
  assert.equal(shouldPlayChatCompletionSound(event(), false), true);
  assert.equal(shouldPlayChatCompletionSound(event({ finishReason: "length" }), false), true);
  assert.equal(shouldPlayChatCompletionSound(event({ message: {
    ...answer, parts: [{ type: "file", mediaType: "image/png", url: "/image.png" }],
  } }), false), true);
});

test("aborts, disconnects, failures, and missing terminal events stay silent", () => {
  for (const override of [
    { isAbort: true }, { isDisconnect: true }, { isError: true },
    { finishReason: undefined }, { finishReason: "error" },
    { finishReason: "content-filter" }, { finishReason: "tool-calls" },
  ] as Partial<FinishEvent>[]) {
    assert.equal(shouldPlayChatCompletionSound(event(override), false), false);
  }
});

test("automatic tool continuations, empty output, and reasoning-only output stay silent", () => {
  assert.equal(shouldPlayChatCompletionSound(event(), true), false);
  for (const message of [
    { ...answer, parts: [] },
    { ...answer, parts: [{ type: "text", text: "  " }] },
    { ...answer, parts: [{ type: "reasoning", text: "Thinking" }] },
    { ...answer, role: "user" },
  ] as UIMessage[]) {
    assert.equal(shouldPlayChatCompletionSound(event({ message }), false), false);
  }
});
