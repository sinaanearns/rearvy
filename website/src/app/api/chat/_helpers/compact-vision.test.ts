import assert from "node:assert/strict";
import test from "node:test";
import type { ModelMessage } from "ai";
import { compactVisionMessages } from "./compact-vision";

const image: ModelMessage = {
  role: "user",
  content: [{ type: "image", image: new Uint8Array(50_000) }],
};
const retry: ModelMessage = { role: "user", content: "try again" };

test("image-only turn and retry retain the earlier question without large history", () => {
  const question: ModelMessage = { role: "user", content: "What color is the square?" };
  const history: ModelMessage[] = [{ role: "user", content: "x".repeat(32_000) }, question, image];
  assert.deepEqual(compactVisionMessages(history), [question, image]);
  assert.deepEqual(compactVisionMessages([...history, retry]), [question, image, retry]);
  assert.equal(history.length, 3);
});

test("retains image files but excludes tool calls, results and reasoning", () => {
  const file: ModelMessage = { role: "user", content: [
    { type: "file", mediaType: "image/png", data: new Uint8Array(8) },
  ] };
  assert.deepEqual(compactVisionMessages([
    file,
    { role: "assistant", content: [
      { type: "reasoning", text: "private" },
      { type: "tool-call", toolCallId: "1", toolName: "lookup", input: {} },
    ] },
    { role: "tool", content: [
      { type: "tool-result", toolCallId: "1", toolName: "lookup", output: { type: "text", value: "private" } },
    ] },
    retry,
  ]), [file, retry]);
});

test("never loses the latest request or silently falls back without the image", () => {
  assert.equal(compactVisionMessages([retry]), null);
  assert.equal(compactVisionMessages([image, { role: "assistant", content: "Done" }]), null);
  assert.equal(compactVisionMessages([image, { role: "user", content: "x".repeat(32_000) }]), null);
  assert.equal(compactVisionMessages([image, ...Array(10).fill(retry)]), null);
});
