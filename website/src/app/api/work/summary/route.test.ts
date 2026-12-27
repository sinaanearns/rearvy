import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { GET } from "./route";

test("work summary counts owner-scoped documents without downloading collections", async (t) => {
  let aggregates = 0;
  const owners: unknown[] = [];
  t.mock.method(adminAuth, "verifyIdToken", async () => ({ uid: "owner" }) as DecodedIdToken);
  t.mock.method(adminDb, "collection", (() => ({
    where: (field: string, op: string, owner: unknown) => {
      assert.equal(field, "user_id");
      assert.equal(op, "==");
      owners.push(owner);
      return {
        get: () => { throw new Error("Full collection scans must not be used for counts"); },
        count: () => ({ get: async () => { aggregates++; return { data: () => ({ count: 42 }) }; } }),
      };
    },
  })) as unknown as typeof adminDb.collection);
  const response = await GET(new NextRequest("http://localhost/api/work/summary", {
    headers: { Authorization: "Bearer token", "x-rearvy-desktop": "1" },
  }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(aggregates, 11);
  assert.deepEqual(owners, Array(11).fill("owner"));
  assert.deepEqual(Object.values(body.counts), Array(11).fill(42));
  assert.equal(body.readiness.desktopRuntime, true);
});
