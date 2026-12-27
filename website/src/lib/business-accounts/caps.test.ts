import assert from "node:assert/strict";
import test from "node:test";

import {
  CapError,
  dayKey,
  effectiveAssistantUsd,
  effectiveBusinessUsd,
  evaluateSpend,
  monthKey,
  parseCapSet,
  type CapSet,
} from "./caps";

const none: CapSet = { monthlyUsd: null, resources: {} };
const usage = (usd: number, resources: Record<string, number> = {}) => ({ usd, resources });

test("a business with no cap is held to the platform ceiling, never unlimited", () => {
  assert.equal(effectiveBusinessUsd(none, 250), 250);
  assert.equal(effectiveBusinessUsd({ monthlyUsd: 100, resources: {} }, 250), 100);
  // A ceiling lowered after the owner set a cap still wins.
  assert.equal(effectiveBusinessUsd({ monthlyUsd: 400, resources: {} }, 250), 250);
});

test("an assistant cannot spend past the business cap", () => {
  assert.equal(effectiveAssistantUsd(null, 100), 100);
  assert.equal(effectiveAssistantUsd({ monthlyUsd: 30, resources: {} }, 100), 30);
  assert.equal(effectiveAssistantUsd({ monthlyUsd: 500, resources: {} }, 100), 100);
});

test("owner caps are validated against the ceiling and the parent cap", () => {
  const ok = parseCapSet({ monthlyUsd: 80, resources: { phone_minutes: 600, outbound_calls: 50 } }, { ceilingUsd: 100 });
  assert.deepEqual(ok, { monthlyUsd: 80, resources: { phone_minutes: 600, outbound_calls: 50 } });
  assert.deepEqual(parseCapSet({}, { ceilingUsd: 100 }), { monthlyUsd: null, resources: {} });

  assert.throws(() => parseCapSet({ monthlyUsd: 101 }, { ceilingUsd: 100 }), /platform ceiling/);
  assert.throws(() => parseCapSet({ monthlyUsd: 60 }, { ceilingUsd: 100, parentUsd: 50 }), /business cap/);
  assert.throws(() => parseCapSet({ monthlyUsd: -1 }, { ceilingUsd: 100 }), CapError);
  assert.throws(() => parseCapSet({ monthlyUsd: Number.NaN }, { ceilingUsd: 100 }), CapError);
  assert.throws(() => parseCapSet({ resources: { teleport_minutes: 5 } }, { ceilingUsd: 100 }), /Unknown resource/);
  assert.throws(() => parseCapSet({ resources: { sms_count: "lots" } }, { ceilingUsd: 100 }), CapError);
  assert.throws(() => parseCapSet("nope", { ceilingUsd: 100 }), CapError);
});

test("spend under 80% is ok, from 80% warns, past 100% is blocked", () => {
  const business = { caps: { monthlyUsd: 100, resources: {} }, usage: usage(0) };
  const decide = (spent: number, ask: number) =>
    evaluateSpend({ request: { usd: ask }, ceilingUsd: 500, business: { ...business, usage: usage(spent) } });

  assert.deepEqual(decide(10, 5), { allowed: true, level: "ok", warnings: [] });
  const warn = decide(75, 5);
  assert.equal(warn.allowed, true);
  assert.equal(warn.level, "warn");
  assert.match(warn.allowed ? warn.warnings[0] : "", /80%/);
  const exactly = decide(95, 5);
  assert.equal(exactly.allowed, true, "landing exactly on the cap is allowed");
  const over = decide(95, 5.01);
  assert.equal(over.allowed, false);
  assert.match(over.allowed ? "" : over.blockedBy, /business monthly cap of \$100\.00/);
});

test("the ceiling blocks a business that set no cap or a cap above it", () => {
  const decision = evaluateSpend({
    request: { usd: 10 },
    ceilingUsd: 50,
    business: { caps: { monthlyUsd: 900, resources: {} }, usage: usage(45) },
  });
  assert.equal(decision.allowed, false);
  assert.match(decision.allowed ? "" : decision.blockedBy, /\$50\.00/);
});

test("an assistant is blocked at its own cap while the business still has room", () => {
  const decision = evaluateSpend({
    request: { usd: 5 },
    ceilingUsd: 500,
    business: { caps: { monthlyUsd: 200, resources: {} }, usage: usage(40) },
    assistant: { caps: { monthlyUsd: 20, resources: {} }, usage: usage(18) },
  });
  assert.equal(decision.allowed, false);
  assert.match(decision.allowed ? "" : decision.blockedBy, /assistant monthly cap of \$20\.00/);
});

test("per-resource limits block and warn independently of the money cap", () => {
  const caps: CapSet = { monthlyUsd: 1_000, resources: { phone_minutes: 100, outbound_calls: 10 } };
  const decide = (resources: Record<string, number>, ask: Record<string, number>) =>
    evaluateSpend({
      request: { usd: 1, resources: ask },
      ceilingUsd: 1_000,
      business: { caps, usage: usage(0, resources) },
    });

  assert.equal(decide({ phone_minutes: 10 }, { phone_minutes: 5 }).allowed && decide({ phone_minutes: 10 }, { phone_minutes: 5 }).level, "ok");
  const warn = decide({ phone_minutes: 78 }, { phone_minutes: 5 });
  assert.equal(warn.level, "warn");
  const blocked = decide({ outbound_calls: 10 }, { outbound_calls: 1 });
  assert.equal(blocked.allowed, false);
  assert.match(blocked.allowed ? "" : blocked.blockedBy, /daily outbound_calls limit of 10/);
  // A resource with no limit set is only held by the money cap.
  assert.equal(decide({ sms_count: 99999 }, { sms_count: 5 }).allowed, true);
});

test("a zero cap blocks all paid actions", () => {
  const decision = evaluateSpend({
    request: { usd: 0.01 },
    ceilingUsd: 100,
    business: { caps: { monthlyUsd: 0, resources: {} }, usage: usage(0) },
  });
  assert.equal(decision.allowed, false);
});

test("usage buckets by UTC month and day", () => {
  const date = new Date("2026-10-03T23:59:59Z");
  assert.equal(monthKey(date), "2026-10");
  assert.equal(dayKey(date), "2026-10-03");
  assert.equal(monthKey(new Date("2027-01-01T00:00:00Z")), "2027-01");
});
