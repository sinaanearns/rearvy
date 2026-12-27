import assert from "node:assert/strict";
import test from "node:test";

process.env.INTEGRATION_ENCRYPTION_KEY ??= "a".repeat(64);

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import {
  deleteWebApiSite,
  getWebApiSiteRecord,
  learnedSpecOf,
  listWebApiSiteRecords,
  reserveWebApiCallSlot,
  sessionTextOf,
  syncWebApiSite,
  webApiSiteDocId,
} from "./store";
import { fixtureSpec } from "./test-fixtures";

const SESSION = JSON.stringify({
  cookies: [{ name: "sid", value: "secret-cookie-value-789", domain: "example.com", path: "/" }],
  values: { "x-csrf-token": "csrf-session-value-000" },
  updatedAt: "2026-10-09T00:00:00.000Z",
});

test("a learned spec and session are saved per owner, the session encrypted at rest", async () => {
  const memory = new InMemoryFirestore();
  const db = memory.asFirestore();
  await syncWebApiSite(db, "owner-a", { site: "fixture", spec: fixtureSpec("https://example.com"), sessionText: SESSION });

  const stored = memory.read(COLLECTIONS.WEB_API_SITES, webApiSiteDocId("owner-a", "fixture")) as Record<string, unknown>;
  assert.ok(stored);
  assert.equal(JSON.stringify(stored).includes("secret-cookie-value-789"), false, "no cookie value in plaintext");
  assert.equal(stored.logged_in, true);

  const record = await getWebApiSiteRecord(db, "owner-a", "fixture");
  assert.equal(learnedSpecOf(record)?.operations[0]?.name, "search");
  assert.equal(sessionTextOf(record), SESSION);
});

test("owners never see each other's sites", async () => {
  const memory = new InMemoryFirestore();
  const db = memory.asFirestore();
  await syncWebApiSite(db, "owner-a", { site: "fixture", spec: fixtureSpec("https://example.com"), sessionText: SESSION });

  assert.equal(await getWebApiSiteRecord(db, "owner-b", "fixture"), null);
  assert.deepEqual(await listWebApiSiteRecords(db, "owner-b"), []);
  assert.equal(await deleteWebApiSite(db, "owner-b", "fixture"), false);
  assert.equal((await listWebApiSiteRecords(db, "owner-a")).length, 1);
});

test("a spec that repeats a session value is refused, so a cookie never lands outside encryption", async () => {
  const memory = new InMemoryFirestore();
  const db = memory.asFirestore();
  const leaky = fixtureSpec("https://example.com");
  leaky.operations[0].request.headers = { accept: "application/json", "x-csrf-token": "csrf-session-value-000" } as never;
  await assert.rejects(
    syncWebApiSite(db, "owner-a", { site: "fixture", spec: leaky, sessionText: SESSION }),
    /live session value/
  );
  assert.equal(await getWebApiSiteRecord(db, "owner-a", "fixture"), null);
});

test("a spec for another site name, or a malformed session, is refused", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await assert.rejects(syncWebApiSite(db, "owner-a", { site: "other", spec: fixtureSpec("https://example.com") }), /not other/);
  await assert.rejects(syncWebApiSite(db, "owner-a", { site: "fixture", sessionText: "{not json" }), /not valid/);
  await assert.rejects(syncWebApiSite(db, "owner-a", { site: "../etc", sessionText: SESSION }), /site name/);
});

test("removing a site deletes the sign-in and spec but leaves a marker for the desktop", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await syncWebApiSite(db, "owner-a", { site: "fixture", spec: fixtureSpec("https://example.com"), sessionText: SESSION });
  assert.equal(await deleteWebApiSite(db, "owner-a", "fixture"), true);

  const record = await getWebApiSiteRecord(db, "owner-a", "fixture");
  assert.equal(record?.session, null);
  assert.equal(record?.spec_json, null);
  assert.equal(record?.logged_in, false);
  assert.ok(record?.forgotten_at, "the desktop is told to forget its copy");

  // A new sign-in afterwards clears the marker.
  await syncWebApiSite(db, "owner-a", { site: "fixture", sessionText: SESSION });
  assert.equal((await getWebApiSiteRecord(db, "owner-a", "fixture"))?.forgotten_at, null);
});

test("calls to one site are paced a second apart across instances", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const now = Date.parse("2026-10-09T12:00:00.000Z");
  assert.equal(await reserveWebApiCallSlot(db, "owner-a", "hacker-news", 1_000, now), 0);
  assert.equal(await reserveWebApiCallSlot(db, "owner-a", "hacker-news", 1_000, now + 200), 800);
  assert.equal(await reserveWebApiCallSlot(db, "owner-a", "hacker-news", 1_000, now + 300), 1_700);
  // Another owner and another site are not held back.
  assert.equal(await reserveWebApiCallSlot(db, "owner-b", "hacker-news", 1_000, now + 300), 0);
  assert.equal(await reserveWebApiCallSlot(db, "owner-a", "goodreads", 1_000, now + 300), 0);
});
