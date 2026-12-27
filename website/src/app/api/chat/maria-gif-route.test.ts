import assert from "node:assert/strict";
import test from "node:test";
import type { DecodedIdToken } from "firebase-admin/auth";
import { NextRequest } from "next/server";
import { aiCompletionService } from "@/lib/ai/model-router";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { POST } from "./route";

test("Maria saves standalone GIFs and streams either a short reply or a silent finish", async (t) => {
  const userId = "gif-test-owner";
  const chatId = "gif-test-chat";
  const saved: Record<string, unknown>[] = [];
  const history = {
    docs: [{ id: "earlier", data: () => ({ role: "user", content: "That joke was awful" }) }],
  };
  t.mock.method(adminAuth, "verifyIdToken", async () => ({ uid: userId }) as DecodedIdToken);
  t.mock.method(adminDb, "collection", ((collection: string) => ({
    doc: () => ({
      get: async () => ({
        data: () => collection === COLLECTIONS.CHATS ? { user_id: userId, title: "GIFs" } : undefined,
      }),
      set: async (message: Record<string, unknown>) => { saved.push(message); },
      update: async () => {},
    }),
    where: () => ({ orderBy: () => ({ limit: () => ({ get: async () => history }) }) }),
  })) as unknown as typeof adminDb.collection);
  t.mock.method(adminDb, "batch", (() => ({
    set: (_ref: unknown, message: Record<string, unknown>) => { saved.push(message); },
    update: () => {},
    commit: async () => {},
  })) as unknown as typeof adminDb.batch);
  t.mock.method(adminDb, "runTransaction", (async (fn: (tx: unknown) => Promise<unknown>) => fn({
    get: async () => ({ data: () => undefined }),
    getAll: async (...refs: unknown[]) => refs.map(() => ({ data: () => undefined })),
    set: () => {},
  })) as unknown as typeof adminDb.runTransaction);

  let nextReply: string | null = "Okay, that got me 😂";
  const generate = t.mock.method(aiCompletionService, "generateText", async (
    options: Parameters<typeof aiCompletionService.generateText>[0]
  ) => {
    assert.match(JSON.stringify(options.messages), /Laughing dog/);
    assert.match(JSON.stringify(options.messages), /That joke was awful/);
    assert.equal(options.tools, undefined);
    return {
      text: JSON.stringify({ reply: nextReply }),
      modelRoute: {
        providerId: null, providerName: null, providerModel: null, costTier: null, baseUrl: null,
        reason: "Test model", requestedModel: null, task: "chat_assistant" as const,
        requiredCapabilities: [], capabilities: [], localPreferred: false,
        fallbacksTried: [], fallbackFailures: [], unavailableReason: null, selectedAt: new Date().toISOString(),
      },
    };
  });

  const sendGif = (id: string) => POST(new NextRequest("http://localhost/api/chat", {
    method: "POST",
    headers: { Authorization: "Bearer gif-test-token", "Content-Type": "application/json" },
    body: JSON.stringify({
      chatId,
      surface: "maria-chat",
      giphyGifId: "abc123",
      giphyGifTitle: "Laughing dog",
      giphyGifOnly: true,
      messages: [{ id, role: "user", parts: [{ type: "text", text: "Sent a GIF." }] }],
    }),
  }));

  const replied = await sendGif("gif-one");
  assert.equal(replied.status, 200);
  assert.match(await replied.text(), /Okay, that got me 😂/);
  assert.deepEqual(saved.map(({ role }) => role), ["user", "assistant"]);
  assert.deepEqual(saved[0].metadata, { source: "chat_request", giphyGifId: "abc123", giphyGifOnly: true });

  nextReply = null;
  const silent = await sendGif("gif-two");
  assert.equal(silent.status, 200);
  const stream = await silent.text();
  assert.match(stream, /"type":"finish"/);
  assert.match(stream, /"chatId":"gif-test-chat"/);
  assert.doesNotMatch(stream, /"type":"text-delta"/);
  assert.deepEqual(saved.map(({ role }) => role), ["user", "assistant", "user"]);
  assert.equal(generate.mock.callCount(), 2);
});
