import assert from "node:assert/strict";
import test from "node:test";
import { estimateMessageChars, estimateRequestTokens, requestFitsProvider } from "./provider-limits";

test("desktop screenshots count as image tokens, long text still counts in full", () => {
  const image = "data:image/png;base64," + "a".repeat(90000);
  assert.ok(estimateMessageChars([{ type: "image", image }]) < 5000);
  assert.ok(estimateMessageChars([{ type: "file", mediaType: "image/png", data: image }]) < 5000);
  assert.ok(estimateMessageChars([{ type: "text", text: image }]) > 90000);
});

test("a Maria-sized request (big prompt plus twelve tools) does not fit Groq's free tier", () => {
  const estimate = estimateRequestTokens({ systemChars: 14_000, messageChars: 3_000, toolCount: 12, outputTokens: 512 });
  assert.ok(estimate > 8_000, `estimated ${estimate}`);
  assert.equal(requestFitsProvider("groq", estimate), false);
});

test("a small request still goes to Groq", () => {
  const estimate = estimateRequestTokens({ systemChars: 3_000, messageChars: 400, toolCount: 3, outputTokens: 512 });
  assert.equal(requestFitsProvider("groq", estimate), true);
});

test("other providers are never excluded by size", () => {
  assert.equal(requestFitsProvider("nvidia", 50_000), true);
  assert.equal(requestFitsProvider("openrouter", 50_000), true);
  assert.equal(requestFitsProvider(null, 50_000), true);
});

test("bad inputs cannot make the estimate negative", () => {
  assert.equal(estimateRequestTokens({ systemChars: -5, messageChars: -5, toolCount: -1 }), 0);
});
