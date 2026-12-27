import assert from "node:assert/strict";
import test from "node:test";
import type { Firestore } from "firebase-admin/firestore";
import {
  checkFreeCloudAllowance,
  freeCloudAllowancePolicy,
  readDailyAiUsage,
  recordFreeCloudTokens,
} from "./free-cloud-allowance.ts";

// Serial transactions with staged writes model the store's atomic contract.
function store() {
  const rows = new Map<string, Record<string, unknown>>();
  let queue: Promise<unknown> = Promise.resolve();
  const db = {
    collection: () => ({ doc: (key: string) => ({ key }) }),
    runTransaction: (fn: (transaction: unknown) => Promise<unknown>) => {
      const task = queue.then(async () => {
        const pending = new Map<string, Record<string, unknown>>();
        const result = await fn({
          getAll: async (...refs: { key: string }[]) => refs.map(ref => ({ data: () => rows.get(ref.key) })),
          set: (ref: { key: string }, data: Record<string, unknown>) => pending.set(ref.key, data),
        });
        for (const [key, value] of pending) rows.set(key, value);
        return result;
      });
      queue = task.catch(() => undefined);
      return task;
    },
  } as unknown as Pick<Firestore, "collection" | "runTransaction">;
  return { db, rows };
}

const NAMES = ["FREE_CLOUD_AI_ENABLED", "FREE_CLOUD_AI_USER_DAILY_TOKENS", "FREE_CLOUD_AI_SHARED_DAILY_TOKENS"];

