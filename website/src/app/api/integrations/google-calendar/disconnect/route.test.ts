import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { POST } from "./route";

test("Calendar disconnect authenticates, restricts owner and provider, preserves events, and supports retries", async t => {
  const filters: unknown[][] = [];
  const deleted: string[] = [];
  const touched = new Set<string>();
  let reads = 0;
  type FakeDoc = { id: string; ref: { id: string; delete(): Promise<void>; update(): Promise<void> }; data(): Record<string, unknown> };
  const account = (id: string, name: string): FakeDoc => ({
    id,
    ref: {
      id,
      delete: async () => {
        deleted.push(id);
        docs = docs.filter((doc) => doc.id !== id);
      },
      update: async () => {},
    },
    data: () => ({ provider: "google_calendar", provider_account_name: name, created_at: "2026-01-01T00:00:00Z" }),
  });
  let docs: FakeDoc[] = [account("calendar-owner", "owner@example.com")];

  t.mock.method(adminAuth, "verifyIdToken", async (token: string) => {
    if (token !== "owner") throw new Error("Invalid token");
    return { uid: "owner" } as DecodedIdToken;
  });
  t.mock.method(adminDb, "collection", ((name: string) => {
    touched.add(name);
    const query = {
      where: (...args: unknown[]) => { filters.push(args); return query; },
      limit: () => query,
      get: async () => {
        reads++;
        const rows = name === COLLECTIONS.INTEGRATIONS ? docs : [];
        return { docs: rows, empty: rows.length === 0, size: rows.length };
      },
    };
    return query;
  }) as unknown as typeof adminDb.collection);

  const request = (token?: string) => new NextRequest("http://localhost/api/integrations/google-calendar/disconnect?userId=other", {
    method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  assert.equal((await POST(request())).status, 401);
  assert.equal(reads, 0);

  assert.equal((await POST(request("owner"))).status, 200);
  assert.deepEqual(filters.slice(0, 2), [["user_id", "==", "owner"], ["provider", "==", "google_calendar"]]);
  assert.ok(!filters.some((filter) => filter[0] === "user_id" && filter[2] !== "owner"), "never another person's data");
  assert.deepEqual(deleted, ["calendar-owner"]);
  // Events are kept: only the connection and its sync jobs are read.
  assert.deepEqual([...touched].sort(), [COLLECTIONS.INTEGRATIONS, COLLECTIONS.INTEGRATION_SYNC_JOBS].sort());

  // A retry when nothing is connected still succeeds and deletes nothing more.
  assert.equal((await POST(request("owner"))).status, 200);
  assert.equal(deleted.length, 1);
});
