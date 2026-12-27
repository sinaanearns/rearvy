import assert from "node:assert/strict";
import test from "node:test";

import { applySpend, createSpendGuard, emptyUsage, type UsageDocument, type UsageStore } from "../business-accounts/usage";
import { ApprovalError, REQUEST_TTL_MS, createCallApprovals, type CallRequestRecord, type CallRequestStore } from "./approvals";
import type { PhoneProvider } from "./provider";
import { createPhoneService, type OutboundCallInput } from "./service";

function setup() {
  let time = new Date("2026-10-13T06:00:00Z").getTime();
  const clock = () => new Date(time);

  const documents = new Map<string, UsageDocument>();
  const usageStore: UsageStore = {
    async read(b, m) {
      return documents.get(`${b}__${m}`) ?? emptyUsage();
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
  const placed: string[] = [];
  const provider: PhoneProvider = {
    async searchNumbers() {
      return [];
    },
    async buyNumber() {},
    async releaseNumber() {},
    async placeCall({ to }) {
      placed.push(to);
      return { requestId: "req-9" };
    },
  };
  const phone = createPhoneService({ provider, spend: createSpendGuard({ store: usageStore, now: clock }), audit: async () => undefined });

  const records = new Map<string, CallRequestRecord>();
  const store: CallRequestStore = {
    get: async (id) => records.get(id) ?? null,
    listByBusiness: async (b) => [...records.values()].filter((r) => r.businessId === b),
    save: async (r) => void records.set(r.id, r),
  };
  const events: string[] = [];
  let counter = 0;
  const approvals = createCallApprovals({
    store,
    placeCall: (input) => phone.placeOutboundCall(input),
    audit: async (e) => void events.push(e.action),
    newId: () => `req${++counter}`,
    now: clock,
  });
  return { approvals, records, placed, events, advance: (ms: number) => void (time += ms) };
}

const request: Omit<OutboundCallInput, "recipientLocalHour" | "onDoNotCallRegister" | "hasConsent" | "ownerApproved"> = {
  business: { id: "acme", name: "Acme", platformCeilingUsdMonthly: 50, caps: { monthlyUsd: 50, resources: {} } },
  assistant: { id: "a1", name: "Maya", caps: null },
  from: "+912212345678",
  to: "+919876543210",
  purpose: "service",
  enabledCountries: ["IN"],
  confidence: 0.3,
  recording: false,
  expectedMinutes: 2,
  answerUrl: "https://example.com/answer",
};
const fresh = { recipientLocalHour: 11, hasConsent: true, onDoNotCallRegister: false };
const reasons = ["The assistant is not confident enough to place this call without the owner's approval."];

test("a call the assistant is unsure about is queued, and the same request is not queued twice", async () => {
  const { approvals, events } = setup();
  const first = await approvals.enqueue({ request, reasons });
  const second = await approvals.enqueue({ request, reasons });
  assert.equal(second.id, first.id);
  assert.equal(first.status, "pending");
  assert.deepEqual((await approvals.listPending("acme")).map((r) => r.id), [first.id]);
  assert.deepEqual(events, ["call.approval_requested"]);

  const other = await approvals.enqueue({ request: { ...request, to: "+919876500000" }, reasons });
  assert.notEqual(other.id, first.id);
});

test("approving places the call through the normal gate, with owner approval", async () => {
  const { approvals, placed, events } = setup();
  const queued = await approvals.enqueue({ request, reasons });
  const { record, result } = await approvals.approve({ businessId: "acme", id: queued.id, decidedBy: "acme__dana", fresh });
  assert.equal(result.status, "placed");
  assert.equal(record.status, "placed");
  assert.equal(record.carrierRequestId, "req-9");
  assert.equal(record.decidedBy, "acme__dana");
  assert.deepEqual(placed, ["+919876543210"]);
  assert.equal(events.at(-1), "call.approved");
  assert.deepEqual(await approvals.listPending("acme"), []);
});

test("approval never skips the legal checks: a stale request is refused if it is now outside calling hours", async () => {
  const { approvals, placed, records } = setup();
  const queued = await approvals.enqueue({ request, reasons });
  const { record, result } = await approvals.approve({
    businessId: "acme",
    id: queued.id,
    decidedBy: "acme__dana",
    fresh: { ...fresh, recipientLocalHour: 3 },
  });
  assert.equal(result.status, "refused");
  assert.equal(record.status, "refused");
  assert.match(record.reasons.join(" "), /9:00 and 21:00/);
  assert.equal(placed.length, 0);
  assert.equal(records.get(queued.id)?.status, "refused");
});

test("a marketing request is refused on approval if the person has since opted out or consent is missing", async () => {
  const { approvals, placed } = setup();
  const queued = await approvals.enqueue({ request: { ...request, purpose: "marketing" }, reasons });
  const { result } = await approvals.approve({
    businessId: "acme",
    id: queued.id,
    decidedBy: "acme__dana",
    fresh: { recipientLocalHour: 11, hasConsent: false, onDoNotCallRegister: true },
  });
  assert.equal(result.status, "refused");
  assert.equal(placed.length, 0);
});

test("a request can only be decided once, and only by its own business", async () => {
  const { approvals } = setup();
  const queued = await approvals.enqueue({ request, reasons });
  await assert.rejects(approvals.approve({ businessId: "other", id: queued.id, decidedBy: "x", fresh }), /not found/);
  await assert.rejects(approvals.reject({ businessId: "other", id: queued.id, decidedBy: "x" }), /not found/);

  const rejected = await approvals.reject({ businessId: "acme", id: queued.id, decidedBy: "acme__dana" });
  assert.equal(rejected.status, "rejected");
  await assert.rejects(approvals.approve({ businessId: "acme", id: queued.id, decidedBy: "acme__dana", fresh }), /already been dealt with/);
  await assert.rejects(approvals.reject({ businessId: "acme", id: queued.id, decidedBy: "acme__dana" }), ApprovalError);
});

test("a request expires after a day and cannot be approved", async () => {
  const { approvals, advance, placed } = setup();
  const queued = await approvals.enqueue({ request, reasons });
  advance(REQUEST_TTL_MS + 1);
  await assert.rejects(
    approvals.approve({ businessId: "acme", id: queued.id, decidedBy: "acme__dana", fresh }),
    (error: unknown) => error instanceof ApprovalError && error.status === 410
  );
  assert.equal(placed.length, 0);

  const later = await approvals.enqueue({ request: { ...request, to: "+919876511111" }, reasons });
  advance(REQUEST_TTL_MS + 1);
  assert.deepEqual(await approvals.listPending("acme"), [], "expired requests are cleared from the list");
  assert.ok(later.id);
});

test("the owner is told when a call is queued, once per request, and a failed alert does not stop the queue", async () => {
  const notified: string[] = [];
  const records = new Map<string, CallRequestRecord>();
  const store: CallRequestStore = {
    get: async (id) => records.get(id) ?? null,
    listByBusiness: async (b) => [...records.values()].filter((r) => r.businessId === b),
    save: async (r) => void records.set(r.id, r),
  };
  let counter = 0;
  const approvals = createCallApprovals({
    store,
    placeCall: async () => ({ status: "refused", reasons: ["x"] }),
    audit: async () => undefined,
    newId: () => `req${++counter}`,
    now: () => new Date("2026-10-13T06:00:00Z"),
    notifyOwner: async (record) => void notified.push(record.id),
  });
  const first = await approvals.enqueue({ request, reasons });
  await approvals.enqueue({ request, reasons }); // the same request again
  assert.deepEqual(notified, [first.id], "a repeat request does not alert again");

  const failing = createCallApprovals({
    store,
    placeCall: async () => ({ status: "refused", reasons: ["x"] }),
    audit: async () => undefined,
    newId: () => `req${++counter}`,
    now: () => new Date("2026-10-13T06:00:00Z"),
    notifyOwner: async () => {
      throw new Error("push down");
    },
  });
  const queued = await failing.enqueue({ request: { ...request, to: "+919876500001" }, reasons });
  assert.equal(queued.status, "pending");
});
