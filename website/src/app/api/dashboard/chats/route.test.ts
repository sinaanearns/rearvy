import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { DecodedIdToken } from "firebase-admin/auth";
import { NextRequest } from "next/server";

import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { GET } from "./route";

function mockChatQueries(t: TestContext, read: () => Promise<{ docs: [] }>) {
  t.mock.method(
    adminAuth,
    "verifyIdToken",
    async () => ({ uid: "chat-owner" }) as DecodedIdToken,
  );
  t.mock.method(adminDb, "collection", (name: string) => {
    assert.equal(name, "chats");
    return {
      where(filter: unknown) {
        assert.ok(filter);
        return {
          select: (...fields: string[]) => {
            assert.ok(fields.includes("title") && !fields.includes("messages"));
            return { get: read };
          },
        };
      },
    };
  });
}

function chatHistoryRequest() {
  return new NextRequest("http://localhost/api/dashboard/chats?refresh=1", {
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
  mockChatQueries(t, async () => {
    throw new Error("Firestore backend unavailable");
  });
  const response = await GET(chatHistoryRequest());
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "Chat history is temporarily unavailable",
  });
});

test("concurrent and recent sidebar loads share a query per account, manual refresh still reads", async (t) => {
  let reads = 0;
  mockChatQueries(t, async () => {
    reads++;
    return { docs: [] };
  });
  const { dashboardHistory } = await import("@/lib/chat/dashboard-history");
  await Promise.all(
    Array.from({ length: 12 }, () => dashboardHistory("owner-a")),
  );
  await dashboardHistory("owner-a");
  assert.equal(reads, 1);
  await dashboardHistory("owner-b");
  await dashboardHistory("owner-a", true);
  assert.equal(reads, 3);
});
test("quota failure prevents repeated scans", async (t) => {
  let reads = 0;
  mockChatQueries(t, async () => {
    reads++;
    throw Object.assign(new Error("quota exceeded"), { code: 8 });
  });
  for (let i = 0; i < 3; i++)
    assert.equal((await GET(chatHistoryRequest())).status, 503);
  assert.equal(reads, 1);
});
