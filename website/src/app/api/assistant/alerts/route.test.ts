import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { invalidateAssistantAlertCache } from "@/lib/assistant-alerts-cache";
import { GET, PATCH } from "./route";

test("alert API shares reads only after auth and invalidates read-status writes", async (t) => {
  const rows = new Map([
    ["a", { user_id: "owner-a", is_read: false, created_at: "2026-10-03T10:00:00Z" }],
    ["b", { user_id: "owner-b", is_read: false, created_at: "2026-10-03T10:00:00Z" }],
  ]);
  let reads = 0;
  let verifications = 0;
  let failure: unknown;
  const query = (filters: Array<[string, unknown]> = [], limit = 100): unknown => ({
    where: (field: string, _op: string, value: unknown) => query([...filters, [field, value]], limit),
    orderBy: () => query(filters, limit),
    limit: (count: number) => query(filters, count),
    get: async () => {
      reads++;
      if (failure) throw failure;
      return { docs: [...rows].filter(([, row]) => filters.every(([key, value]) => (row as Record<string, unknown>)[key] === value))
        .slice(0, limit).map(([id, row]) => ({ id, data: () => ({ ...row }) })) };
    },
    doc: (id: string) => ({
      get: async () => ({ id, exists: rows.has(id), data: () => rows.get(id) }),
      update: async (updates: Record<string, unknown>) => {
        const row = rows.get(id);
        if (row) Object.assign(row, updates);
      },
    }),
  });
  t.mock.method(adminAuth, "verifyIdToken", async (token: string) => {
    verifications++;
    if (!token.startsWith("owner-")) throw new Error("Invalid token");
    return { uid: token, email: `${token}@example.test` } as DecodedIdToken;
  });
  t.mock.method(adminDb, "collection", (() => query()) as typeof adminDb.collection);
  const request = (owner: string, suffix = "") => new NextRequest(`http://localhost/api/assistant/alerts?limit=10${suffix}`, {
    headers: { Authorization: `Bearer ${owner}` },
  });
  t.after(() => {
    for (const owner of ["owner-a", "owner-b", "owner-quota"]) invalidateAssistantAlertCache(owner);
  });

  const duplicate = await Promise.all([GET(request("owner-a")), GET(request("owner-a"))]);
  assert.equal(reads, 1);
  assert.equal(verifications, 2);
  assert.equal(duplicate[0].headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual((await duplicate[0].json()).alerts.map((row: { id: string }) => row.id), ["a"]);
  const other = await GET(request("owner-b"));
  assert.deepEqual((await other.json()).alerts.map((row: { id: string }) => row.id), ["b"]);
  assert.equal(reads, 2);
  await GET(request("owner-a", "&unreadOnly=true"));
  assert.equal(reads, 3);
  const unauthenticated = await GET(new NextRequest("http://localhost/api/assistant/alerts?limit=10"));
  assert.equal(unauthenticated.status, 401);
  assert.equal(reads, 3);

  const patch = await PATCH(new NextRequest("http://localhost/api/assistant/alerts", {
    method: "PATCH", headers: { Authorization: "Bearer owner-a", "Content-Type": "application/json" },
    body: JSON.stringify({ id: "a", isRead: true }),
  }));
  assert.equal(patch.status, 200);
  const updated = await GET(request("owner-a", "&unreadOnly=true"));
  assert.deepEqual((await updated.json()).alerts, []);
  assert.equal(reads, 4);
  await GET(request("owner-a"));
  assert.equal(reads, 5);

  failure = { code: 8, message: "Quota exceeded" };
  const unavailable = await GET(request("owner-quota"));
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get("Retry-After"), "300");
  failure = undefined;
  assert.equal((await GET(request("owner-quota"))).status, 200);
  assert.equal(reads, 7, "Quota errors must not poison the cache");
});
