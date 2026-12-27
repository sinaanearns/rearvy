import assert from "node:assert/strict";
import test from "node:test";

import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  AGENT_BETA_ALLOWANCE,
  AGENT_PAID_CONCURRENT_TASKS,
  maxSafeInviteCount,
  worstCaseUserCostCents,
  getAgentPlatformConfig,
  utcMonthKey,
  nextUtcMonthStart,
} from "./agent-config";
import {
  assertAgentMayStartWork,
  resolveAgentEntitlement,
} from "./agent-entitlement";
import { AgentLimitError } from "./agent-errors";
import { InMemoryFirestore } from "./in-memory-firestore";

test("Rearvy is enterprise only: every account is a paying account with no invite needed", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  // A brand-new account and one with a legacy "free" profile are both paid.
  await db.collection(COLLECTIONS.PROFILES).doc("legacy").set({ plan: "free" });

  for (const userId of ["brand-new", "legacy"]) {
    const entitlement = await resolveAgentEntitlement(db, userId);
    assert.equal(entitlement.tier, "paid", userId);
    assert.equal(entitlement.sponsored, false, userId);
    assert.equal(entitlement.concurrentTasks, AGENT_PAID_CONCURRENT_TASKS, userId);
    assert.deepEqual(entitlement.allowance, AGENT_BETA_ALLOWANCE, userId);
    assert.equal(entitlement.computer, "single", userId);
    assert.doesNotThrow(() => assertAgentMayStartWork(entitlement));
  }
});

test("an unreadable entitlement fails closed instead of falling back to a permissive tier", async () => {
  const broken = {
    collection() {
      return {
        doc() {
          return {
            get() {
              return Promise.reject(new Error("firestore unavailable"));
            },
          };
        },
      };
    },
  } as unknown as Firestore;

  const entitlement = await resolveAgentEntitlement(broken, "alice");

  assert.equal(entitlement.tier, "none");
  assert.equal(entitlement.code, "entitlement_unavailable");
  assert.equal(new AgentLimitError("entitlement_unavailable", "x").httpStatus, 503);
});

test("limit errors map to stable HTTP semantics", () => {
  assert.equal(new AgentLimitError("not_invited", "x").httpStatus, 403);
  assert.equal(new AgentLimitError("monthly_limit", "x").httpStatus, 429);
  assert.equal(new AgentLimitError("platform_ceiling", "x").httpStatus, 429);
  assert.equal(new AgentLimitError("schedule_limit", "x").httpStatus, 429);
  assert.deepEqual(
    new AgentLimitError("monthly_limit", "msg", { limit: 30, used: 30, resetsAt: "2026-10-01T00:00:00.000Z" }).toJSON(),
    {
      error: "msg",
      code: "monthly_limit",
      kind: null,
      resetsAt: "2026-10-01T00:00:00.000Z",
      limit: 30,
      used: 30,
    }
  );
});

test("the published allowance is exactly the launch contract", () => {
  assert.deepEqual(AGENT_BETA_ALLOWANCE, {
    backgroundRuns: 30,
    browserSeconds: 900,
    codingSeconds: 600,
    activeSchedules: 5,
  });
});

test("the invite count is derived from worst-case cost against the $100 ceiling", () => {
  const config = getAgentPlatformConfig({});

  // 30 runs x 20c + 15 browser minutes x 2c + 10 coding minutes x 3c.
  assert.equal(worstCaseUserCostCents(AGENT_BETA_ALLOWANCE, config.unitCosts), 660);
  assert.equal(maxSafeInviteCount(config), 15);
  const measured = getAgentPlatformConfig({ AGENT_RUN_COST_CENTS: "5" });
  assert.ok(maxSafeInviteCount(measured) > maxSafeInviteCount(config));
});

test("usage months are UTC calendar months", () => {
  assert.equal(utcMonthKey("2026-09-30T23:59:59.999Z"), "2026-09");
  assert.equal(utcMonthKey("2026-10-01T00:00:00.000Z"), "2026-10");
  assert.equal(nextUtcMonthStart("2026-12-31T23:00:00.000Z"), "2027-01-01T00:00:00.000Z");
  // 2026-09-30 at 20:00 in UTC-5 is already October in UTC.
  assert.equal(utcMonthKey(new Date("2026-09-30T20:00:00-05:00")), "2026-10");
});
