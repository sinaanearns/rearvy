import assert from "node:assert/strict";
import test from "node:test";

import { applySpend, createSpendGuard, emptyUsage, type UsageDocument, type UsageStore } from "../business-accounts/usage";
import { PhoneProviderError, type PhoneProvider } from "./provider";
import { createPhoneService, type OutboundCallInput } from "./service";

function setup(options: { providerError?: Error } = {}) {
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
  const guard = createSpendGuard({ store, now: () => new Date("2026-10-13T09:00:00Z") });
  const placed: Array<{ from: string; to: string; answerUrl: string }> = [];
  const provider: PhoneProvider = {
    async searchNumbers() {
      return [];
    },
    async buyNumber() {},
    async releaseNumber() {},
    async placeCall(input) {
      if (options.providerError) throw options.providerError;
      placed.push(input);
      return { requestId: "req-1" };
    },
  };
  const events: string[] = [];
  const service = createPhoneService({
    provider,
    spend: guard,
    audit: async (event) => {
      events.push(event.action);
    },
  });
  return { service, placed, events, guard };
}

const input: OutboundCallInput = {
  business: { id: "acme", name: "Acme", platformCeilingUsdMonthly: 50, caps: { monthlyUsd: 50, resources: { outbound_calls: 2 } } },
  assistant: { id: "a1", name: "Maya", caps: null },
  from: "+912212345678",
  to: "+919876543210",
  purpose: "service",
  enabledCountries: ["IN"],
  recipientLocalHour: 11,
  onDoNotCallRegister: false,
  hasConsent: true,
  confidence: 0.9,
  recording: true,
  expectedMinutes: 3,
  answerUrl: "https://example.com/answer",
};

test("a compliant, in-budget call is placed and returns the disclosure the assistant must open with", async () => {
  const { service, placed, events, guard } = setup();
  const result = await service.placeOutboundCall(input);
  assert.deepEqual(result, {
    status: "placed",
    requestId: "req-1",
    disclosure: "Hello, this is Maya, an AI assistant calling on behalf of Acme. This call is being recorded.",
  });
  assert.deepEqual(placed, [{ from: input.from, to: input.to, answerUrl: input.answerUrl }]);
  assert.deepEqual(events, ["call.placed"]);
  const usage = await guard.usageThisMonth("acme");
  assert.equal(usage.business.resources.phone_minutes, 3);
  assert.ok(usage.business.usd > 0);
});

test("a call that breaks the rules is refused before it is charged or sent to the carrier", async () => {
  const { service, placed, events, guard } = setup();
  const result = await service.placeOutboundCall({ ...input, recipientLocalHour: 3 });
  assert.equal(result.status, "refused");
  assert.match(result.status === "refused" ? result.reasons.join(" ") : "", /9:00 and 21:00/);
  assert.equal(placed.length, 0);
  assert.deepEqual(events, ["call.refused"]);
  assert.equal((await guard.usageThisMonth("acme")).business.usd, 0);
});

test("malformed numbers and unsupported countries are refused", async () => {
  const { service } = setup();
  assert.equal((await service.placeOutboundCall({ ...input, to: "9876543210" })).status, "refused");
  assert.equal((await service.placeOutboundCall({ ...input, to: "+33123456789", enabledCountries: ["FR"] })).status, "refused");
});

test("a low-confidence call waits for the owner's approval and is not charged", async () => {
  const { service, placed, guard } = setup();
  const result = await service.placeOutboundCall({ ...input, confidence: 0.3 });
  assert.equal(result.status, "needs-approval");
  assert.equal(placed.length, 0);
  assert.equal((await guard.usageThisMonth("acme")).business.usd, 0);
  assert.equal((await service.placeOutboundCall({ ...input, confidence: 0.3, ownerApproved: true })).status, "placed");
});

test("once the daily outbound limit is reached, further calls are capped", async () => {
  const { service, events } = setup();
  assert.equal((await service.placeOutboundCall(input)).status, "placed");
  assert.equal((await service.placeOutboundCall(input)).status, "placed");
  const third = await service.placeOutboundCall(input);
  assert.equal(third.status, "capped");
  assert.match(third.status === "capped" ? third.blockedBy : "", /daily outbound_calls limit of 2/);
  assert.equal(events.at(-1), "call.capped");
});

test("when the carrier fails the charge is refunded, and the result says whether to retry", async () => {
  const transient = setup({ providerError: new PhoneProviderError("busy", 503) });
  const failed = await transient.service.placeOutboundCall(input);
  assert.deepEqual(failed, { status: "failed", message: "busy", retryable: true });
  const usage = await transient.guard.usageThisMonth("acme");
  assert.equal(usage.business.usd, 0, "the charge was given back");
  assert.equal(usage.business.resources.phone_minutes, 0);
  assert.equal(usage.days["2026-10-13"].business.outbound_calls, 0, "and the daily call slot too");
  assert.equal(transient.events.at(-1), "call.failed");

  const permanent = setup({ providerError: new PhoneProviderError("invalid number", 400) });
  const rejected = await permanent.service.placeOutboundCall(input);
  assert.equal(rejected.status === "failed" && rejected.retryable, false);
});
