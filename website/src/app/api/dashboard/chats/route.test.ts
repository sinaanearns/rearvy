import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { DecodedIdToken } from "firebase-admin/auth";
import { NextRequest } from "next/server";

import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { GET } from "./route";

function mockChatQueries(t: TestContext, read: () => Promise<{ docs: [] }>) {
  t.mock.method(adminAuth, "verifyIdToken", async () => ({ uid: "chat-owner" }) as DecodedIdToken);
  t.mock.method(adminDb, "collection", (name: string) => {
    assert.equal(name, "chats");
    return {
      where(field: string, operator: string, uid: string) {
        assert.equal(uid, "chat-owner");
        assert.equal(operator, field === "user_id" ? "==" : "array-contains");
        return { get: read };
      },
    };
  });
}

function chatHistoryRequest() {
  return new NextRequest("http://localhost/api/dashboard/chats", {
    headers: { Authorization: "Bearer test-token" },
  });
}

test("an account with no saved chats receives an empty list", async (t) => {
  mockChatQueries(t, async () => ({ docs: [] }));
  const response = await GET(chatHistoryRequest());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { chats: [] });
});

test("a Firestore outage returns an unavailable error without exposing its details", async (t) => {
  mockChatQueries(t, async () => { throw new Error("Firestore backend unavailable"); });
  const response = await GET(chatHistoryRequest());
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Chat history is temporarily unavailable" });
});
