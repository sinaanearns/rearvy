import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { GET } from "./route";

test("voice note synthesis uses the saved transcript only after verifying access", async t => {
  const chatId = "chat-1";
  const messageId = "11111111-1111-4111-8111-111111111111";
  const route = { params: Promise.resolve({ chatId, messageId }) };
  const request = (uid?: string) => new NextRequest(`http://localhost/api/chat/voice-notes/${chatId}/${messageId}?text=unauthorized`, {
    headers: uid ? { Authorization: `Bearer ${uid}` } : {},
  });
  const previous = process.env.ELEVENLABS_API_KEY;
  process.env.ELEVENLABS_API_KEY = "tts-test";
  t.after(() => {
    if (previous === undefined) delete process.env.ELEVENLABS_API_KEY;
    else process.env.ELEVENLABS_API_KEY = previous;
  });
  t.mock.method(adminAuth, "verifyIdToken", async (uid: string) => ({ uid }) as DecodedIdToken);
  let storedChatId = "other-chat";
  const collection = t.mock.method(adminDb, "collection", ((name: string) => ({
    doc: (id: string) => ({ get: async () => ({ data: () => {
      if (name === COLLECTIONS.CHATS && id === chatId) return { user_id: "owner", participant_ids: ["member"] };
      if (name === COLLECTIONS.MESSAGES && id === messageId) {
        return { chat_id: storedChatId, role: "assistant", content: "**The saved reply.**", metadata: { voiceNote: true } };
      }
      throw new Error("Unexpected document read");
    } }) }),
  })) as unknown as typeof adminDb.collection);
  let providerInput: string | undefined;
  const bytes = Uint8Array.of(255, 251, 0, 1, 2, 3);
  const synthesize = t.mock.method(globalThis, "fetch", async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    providerInput = JSON.parse(String(init?.body)).text;
    return new Response(bytes, { headers: { "Content-Type": "audio/mpeg" } });
  });

  assert.equal((await GET(request(), route)).status, 401);
  assert.equal(collection.mock.callCount(), 0);
  assert.equal((await GET(request("outsider"), route)).status, 404);
  assert.equal((await GET(request("owner"), route)).status, 404);
  assert.equal(synthesize.mock.callCount(), 0);

  storedChatId = chatId;
  const audio = await GET(request("member"), route);
  assert.equal(audio.status, 200);
  assert.equal(audio.headers.get("Content-Type"), "audio/mpeg");
  assert.equal(audio.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(new Uint8Array(await audio.arrayBuffer()), bytes);
  assert.equal(providerInput, "The saved reply.");
});
