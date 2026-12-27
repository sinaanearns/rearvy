import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { disconnectAccount } from "./disconnect-account.ts";

type Row = { id: string; data: Record<string, unknown> };

function fakeDb(t: { mock: { method: typeof test.mock.method } }, initial: Row[]) {
  let rows = [...initial];
  const deleted: string[] = [];
  const updates: Array<[string, Record<string, unknown>]> = [];
  const enqueued: string[] = [];
  const snapshotOf = (row: Row) => ({
    id: row.id,
    data: () => row.data,
    ref: {
      id: row.id,
      delete: async () => {
        deleted.push(row.id);
        rows = rows.filter((candidate) => candidate.id !== row.id);
      },
      update: async (patch: Record<string, unknown>) => {
        updates.push([row.id, patch]);
        Object.assign(row.data, patch);
      },
    },
  });
  t.mock.method(adminDb, "collection", ((name: string) => {
    const filters: Array<[string, unknown]> = [];
    const query = {
      where: (field: string, _op: string, value: unknown) => {
        filters.push([field, value]);
        return query;
      },
      limit: () => query,
      get: async () => {
        const matched =
          name === COLLECTIONS.INTEGRATIONS
            ? rows.filter((row) => filters.every(([field, value]) => row.data[field] === value))
            : [];
        return { docs: matched.map(snapshotOf), empty: matched.length === 0, size: matched.length };
      },
      doc: (id: string) => ({
        set: async () => {
          if (name === COLLECTIONS.INTEGRATION_SYNC_JOBS) enqueued.push(id);
        },
      }),
    };
    return query;
  }) as unknown as typeof adminDb.collection);
  return { deleted, updates, enqueued, rows: () => rows };
}

const gmail = (id: string, name: string, extra: Record<string, unknown> = {}): Row => ({
  id,
  data: { user_id: "owner", provider: "gmail", provider_account_name: name, created_at: id, ...extra },
});

test("disconnecting one of two accounts keeps the other, makes it the default, and re-syncs it", async (t) => {
  const db = fakeDb(t, [gmail("a-personal", "me@gmail.com", { is_default: true }), gmail("b-work", "me@acme.com")]);
  let cleared = 0;
  const response = await disconnectAccount({
    request: new NextRequest("http://localhost/x?integration_id=a-personal", { method: "POST" }),
    userId: "owner",
    provider: "gmail",
    label: "Gmail",
    clearUserData: async () => {
      cleared += 1;
    },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, removed: "a-personal", remaining: 1 });
  assert.deepEqual(db.deleted, ["a-personal"]);
  assert.deepEqual(db.updates, [["b-work", { is_default: true }]]);
  assert.equal(cleared, 1);
  assert.equal(db.enqueued.length, 1, "the remaining account is re-synced");
});

test("without an integration id the default account is the one removed", async (t) => {
  const db = fakeDb(t, [gmail("a-personal", "me@gmail.com"), gmail("b-work", "me@acme.com", { is_default: true })]);
  await disconnectAccount({
    request: new NextRequest("http://localhost/x", { method: "POST" }),
    userId: "owner",
    provider: "gmail",
    label: "Gmail",
  });
  assert.deepEqual(db.deleted, ["b-work"]);
});

test("another person's account id is not found and nothing is removed", async (t) => {
  const db = fakeDb(t, [gmail("a-personal", "me@gmail.com")]);
  const response = await disconnectAccount({
    request: new NextRequest("http://localhost/x?integration_id=someone-elses", { method: "POST" }),
    userId: "owner",
    provider: "gmail",
    label: "Gmail",
  });
  assert.equal(response.status, 404);
  assert.deepEqual(db.deleted, []);
});
