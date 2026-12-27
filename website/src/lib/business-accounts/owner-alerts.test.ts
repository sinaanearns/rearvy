import assert from "node:assert/strict";
import test from "node:test";

import { notifyOwnerOfSpend, spendAlertContent, withOwnerAlerts, type OwnerAlertDeps } from "./owner-alerts";
import type { SpendOutcome } from "./usage";

const business = { id: "acme", name: "Acme" };

function setup(options: { owner?: string | null; failAlert?: boolean } = {}) {
  const alerts: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  const deps: OwnerAlertDeps = {
    findOwnerUid: async () => (options.owner === undefined ? "uid-dana" : options.owner),
    createAlert: async (input) => {
      if (options.failAlert) throw new Error("push down");
      if (seen.has(input.idempotencyKey)) return null;
      seen.add(input.idempotencyKey);
      alerts.push(input);
      return input;
    },
    now: () => new Date("2026-10-13T09:00:00Z"),
  };
  return { deps, alerts };
}

test("the owner gets one alert per level per month, however many actions hit the limit", async () => {
  const { deps, alerts } = setup();
  assert.equal(await notifyOwnerOfSpend(deps, { business, level: "warn", detail: "At 85%." }), true);
  assert.equal(await notifyOwnerOfSpend(deps, { business, level: "warn", detail: "At 90%." }), false, "repeat is suppressed");
  assert.equal(await notifyOwnerOfSpend(deps, { business, level: "blocked", detail: "Reached." }), true);
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].idempotencyKey, "acme:2026-10:warn");
  assert.equal(alerts[0].userId, "uid-dana");
  assert.equal(alerts[0].source, "spend-cap");
  assert.equal(alerts[1].severity, "warning");
});

test("a business without an owner yet sends nothing", async () => {
  const { deps, alerts } = setup({ owner: null });
  assert.equal(await notifyOwnerOfSpend(deps, { business, level: "blocked", detail: "x" }), false);
  assert.equal(alerts.length, 0);
});

test("alert wording explains what happened and what to do", () => {
  const blocked = spendAlertContent("blocked", "Acme", "The business monthly cap of $10.00 has been reached.");
  assert.match(blocked.messageText, /Raise the limit on the Team page/);
  const warn = spendAlertContent("warn", "Acme", "The business is at 82% of its $10.00 monthly cap.");
  assert.match(warn.messageText, /82%/);
});

test("a guard wrapped with alerts notifies on warnings and refusals but not on ordinary spend", async () => {
  const { deps, alerts } = setup();
  const outcomes: SpendOutcome[] = [
    { allowed: true, level: "ok", warnings: [] },
    { allowed: true, level: "warn", warnings: ["The business is at 85% of its $10.00 monthly cap."] },
    { allowed: false, level: "blocked", blockedBy: "The business monthly cap of $10.00 has been reached." },
  ];
  const guard = withOwnerAlerts(
    { tryRecord: async () => outcomes.shift() as SpendOutcome },
    deps,
    async () => business
  );
  const input = { businessId: "acme", assistantId: null, request: { usd: 1 }, ceilingUsd: 10, businessCaps: undefined };

  assert.deepEqual(await guard.tryRecord(input), { allowed: true, level: "ok", warnings: [] });
  assert.equal(alerts.length, 0);
  assert.equal((await guard.tryRecord(input)).allowed, true);
  assert.equal(alerts.length, 1);
  assert.equal((await guard.tryRecord(input)).allowed, false);
  assert.equal(alerts.length, 2);
});

test("a failure to alert never changes the spending decision", async () => {
  const { deps } = setup({ failAlert: true });
  const guard = withOwnerAlerts(
    { tryRecord: async () => ({ allowed: false, level: "blocked", blockedBy: "Reached." }) as SpendOutcome },
    deps,
    async () => business
  );
  const outcome = await guard.tryRecord({ businessId: "acme", assistantId: null, request: { usd: 1 }, ceilingUsd: 10, businessCaps: undefined });
  assert.equal(outcome.allowed, false);
});
