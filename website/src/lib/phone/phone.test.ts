import assert from "node:assert/strict";
import test from "node:test";

import { createSpendGuard, emptyUsage, applySpend, type UsageDocument, type UsageStore } from "../business-accounts/usage";
import {
  COUNTRY_RULES,
  MIN_AUTONOMOUS_CONFIDENCE,
  disclosureScript,
  evaluateOutboundCall,
  isSupportedCountry,
  type OutboundCallRequest,
} from "./compliance";
import { billableMinutes, callSpendRequest, estimateCallCostUsd } from "./cost";

const ok: OutboundCallRequest = {
  country: "IN",
  purpose: "service",
  recipientLocalHour: 11,
  onDoNotCallRegister: false,
  hasConsent: true,
  enabledCountries: ["IN"],
  confidence: 0.9,
  recording: false,
};

test("a lawful service call by a confident assistant is allowed, and must disclose it is an AI", () => {
  assert.deepEqual(evaluateOutboundCall(ok), { allowed: true, mustDisclose: true, recordingNotice: false });
  assert.deepEqual(evaluateOutboundCall({ ...ok, recording: true }), { allowed: true, mustDisclose: true, recordingNotice: true });
});

test("only countries with built-in rules can be called, and only if the business enabled them", () => {
  assert.equal(isSupportedCountry("IN"), true);
  assert.equal(isSupportedCountry("FR"), false);
  assert.deepEqual(evaluateOutboundCall({ ...ok, country: "FR", enabledCountries: ["FR"] }), {
    allowed: false,
    reasons: ["Calling FR is not supported yet."],
  });
  const off = evaluateOutboundCall({ ...ok, enabledCountries: ["US"] });
  assert.equal(off.allowed, false);
  assert.match(off.allowed ? "" : off.reasons[0], /not switched on for India/);
  assert.equal(evaluateOutboundCall({ ...ok, country: "in" }).allowed, true, "country codes are case-insensitive");
});

test("calls only start within the recipient's allowed hours", () => {
  for (const hour of [0, 8, 21, 23]) {
    const decision = evaluateOutboundCall({ ...ok, recipientLocalHour: hour });
    assert.equal(decision.allowed, false, `hour ${hour} in India`);
  }
  for (const hour of [9, 12, 20]) assert.equal(evaluateOutboundCall({ ...ok, recipientLocalHour: hour }).allowed, true, `hour ${hour}`);
  assert.equal(evaluateOutboundCall({ ...ok, country: "US", enabledCountries: ["US"], recipientLocalHour: 8 }).allowed, true);
  assert.equal(evaluateOutboundCall({ ...ok, recipientLocalHour: Number.NaN }).allowed, false);
  assert.equal(evaluateOutboundCall({ ...ok, recipientLocalHour: 10.5 }).allowed, false);
});

test("marketing calls need consent and a clean do-not-call check; unchecked counts as a no", () => {
  const marketing = { ...ok, purpose: "marketing" as const };
  assert.equal(evaluateOutboundCall(marketing).allowed, true);

  const noConsent = evaluateOutboundCall({ ...marketing, hasConsent: false });
  assert.equal(noConsent.allowed, false);
  assert.match(noConsent.allowed ? "" : noConsent.reasons.join(" "), /prior consent/);

  const listed = evaluateOutboundCall({ ...marketing, onDoNotCallRegister: true });
  assert.match(listed.allowed ? "" : listed.reasons.join(" "), /NDNC/);

  const unchecked = evaluateOutboundCall({ ...marketing, onDoNotCallRegister: null });
  assert.match(unchecked.allowed ? "" : unchecked.reasons.join(" "), /has not been checked/);

  // A service call to an existing customer does not need the marketing checks.
  assert.equal(evaluateOutboundCall({ ...ok, hasConsent: false, onDoNotCallRegister: null }).allowed, true);
});

test("a lawful but low-confidence call goes to the owner for approval instead of being placed", () => {
  const unsure = evaluateOutboundCall({ ...ok, confidence: MIN_AUTONOMOUS_CONFIDENCE - 0.01 });
  assert.deepEqual(unsure, {
    allowed: false,
    needsApproval: true,
    reasons: ["The assistant is not confident enough to place this call without the owner's approval."],
  });
  assert.equal(evaluateOutboundCall({ ...ok, confidence: MIN_AUTONOMOUS_CONFIDENCE }).allowed, true);
  assert.equal(evaluateOutboundCall({ ...ok, confidence: 0.2, ownerApproved: true }).allowed, true);
  assert.equal(evaluateOutboundCall({ ...ok, confidence: Number.NaN }).allowed && true, false);
});

test("owner approval never overrides the legal checks", () => {
  const blocked = evaluateOutboundCall({ ...ok, confidence: 0.1, ownerApproved: true, recipientLocalHour: 3 });
  assert.equal(blocked.allowed, false);
  assert.equal("needsApproval" in blocked && blocked.needsApproval, false);
  const marketing = evaluateOutboundCall({ ...ok, purpose: "marketing", hasConsent: false, ownerApproved: true });
  assert.equal(marketing.allowed, false);
});

test("every country's rules name a register and sensible hours", () => {
  for (const rules of Object.values(COUNTRY_RULES)) {
    assert.ok(rules.hours.start >= 6 && rules.hours.end <= 22 && rules.hours.start < rules.hours.end);
    assert.ok(rules.doNotCallRegister.length > 0);
  }
});

test("the opening line always says it is an AI and names the business", () => {
  assert.equal(
    disclosureScript({ assistantName: "Maya", businessName: "Acme", recording: true }),
    "Hello, this is Maya, an AI assistant calling on behalf of Acme. This call is being recorded."
  );
  assert.equal(
    disclosureScript({ assistantName: null, businessName: "Acme", recording: false }),
    "Hello, this is an AI assistant calling on behalf of Acme."
  );
});

test("calls are billed in whole minutes and estimated from carrier plus voice costs", () => {
  assert.equal(billableMinutes(0), 0);
  assert.equal(billableMinutes(1), 1);
  assert.equal(billableMinutes(61), 2);
  assert.equal(billableMinutes(Number.NaN), 0);
  assert.equal(estimateCallCostUsd("IN", 10), 0.345);
  assert.equal(estimateCallCostUsd("US", 10), 0.415);
  assert.deepEqual(callSpendRequest("US", 2.2), { usd: 0.1245, resources: { phone_minutes: 3, outbound_calls: 1 } });
  assert.equal(callSpendRequest("IN", 0).resources.phone_minutes, 1, "a call is at least one minute");
});

test("the spend guard blocks calls once the daily outbound limit is reached", async () => {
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
  const place = () =>
    guard.tryRecord({
      businessId: "acme",
      assistantId: "a1",
      request: callSpendRequest("IN", 3),
      ceilingUsd: 50,
      businessCaps: { monthlyUsd: 50, resources: { outbound_calls: 2 } },
    });
  assert.equal((await place()).allowed, true);
  assert.equal((await place()).allowed, true);
  const third = await place();
  assert.equal(third.allowed, false);
  assert.match(third.allowed ? "" : third.blockedBy, /daily outbound_calls limit of 2/);
});
