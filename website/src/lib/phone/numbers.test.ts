import assert from "node:assert/strict";
import test from "node:test";

import { applySpend, createSpendGuard, emptyUsage, type UsageDocument, type UsageStore } from "../business-accounts/usage";
import { NumbersError, createNumbers, type NumberStore, type OwnedNumber, type PhoneBusiness } from "./numbers";
import { PhoneProviderError, type PhoneProvider } from "./provider";

function setup(options: { buyError?: Error; releaseError?: Error } = {}) {
  const documents = new Map<string, UsageDocument>();
  const usageStore: UsageStore = {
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
  let current = new Date("2026-10-13T09:00:00Z");
  const guard = createSpendGuard({ store: usageStore, now: () => current });

  const records = new Map<string, OwnedNumber>();
  const store: NumberStore = {
    get: async (n) => records.get(n) ?? null,
    listByBusiness: async (b) => [...records.values()].filter((r) => r.businessId === b),
    listActive: async () => [...records.values()].filter((r) => r.status === "active"),
    save: async (r) => void records.set(r.number, r),
  };
  const calls: string[] = [];
  const provider: PhoneProvider = {
    async searchNumbers() {
      return [];
    },
    async buyNumber({ number, complianceApplicationId }) {
      if (options.buyError) throw options.buyError;
      calls.push(`buy ${number} ${complianceApplicationId ?? ""}`.trim());
    },
    async releaseNumber(number) {
      if (options.releaseError) throw options.releaseError;
      calls.push(`release ${number}`);
    },
    async placeCall() {
      return { requestId: "x" };
    },
  };
  const events: string[] = [];
  const numbers = createNumbers({
    provider,
    store,
    spend: guard,
    audit: async (e) => void events.push(e.action),
    now: () => current,
  });
  return { numbers, records, calls, events, guard, setNow: (value: Date) => (current = value) };
}

const business: PhoneBusiness = { id: "acme", platformCeilingUsdMonthly: 10, caps: { monthlyUsd: 10, resources: {} }, phoneCountries: ["IN", "US"] };

test("renting a number charges the rental, buys it, and records it", async () => {
  const { numbers, calls, events, guard } = setup();
  const record = await numbers.rent({ business, number: "+14155559186" });
  assert.deepEqual(calls, ["buy +14155559186"]);
  assert.equal(record.status, "active");
  assert.equal(record.country, "US");
  assert.equal(record.monthlyUsd, 0.5);
  assert.equal((await guard.usageThisMonth("acme")).business.usd, 0.5);
  assert.deepEqual(events, ["number.rent"]);
});

test("an India number carries its compliance application to the carrier", async () => {
  const { numbers, calls } = setup();
  await numbers.rent({ business, number: "+912212345678", complianceApplicationId: "uuid-1" });
  assert.deepEqual(calls, ["buy +912212345678 uuid-1"]);
});

test("a country the platform admin has not enabled cannot be rented, and nothing is charged", async () => {
  const { numbers, calls, guard } = setup();
  await assert.rejects(
    numbers.rent({ business: { ...business, phoneCountries: ["US"] }, number: "+912212345678" }),
    (error: unknown) => error instanceof NumbersError && error.status === 403
  );
  await assert.rejects(numbers.rent({ business: { ...business, phoneCountries: undefined }, number: "+14155559186" }), /not been enabled/);
  await assert.rejects(numbers.rent({ business, number: "+33123456789" }), /not supported/);
  await assert.rejects(numbers.rent({ business, number: "4155559186" }), /international format/);
  assert.equal(calls.length, 0);
  assert.equal((await guard.usageThisMonth("acme")).business.usd, 0);
});

test("a number already in use cannot be rented again, but a released one can", async () => {
  const { numbers } = setup();
  await numbers.rent({ business, number: "+14155559186" });
  await assert.rejects(numbers.rent({ business, number: "+14155559186" }), (e: unknown) => e instanceof NumbersError && e.status === 409);
  await numbers.release({ businessId: "acme", number: "+14155559186" });
  const again = await numbers.rent({ business, number: "+14155559186" });
  assert.equal(again.status, "active");
});

test("the spending cap blocks a rental before the carrier is called", async () => {
  const { numbers, calls } = setup();
  await assert.rejects(
    numbers.rent({ business: { ...business, caps: { monthlyUsd: 0.1, resources: {} } }, number: "+14155559186" }),
    (error: unknown) => error instanceof NumbersError && error.status === 402
  );
  assert.equal(calls.length, 0);
});

test("when the carrier refuses, the charge is refunded and nothing is recorded", async () => {
  const { numbers, records, guard } = setup({ buyError: new PhoneProviderError("compliance_application_id is required", 400) });
  await assert.rejects(numbers.rent({ business, number: "+912212345678" }), /compliance_application_id is required/);
  assert.equal(records.size, 0);
  assert.equal((await guard.usageThisMonth("acme")).business.usd, 0);
});

test("releasing is limited to the owning business and marks the number released", async () => {
  const { numbers, calls, records } = setup();
  await numbers.rent({ business, number: "+14155559186", assistantId: "a1" });
  await assert.rejects(numbers.release({ businessId: "other", number: "+14155559186" }), /not found/);
  await assert.rejects(numbers.release({ businessId: "acme", number: "+14155550000" }), /not found/);

  const released = await numbers.release({ businessId: "acme", number: "+14155559186" });
  assert.equal(released.status, "released");
  assert.equal(released.assistantId, null);
  assert.deepEqual(calls, ["buy +14155559186", "release +14155559186"]);
  assert.equal(records.get("+14155559186")?.releasedAt, "2026-10-13T09:00:00.000Z");
  assert.deepEqual(await numbers.list("acme"), []);
});

test("an assistant has at most one number, and the number it calls from can be looked up", async () => {
  const { numbers } = setup();
  await numbers.rent({ business, number: "+14155559186" });
  await numbers.rent({ business, number: "+14155559187" });

  await numbers.assign({ businessId: "acme", number: "+14155559186", assistantId: "a1" });
  await assert.rejects(
    numbers.assign({ businessId: "acme", number: "+14155559187", assistantId: "a1" }),
    (e: unknown) => e instanceof NumbersError && e.status === 409
  );
  assert.equal((await numbers.numberFor("acme", "a1"))?.number, "+14155559186");
  assert.equal(await numbers.numberFor("acme", "a2"), null);

  await numbers.assign({ businessId: "acme", number: "+14155559186", assistantId: null });
  assert.equal(await numbers.numberFor("acme", "a1"), null);
  await assert.rejects(numbers.assign({ businessId: "other", number: "+14155559186", assistantId: "a9" }), /not found/);
});

test("each month's rental is charged once, and a number the business cannot afford is marked unpaid, not released", async () => {
  const { numbers, records, guard, setNow, events } = setup();
  await numbers.rent({ business, number: "+14155559186", assistantId: "a1" });
  await numbers.assign({ businessId: "acme", number: "+14155559186", assistantId: "a1" });
  const known = async () => business;

  assert.deepEqual(await numbers.renewMonthly({ businessFor: known }), { charged: 0, unpaid: 0, skipped: 1 });

  setNow(new Date("2026-11-02T03:00:00Z"));
  assert.deepEqual(await numbers.renewMonthly({ businessFor: known }), { charged: 1, unpaid: 0, skipped: 0 });
  assert.deepEqual(await numbers.renewMonthly({ businessFor: known }), { charged: 0, unpaid: 0, skipped: 1 });
  assert.equal(records.get("+14155559186")?.chargedThrough, "2026-11");
  assert.equal((await guard.usageThisMonth("acme")).business.usd, 0.5);

  setNow(new Date("2026-12-02T03:00:00Z"));
  const broke = async () => ({ ...business, caps: { monthlyUsd: 0, resources: {} } });
  assert.deepEqual(await numbers.renewMonthly({ businessFor: broke }), { charged: 0, unpaid: 1, skipped: 0 });
  assert.equal(records.get("+14155559186")?.status, "active", "never released automatically");
  assert.equal(records.get("+14155559186")?.unpaid, true);
  assert.equal(await numbers.numberFor("acme", "a1"), null, "an unpaid number cannot place calls");
  assert.ok(events.includes("number.unpaid"));

  assert.deepEqual(await numbers.renewMonthly({ businessFor: known }), { charged: 1, unpaid: 0, skipped: 0 });
  assert.equal(records.get("+14155559186")?.unpaid, false);
  assert.equal((await numbers.numberFor("acme", "a1"))?.number, "+14155559186");
});

test("a number whose business no longer exists is left alone", async () => {
  const { numbers, setNow } = setup();
  await numbers.rent({ business, number: "+14155559186" });
  setNow(new Date("2026-11-02T03:00:00Z"));
  assert.deepEqual(await numbers.renewMonthly({ businessFor: async () => null }), { charged: 0, unpaid: 0, skipped: 1 });
});