async function withEnv(values: Record<string, string | undefined>, run: () => Promise<void>) {
  const previous = Object.fromEntries(NAMES.map(name => [name, process.env[name]]));
  try {
    for (const name of NAMES) {
      const value = values[name];
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await run();
  } finally {
    for (const name of NAMES) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
}

test("daily token budget is spent by real usage, isolates users, caps the shared pool and resets in UTC", async () => {
  await withEnv({
    FREE_CLOUD_AI_ENABLED: "1",
    FREE_CLOUD_AI_USER_DAILY_TOKENS: "1000",
    FREE_CLOUD_AI_SHARED_DAILY_TOKENS: "1500",
  }, async () => {
    const { db, rows } = store();
    const now = Date.parse("2026-10-01T23:59:50Z");
    const fresh = await checkFreeCloudAllowance("owner", db, now);
    assert.equal(fresh?.allowed, true);
    assert.equal(fresh?.remaining, 1000);
    assert.equal(rows.size, 0, "a check never writes");

    await recordFreeCloudTokens("owner", db, 700, now);
    assert.equal((await checkFreeCloudAllowance("owner", db, now))?.remaining, 300);
    await recordFreeCloudTokens("owner", db, 400, now);
    const blocked = await checkFreeCloudAllowance("owner", db, now);
    assert.equal(blocked?.allowed, false);
    assert.equal(blocked?.scope, "user");
    assert.equal(blocked?.resetAt, Date.parse("2026-10-02T00:00:00Z"));

    // Another account has its own budget, but the shared pool (1,500) is nearly spent: 1,100 used.
    const other = await checkFreeCloudAllowance("visitor", db, now);
    assert.equal(other?.allowed, true);
    assert.equal(other?.remaining, 400);
    await recordFreeCloudTokens("visitor", db, 400, now);
    const shared = await checkFreeCloudAllowance("someone-else", db, now);
    assert.equal(shared?.allowed, false);
    assert.equal(shared?.scope, "shared");

    assert.ok([...rows.keys()].every(key => !key.includes("owner") && !key.includes("visitor")));
    assert.ok([...rows.values()].every(row => row.expires_at instanceof Date));
    assert.equal((await checkFreeCloudAllowance("owner", db, now + 10_000))?.allowed, true, "a new UTC day starts fresh");
  });
});

test("token recording ignores empty or invalid amounts and is off when the free mode is off", async () => {
  await withEnv({ FREE_CLOUD_AI_ENABLED: "1" }, async () => {
    const { db, rows } = store();
    assert.equal(await recordFreeCloudTokens("a", db, 0), null);
    assert.equal(await recordFreeCloudTokens("a", db, Number.NaN), null);
    assert.equal(await recordFreeCloudTokens("a", db, -5), null);
    assert.equal(rows.size, 0);
    await recordFreeCloudTokens("a", db, 12.9);
    assert.ok([...rows.values()].every(row => row.tokens === 12));
  });
  await withEnv({ FREE_CLOUD_AI_ENABLED: "0" }, async () => {
    const { db, rows } = store();
    assert.equal(await recordFreeCloudTokens("a", db, 100), null);
    assert.equal(await checkFreeCloudAllowance("a", db), null);
    assert.equal(rows.size, 0);
  });
});

test("the defaults fit about 10 users and bad settings or counters fail closed", async () => {
  await withEnv({ FREE_CLOUD_AI_ENABLED: "1" }, async () => {
    const policy = freeCloudAllowancePolicy();
    assert.equal(policy.userLimit, 50_000);
    assert.equal(policy.sharedLimit, 500_000);
    assert.ok(policy.userLimit * 10 <= policy.sharedLimit);
    const { db, rows } = store();
    await recordFreeCloudTokens("test", db, 5);
    const counter = [...rows.values()][0];
    for (const corrupt of ["corrupt", null, undefined, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      counter.tokens = corrupt;
      await assert.rejects(checkFreeCloudAllowance("test", db), /Invalid cloud allowance counter/);
      await assert.rejects(readDailyAiUsage("test", db), /Invalid cloud allowance counter/);
    }
    const unavailable = { ...db, runTransaction: async () => { throw new Error("store unavailable"); } };
    await assert.rejects(checkFreeCloudAllowance("test", unavailable), /store unavailable/);
    await assert.rejects(checkFreeCloudAllowance("", db), /authenticated/);
  });
  await withEnv({ FREE_CLOUD_AI_ENABLED: "1", FREE_CLOUD_AI_USER_DAILY_TOKENS: "0" }, async () => {
    const { db } = store();
    await assert.rejects(checkFreeCloudAllowance("owner", db), /Invalid/);
  });
});

test("reading usage never writes, reports tokens, reflects shared availability and renews at midnight UTC", async () => {
  await withEnv({
    FREE_CLOUD_AI_ENABLED: "1",
    FREE_CLOUD_AI_USER_DAILY_TOKENS: "1000",
    FREE_CLOUD_AI_SHARED_DAILY_TOKENS: "300",
  }, async () => {
    const { db, rows } = store();
    const now = Date.parse("2026-10-04T23:59:59Z");
    const fresh = await readDailyAiUsage("owner", db, now);
    if (fresh.status !== "limited") throw new Error("Expected a limited allowance");
    assert.equal(fresh.unit, "tokens");
    assert.equal(fresh.remaining, 300, "the shared pool is the smaller limit");
    assert.equal(fresh.used, 0);
    assert.equal(fresh.sharedLimited, true);
    assert.equal(rows.size, 0, "a read does not initialize counters");

    await recordFreeCloudTokens("another-account", db, 200, now);
    const before = structuredClone(rows);
    const repeated = await Promise.all(Array.from({ length: 20 }, () => readDailyAiUsage("owner", db, now)));
    for (const usage of repeated) {
      if (usage.status !== "limited") throw new Error("Expected a limited allowance");
      assert.equal(usage.remaining, 100);
      assert.equal(usage.used, 0);
      assert.doesNotMatch(JSON.stringify(usage), /another-account|user_id/);
    }
    assert.deepEqual(rows, before, "refreshing does not write");
    const next = await readDailyAiUsage("owner", db, now + 1000);
    if (next.status !== "limited") throw new Error("Expected a limited allowance");
    assert.equal(next.remaining, 300);
    assert.equal(next.resetAt, Date.parse("2026-10-06T00:00:00Z"));
    process.env.FREE_CLOUD_AI_ENABLED = "0";
    assert.equal((await readDailyAiUsage("owner", db, now)).status, "unmetered");
    await assert.rejects(readDailyAiUsage("", db, now), /authenticated/);
  });
});

test("counters written by the old request limit read as zero tokens instead of an error", async () => {
  await withEnv({ FREE_CLOUD_AI_ENABLED: "1" }, async () => {
    const { db, rows } = store();
    const now = Date.parse("2026-10-06T10:00:00Z");
    const day = "2026-10-06";
    rows.set(`${day}_shared`, { count: 7 });
    const usage = await readDailyAiUsage("owner", db, now);
    if (usage.status !== "limited") throw new Error("Expected a limited allowance");
    assert.equal(usage.used, 0);
    assert.equal(usage.remaining, 50_000);
  });
});
