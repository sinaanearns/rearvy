import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { NextRequest } from "next/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { GET } from "./route";

test("usage API authenticates before reading, isolates owners, does not write, and fails without inventing balances", async t => {
  const envNames = ["FREE_CLOUD_AI_ENABLED", "FREE_CLOUD_AI_USER_DAILY_TOKENS", "FREE_CLOUD_AI_SHARED_DAILY_TOKENS"];
  const previous = envNames.map(name => [name, process.env[name]] as const);
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  process.env.FREE_CLOUD_AI_ENABLED = "1";
  process.env.FREE_CLOUD_AI_USER_DAILY_TOKENS = "10";
  process.env.FREE_CLOUD_AI_SHARED_DAILY_TOKENS = "25";
  let reads = 0;
  let fail = false;
  let ownerCount = 10;
  const ownerHash = createHash("sha256").update("owner-a").digest("hex");
  t.mock.method(adminAuth, "verifyIdToken", async (token: string) => {
    if (token !== "owner-a") throw new Error("Invalid token");
    return { uid: "owner-a" } as DecodedIdToken;
  });
  t.mock.method(adminDb, "collection", ((name: string) => {
    assert.equal(name, COLLECTIONS.FREE_CLOUD_CHAT_ALLOWANCES);
    return { doc: (key: string) => ({ key }) };
  }) as unknown as typeof adminDb.collection);
  t.mock.method(adminDb, "runTransaction", (async (fn: (tx: unknown) => Promise<unknown>) => {
    if (fail) throw Object.assign(new Error("8 RESOURCE_EXHAUSTED: Quota exceeded"), { code: 8 });
    return fn({
      getAll: async (...refs: { key: string }[]) => {
        reads++;
        assert.ok(refs[1].key.endsWith(ownerHash), "a query parameter cannot choose another owner");
        return refs.map((_, index) => ({ data: () => ({ tokens: ownerCount }) }));
      },
      set: () => { throw new Error("Usage lookup must never write"); },
    });
  }) as unknown as typeof adminDb.runTransaction);
  const request = (token?: string) => new NextRequest("http://localhost/api/ai/usage?userId=owner-b", {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  for (const token of [undefined, "bad-token"]) {
    const response = await GET(request(token));
    assert.equal(response.status, 401);
    assert.match(response.headers.get("Cache-Control")!, /no-store/);
  }
  assert.equal(reads, 0);
  const exhausted = await GET(request("owner-a"));
  assert.equal(exhausted.status, 200);
  assert.equal(exhausted.headers.get("Cache-Control"), "private, no-store");
  assert.equal(exhausted.headers.get("Vary"), "Authorization");
  const body = await exhausted.json();
  assert.equal(body.remaining, 0);
  assert.equal(body.exhaustedBy, "user");
  assert.equal(body.remainingTokens, null);
  assert.doesNotMatch(JSON.stringify(body), /owner-b|"sharedLimit"|"sharedCount"/);
  ownerCount = 2;
  assert.equal((await (await GET(request("owner-a"))).json()).remaining, 8);
  fail = true;
  const unavailable = await GET(request("owner-a"));
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).remaining, undefined);
  assert.ok(Number(unavailable.headers.get("Retry-After")) > 0);
  fail = false;
  assert.equal((await GET(request("owner-a"))).status, 503);
  assert.equal((await GET(request())).status, 401);
  assert.equal(reads, 2);
  process.env.FREE_CLOUD_AI_ENABLED = "0";
  const disabled = await GET(request("owner-a"));
  assert.equal((await disabled.json()).status, "unmetered");
});
