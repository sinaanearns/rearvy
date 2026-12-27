import assert from "node:assert/strict";
import test from "node:test";

import { applySpend, createSpendGuard, emptyUsage, scopeUsage, type UsageDocument, type UsageStore } from "./usage";

function memoryUsageStore() {
  const documents = new Map<string, UsageDocument>();
  const store: UsageStore = {
    async read(businessId, month) {
      return documents.get(`${businessId}__${month}`) ?? emptyUsage();
    },
    async reserve({ businessId, month, day, assistantId, decide }) {
      const key = `${businessId}__${month}`;
      const usage = documents.get(key) ?? emptyUsage();
      const request = decide(usage);
      if (!request) return false;
      applySpend(usage, request, day, assistantId);
      documents.set(key, usage);
      return true;
    },
  };
  return { store, documents };
}

const at = (iso: string) => () => new Date(iso);
const base = {
  businessId: "acme",
  ceilingUsd: 100,
  businessCaps: { monthlyUsd: 10, resources: { outbound_calls: 2, phone_minutes: 60 } },
};

test("allowed spend is recorded against the business and the assistant", async () => {
  const { store } = memoryUsageStore();
  const guard = createSpendGuard({ store, now: at("2026-10-13T09:00:00Z") });
  const outcome = await guard.tryRecord({ ...base, assistantId: "a1", request: { usd: 1.5, resources: { phone_minutes: 10 } } });
  assert.deepEqual(outcome, { allowed: true, level: "ok", warnings: [] });

  const usage = await guard.usageThisMonth("acme");
  assert.equal(usage.business.usd, 1.5);
  assert.equal(usage.business.resources.phone_minutes, 10);
  assert.equal(usage.assistants.a1.usd, 1.5);
});

test("a refused spend records nothing, and the cap holds across many requests", async () => {
  const { store } = memoryUsageStore();
  const guard = createSpendGuard({ store, now: at("2026-10-13T09:00:00Z") });
  let allowed = 0;
  for (let index = 0; index < 20; index += 1) {
    const outcome = await guard.tryRecord({ ...base, assistantId: null, request: { usd: 1 } });
    if (outcome.allowed) allowed += 1;
  }
  assert.equal(allowed, 10, "exactly the $10 cap worth of $1 actions got through");
  assert.equal((await guard.usageThisMonth("acme")).business.usd, 10);
  const blocked = await guard.tryRecord({ ...base, assistantId: null, request: { usd: 1 } });
  assert.equal(blocked.allowed, false);
});

test("racing requests cannot both take the last of a cap", async () => {
  const { store } = memoryUsageStore();
  const guard = createSpendGuard({ store, now: at("2026-10-13T09:00:00Z") });
  const results = await Promise.all(
    Array.from({ length: 15 }, () => guard.tryRecord({ ...base, assistantId: null, request: { usd: 1 } }))
  );
  assert.equal(results.filter((result) => result.allowed).length, 10);
});

test("an assistant's own cap blocks it while the business still has room", async () => {
  const { store } = memoryUsageStore();
  const guard = createSpendGuard({ store, now: at("2026-10-13T09:00:00Z") });
  const assistantCaps = { monthlyUsd: 2, resources: {} };
  assert.equal((await guard.tryRecord({ ...base, assistantId: "a1", assistantCaps, request: { usd: 2 } })).allowed, true);
  const refused = await guard.tryRecord({ ...base, assistantId: "a1", assistantCaps, request: { usd: 0.5 } });
  assert.equal(refused.allowed, false);
  assert.equal((await guard.tryRecord({ ...base, assistantId: "a2", request: { usd: 0.5 } })).allowed, true);
});

test("warnings appear from 80% and the business ceiling applies when no cap is set", async () => {
  const { store } = memoryUsageStore();
  const guard = createSpendGuard({ store, now: at("2026-10-13T09:00:00Z") });
  await guard.tryRecord({ ...base, assistantId: null, request: { usd: 7 } });
  const warn = await guard.tryRecord({ ...base, assistantId: null, request: { usd: 1.5 } });
  assert.equal(warn.allowed && warn.level, "warn");

  const noCap = await guard.tryRecord({ businessId: "free", assistantId: null, ceilingUsd: 3, businessCaps: undefined, request: { usd: 4 } });
  assert.equal(noCap.allowed, false, "the ceiling applies when the owner set nothing");
});

test("daily limits reset each day while monthly totals carry on", async () => {
  const { store } = memoryUsageStore();
  let current = new Date("2026-10-13T09:00:00Z");
  const guard = createSpendGuard({ store, now: () => current });
  const call = () => guard.tryRecord({ ...base, assistantId: "a1", request: { usd: 0.1, resources: { outbound_calls: 1 } } });

  assert.equal((await call()).allowed, true);
  assert.equal((await call()).allowed, true);
  assert.equal((await call()).allowed, false, "the third outbound call today is over the daily limit of 2");

  current = new Date("2026-10-14T09:00:00Z");
  assert.equal((await call()).allowed, true, "a new day starts a fresh daily count");
  assert.equal((await guard.usageThisMonth("acme")).business.usd, 0.3);
});

test("usage resets in a new month", async () => {
  const { store } = memoryUsageStore();
  let current = new Date("2026-10-31T23:00:00Z");
  const guard = createSpendGuard({ store, now: () => current });
  for (let index = 0; index < 10; index += 1) await guard.tryRecord({ ...base, assistantId: null, request: { usd: 1 } });
  assert.equal((await guard.tryRecord({ ...base, assistantId: null, request: { usd: 1 } })).allowed, false);
  current = new Date("2026-11-01T00:30:00Z");
  assert.equal((await guard.tryRecord({ ...base, assistantId: null, request: { usd: 1 } })).allowed, true);
});

test("scoping merges today's daily counts into the monthly totals", () => {
  const document = emptyUsage();
  applySpend(document, { usd: 1, resources: { outbound_calls: 2, sms_count: 3 } }, "2026-10-13", "a1");
  const scoped = scopeUsage(document, "2026-10-13", "a1");
  assert.deepEqual(scoped.business, { usd: 1, resources: { sms_count: 3, outbound_calls: 2 } });
  assert.deepEqual(scoped.assistant?.resources, { sms_count: 3, outbound_calls: 2 });
  assert.deepEqual(scopeUsage(document, "2026-10-14", "a1").business.resources, { sms_count: 3 });
  assert.equal(scopeUsage(document, "2026-10-13", null).assistant, null);
});
