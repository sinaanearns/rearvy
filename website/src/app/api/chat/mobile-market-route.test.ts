import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { DecodedIdToken } from "firebase-admin/auth";
import { NextRequest } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { POST } from "./route";

const userId = "mobile-test-owner";

function mockChat(t: TestContext, group = false) {
  const saved: Record<string, unknown>[] = [];
  t.mock.method(adminAuth, "verifyIdToken", async () => ({ uid: userId }) as DecodedIdToken);
  t.mock.method(adminDb, "collection", ((name: string) => ({
    doc: () => ({
      get: async () => ({ data: () => name === COLLECTIONS.CHATS ? {
        user_id: userId, title: "Market check", is_group: group,
        participant_ids: group ? [userId, "other-person"] : [userId],
      } : undefined }),
      set: async (message: Record<string, unknown>) => { saved.push(message); },
      update: async () => {},
    }),
    where: () => ({ orderBy: () => ({ limit: () => ({ get: async () => ({ docs: [] }) }) }) }),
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
  return saved;
}

function send(text: string) {
  return POST(new NextRequest("http://localhost/api/chat", {
    method: "POST",
    headers: { Authorization: "Bearer mobile-fixture", "Content-Type": "application/json" },
    body: JSON.stringify({
      chatId: "mobile-chat-fixture",
      surface: "maria-chat",
      messages: [{ id: "user-message", role: "user", parts: [{ type: "text", text }] }],
    }),
  }));
}

test("a mobile stock request streams and stores the chart descriptor", async (t) => {
  const saved = mockChat(t);
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.hostname, "query1.finance.yahoo.com");
    assert.match(url.pathname, /\/AAPL$/);
    return Response.json({
      chart: { result: [{
        timestamp: [1_765_000_000, 1_765_086_400],
        indicators: { quote: [{ open: [100, 110], high: [115, 125], low: [95, 105], close: [110, 121] }] },
      }] },
    });
  });

  const response = await send("How is AAPL doing?");
  assert.equal(response.status, 200);
  const stream = await response.text();
  assert.match(stream, /"toolName":"getMarketChart"/);
  assert.match(stream, /"output":\{"symbol":"AAPL","timeframe":"D1"\}/);
  assert.match(stream, /\+10.00%/);
  const assistant = saved.find((message) => message.role === "assistant");
  assert.match(JSON.stringify(assistant?.parts), /getMarketChart/);
});

test("a shared mobile chat never fetches the sender's calendar", async (t) => {
  mockChat(t, true);
  const fetchCalls = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Private calendar lookup attempted");
  });
  const response = await send("What meetings do I have coming up?");
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Open a private chat to see your calendar/);
  assert.equal(fetchCalls.mock.callCount(), 0);
});
