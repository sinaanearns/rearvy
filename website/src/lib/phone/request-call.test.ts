import assert from "node:assert/strict";
import test from "node:test";

import { applySpend, createSpendGuard, emptyUsage, type UsageDocument, type UsageStore } from "../business-accounts/usage";
import { createCallApprovals, type CallRequestRecord, type CallRequestStore } from "./approvals";
import type { CallStore } from "./call-flow";
import type { ConsentRecord, ContactStore, OptOutRecord } from "./contacts";
import { createContacts } from "./contacts";
import type { ConversationState } from "./conversation";
import { createNumbers, type NumberStore, type OwnedNumber } from "./numbers";
import type { PhoneProvider } from "./provider";
import { requestCall } from "./request-call";
import { createPhoneService } from "./service";

function setup(options: { now?: Date; withNumber?: boolean; capUsd?: number } = {}) {
  const now = options.now ?? new Date("2026-10-13T05:30:00Z"); // 11:00 in India
  const usageDocs = new Map<string, UsageDocument>();
  const usageStore: UsageStore = {
    async read(b, m) {
      return usageDocs.get(`${b}__${m}`) ?? emptyUsage();
    },
    async reserve({ businessId, month, day, assistantId, decide }) {
      const key = `${businessId}__${month}`;
      const usage = usageDocs.get(key) ?? emptyUsage();
      const request = decide(usage);
      if (!request) return false;
      applySpend(usage, request, day, assistantId);
      usageDocs.set(key, usage);
      return true;
    },
  };
  const spend = createSpendGuard({ store: usageStore, now: () => now });
  const placed: string[] = [];
  const provider: PhoneProvider = {
    searchNumbers: async () => [],
    buyNumber: async () => undefined,
    releaseNumber: async () => undefined,
    placeCall: async ({ to }) => {
      placed.push(to);
      return { requestId: "req-1" };
    },
  };
  const phone = createPhoneService({ provider, spend, audit: async () => undefined });

  const owned = new Map<string, OwnedNumber>();
  if (options.withNumber !== false) {
    owned.set("+912212345678", {
      number: "+912212345678",
      businessId: "acme",
      country: "IN",
      assistantId: "a1",
      status: "active",
      monthlyUsd: 2.3,
      rentedAt: "x",
      releasedAt: null,
      complianceApplicationId: null,
      chargedThrough: "2026-10",
    });
  }
  const numberStore: NumberStore = {
    get: async (n) => owned.get(n) ?? null,
    listByBusiness: async (b) => [...owned.values()].filter((r) => r.businessId === b),
    listActive: async () => [...owned.values()],
    save: async (r) => void owned.set(r.number, r),
  };
  const numbers = createNumbers({ provider, store: numberStore, spend, audit: async () => undefined });

  const optOuts = new Map<string, OptOutRecord>();
  const contactStore: ContactStore = {
    getConsent: async (): Promise<ConsentRecord | null> => null,
    saveConsent: async () => undefined,
    getOptOut: async (b, n) => optOuts.get(`${b}|${n}`) ?? null,
    saveOptOut: async (r) => void optOuts.set(`${r.businessId}|${r.number}`, r),
  };
  const contacts = createContacts({ store: contactStore });

  const requests = new Map<string, CallRequestRecord>();
  const requestStore: CallRequestStore = {
    get: async (id) => requests.get(id) ?? null,
    listByBusiness: async (b) => [...requests.values()].filter((r) => r.businessId === b),
    save: async (r) => void requests.set(r.id, r),
  };
  let counter = 0;
  const approvals = createCallApprovals({ store: requestStore, placeCall: (i) => phone.placeOutboundCall(i), audit: async () => undefined, newId: () => `req${++counter}`, now: () => now });

  const states = new Map<string, ConversationState>();
  const calls: CallStore = {
    get: async (id) => states.get(id) ?? null,
    save: async (s) => void states.set(s.id, s),
    listRecent: async () => [...states.values()],
    deleteStartedBefore: async () => 0,
  };

  const call = (overrides: Partial<Parameters<typeof requestCall>[0]> = {}) =>
    requestCall({
      business: {
        id: "acme",
        name: "Acme",
        platformCeilingUsdMonthly: options.capUsd ?? 50,
        caps: { monthlyUsd: options.capUsd ?? 50, resources: {} },
        phoneCountries: ["IN"],
      },
      assistant: { id: "a1", name: "Maya", caps: undefined },
      to: "+919876543210",
      purpose: "service",
      objective: "your invoice",
      confidence: 0.9,
      answerUrlFor: (id) => `https://app.test/answer?cid=${id}`,
      newId: () => "call-1",
      now: () => now,
      services: { phone, numbers, contacts, approvals, calls },
      ...overrides,
    });
  return { call, placed, states, requests, optOuts };
}

test("a confident, compliant request places the call and records the conversation", async () => {
  const { call, placed, states } = setup();
  assert.deepEqual(await call(), { status: "placed", callId: "call-1" });
  assert.deepEqual(placed, ["+919876543210"]);
  assert.equal(states.get("call-1")?.status, "active");
  assert.equal(states.get("call-1")?.objective, "your invoice");
});

test("an assistant with no usable number cannot call", async () => {
  const { call, placed } = setup({ withNumber: false });
  assert.deepEqual(await call(), { status: "no-number" });
  assert.equal(placed.length, 0);
});

test("a call the assistant is unsure about waits for the owner instead of being dialled", async () => {
  const { call, placed, requests, states } = setup();
  const result = await call({ confidence: 0.5 });
  assert.equal(result.status, "waiting-for-approval");
  assert.equal(requests.size, 1);
  assert.equal(placed.length, 0);
  assert.equal(states.get("call-1")?.status, "ended", "the conversation record is closed until it is approved and placed again");
});

test("calls outside the recipient's hours, to people who opted out, and over a cap are refused or capped", async () => {
  const night = setup({ now: new Date("2026-10-13T20:00:00Z") }); // 01:30 in India
  const refused = await night.call();
  assert.equal(refused.status, "refused");
  assert.match(refused.status === "refused" ? refused.reasons.join(" ") : "", /9:00 and 21:00/);

  const marketing = setup();
  const noConsent = await marketing.call({ purpose: "marketing" });
  assert.equal(noConsent.status, "refused");

  const capped = setup({ capUsd: 0.001 });
  assert.equal((await capped.call()).status, "capped");
});

test("bad numbers and unsupported countries are refused before anything is saved", async () => {
  const { call, states } = setup();
  assert.equal((await call({ to: "9876543210" })).status, "unsupported");
  assert.equal((await call({ to: "+33123456789" })).status, "unsupported");
  assert.equal(states.size, 0);
});

test("a person who opted out is never called, whatever the purpose", async () => {
  const { call, placed, optOuts } = setup();
  optOuts.set("acme|+919876543210", { businessId: "acme", number: "+919876543210", channel: "sms", recordedAt: "x" });
  const result = await call({ purpose: "service" });
  assert.equal(result.status, "refused");
  assert.match(result.status === "refused" ? result.reasons.join(" ") : "", /asked not to be contacted/);
  assert.equal(placed.length, 0);
});
