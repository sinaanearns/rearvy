import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { Query } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";

import { GET, POST } from "./route";

/** A fake adminDb.collection collection chain that records docs by id. */
function fakeCollection(store: Map<string, Record<string, unknown>>) {
  return ((name: string) => {
    assert.equal(name, COLLECTIONS.OUTREACH_SUPPRESSION);
    return {
      doc: (id: string) => ({
        set: async (data: Record<string, unknown>, _opts?: { merge?: boolean }) => {
          store.set(id, data);
        },
      }),
      where: (field: string, op: string, value: unknown) => {
        assert.equal(field, "email");
        assert.equal(op, "==");
        return {
          limit: (_n: number) => ({
            get: async () => ({
              docs: [...store.entries()]
                .filter(([, data]) => data.email === value)
                .map(([id, data]) => ({ id, data: () => data })),
            }),
          }),
        } as unknown as Query;
      },
    };
  }) as unknown as typeof adminDb.collection;
}

const get = (search: string) => GET(new NextRequest(`http://localhost:3000/api/outreach/unsubscribe?${search}`));

function entriesFor(store: Map<string, Record<string, unknown>>, email: string) {
  return [...store.values()].filter((d) => d.email === email);
}

test("unsubscribe GET records a global opt-out and answers with a friendly page", async (t) => {
  const store = new Map<string, Record<string, unknown>>();
  t.mock.method(adminDb, "collection", fakeCollection(store) as never);
  const response = await get("email=ada%40agency.example&campaignTag=pilots");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /opted out/);

  const forAda = entriesFor(store, "ada@agency.example");
  assert.equal(forAda.length, 2, "one campaign-scoped + one global entry");
  const tags = forAda.map((d) => d.campaignTag).sort();
  assert.deepEqual(tags, ["*", "pilots"]);
});

test("unsubscribe GET is idempotent: a repeat keeps one pair of entries", async (t) => {
  const store = new Map<string, Record<string, unknown>>();
  t.mock.method(adminDb, "collection", fakeCollection(store) as never);
  await get("email=rew%40studio.example&campaignTag=rew");
  await get("email=rew%40studio.example&campaignTag=rew");
  assert.equal(entriesFor(store, "rew@studio.example").length, 2);
});

test("unsubscribe GET rejects a missing or malformed address", async (t) => {
  const store = new Map<string, Record<string, unknown>>();
  t.mock.method(adminDb, "collection", fakeCollection(store) as never);
  const missing = await get("campaignTag=pilots");
  assert.equal(missing.status, 400);
  assert.match(await missing.text(), /could not process/i);
  assert.equal(store.size, 0, "nothing is recorded for invalid input");

  const malformed = await get("email=not-an-email");
  assert.equal(malformed.status, 400);
  assert.equal(store.size, 0);
});

test("bounce POST records a suppression with the bounce reason", async (t) => {
  const store = new Map<string, Record<string, unknown>>();
  t.mock.method(adminDb, "collection", fakeCollection(store) as never);
  const request = new NextRequest("http://localhost:3000/api/outreach/unsubscribe", {
    method: "POST",
    body: JSON.stringify({ type: "bounce", data: { to: "bounced@firm.example", campaignTag: "pilots" } }),
    headers: { "content-type": "application/json" },
  });
  const response = await POST(request);
  assert.equal(response.status, 200);
  const docs = entriesFor(store, "bounced@firm.example");
  assert.equal(docs.length, 2);
  assert.ok(docs.every((d) => d.reason === "bounce"));
});

test("bounce POST rejects a body without a usable address", async (t) => {
  const store = new Map<string, Record<string, unknown>>();
  t.mock.method(adminDb, "collection", fakeCollection(store) as never);
  const request = new NextRequest("http://localhost:3000/api/outreach/unsubscribe", {
    method: "POST",
    body: JSON.stringify({ type: "bounce", data: {} }),
    headers: { "content-type": "application/json" },
  });
  const response = await POST(request);
  assert.equal(response.status, 400);
  assert.equal(store.size, 0);
});
