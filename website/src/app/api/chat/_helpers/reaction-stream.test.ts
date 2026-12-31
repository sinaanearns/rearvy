import assert from "node:assert/strict";
import test from "node:test";

import { analyzeUserMood } from "@/lib/chat/chat-emotion";
import {
  createReactionAwareUIMessageStream,
  stripLeadingReactionTagFromParts,
} from "./reaction-stream";
import type { ModelFallbackStreamChunk } from "./stream-fallback";

async function collectChunks(stream: ReadableStream<ModelFallbackStreamChunk>) {
  const reader = stream.getReader();
  const chunks: ModelFallbackStreamChunk[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return chunks;
}

test("createReactionAwareUIMessageStream strips split reaction tag and emits metadata", async () => {
  const raw = new ReadableStream<ModelFallbackStreamChunk>({
    start(controller) {
      controller.enqueue({ type: "start", messageId: "a1", messageMetadata: { chatId: "c1" } });
      controller.enqueue({ type: "text-start", id: "t1" });
      controller.enqueue({ type: "text-delta", id: "t1", delta: "[" });
      controller.enqueue({ type: "text-delta", id: "t1", delta: "[react:🔥" });
      controller.enqueue({ type: "text-delta", id: "t1", delta: "]] Let's go!" });
      controller.enqueue({ type: "text-end", id: "t1" });
      controller.enqueue({ type: "finish", finishReason: "stop", messageMetadata: { chatId: "c1" } });
      controller.close();
    },
  });

  const chunks = await collectChunks(
    createReactionAwareUIMessageStream({
      stream: raw,
      userText: "Just landed the client!!",
      userMessageId: "u1",
      moodAnalysis: analyzeUserMood({ userText: "Just landed the client!!" }),
    })
  );

  const text = chunks
    .filter((c) => c.type === "text-delta")
    .map((c) => c.delta)
    .join("");
  assert.equal(text, "Let's go!");
  const meta = chunks.find((c) => c.type === "message-metadata");
  assert.deepEqual(meta?.messageMetadata, {
    userMessageId: "u1",
    userMessageReaction: "🔥",
  });
  const finish = chunks.find((c) => c.type === "finish");
  assert.equal((finish?.messageMetadata as Record<string, unknown>)?.userMessageReaction, "🔥");
});

test("createReactionAwareUIMessageStream falls back on emotional turns without a tag", async () => {
  const raw = new ReadableStream<ModelFallbackStreamChunk>({
    start(controller) {
      controller.enqueue({ type: "text-start", id: "t1" });
      controller.enqueue({ type: "text-delta", id: "t1", delta: "Do it yourself then." });
      controller.enqueue({ type: "text-end", id: "t1" });
      controller.enqueue({ type: "finish", finishReason: "stop", messageMetadata: { chatId: "c1" } });
      controller.close();
    },
  });

  const chunks = await collectChunks(
    createReactionAwareUIMessageStream({
      stream: raw,
      userText: "Shut up you idiot",
      userMessageId: "u2",
      moodAnalysis: analyzeUserMood({ userText: "Shut up you idiot" }),
    })
  );

  const finish = chunks.find((c) => c.type === "finish");
  assert.equal((finish?.messageMetadata as Record<string, unknown>)?.userMessageReaction, "😡");
  assert.equal((finish?.messageMetadata as Record<string, unknown>)?.userMessageId, "u2");
});

test("stripLeadingReactionTagFromParts removes tag from stored parts cleanly", () => {
  assert.deepEqual(
    stripLeadingReactionTagFromParts([
      { type: "text", text: "[[react:🩷]] Got you!" },
      { type: "text", text: "Anything else?" },
    ]),
    [
      { type: "text", text: "Got you!" },
      { type: "text", text: "Anything else?" },
    ]
  );
});
