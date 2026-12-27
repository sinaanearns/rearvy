import assert from "node:assert/strict";
import test from "node:test";

import { InMemoryFirestore } from "../agent/in-memory-firestore";
import {
  authorizeWorkMissionAutopilot,
  normalizeWorkMissionCreateInput,
} from "../missions";
import {
  CHAIN_DEPTH_HEADER,
  CHAIN_MAX_DEPTH,
  CHAIN_MAX_WAIT_MS,
  CHAIN_MIN_GAP_MS,
  chainDelayMs,
  earliestContinuousWake,
  fireSchedulerLink,
  isContinuousChainEnabled,
  nextIdleDepth,
  parseChainDepth,
} from "./continuous-chain";

const NOW = new Date("2026-10-02T09:00:00.000Z");

function iso(offsetMs: number) {
  return new Date(NOW.getTime() + offsetMs).toISOString();
}

test("the chain is on unless an operator turns it off", () => {
  assert.equal(isContinuousChainEnabled({}), true);
  assert.equal(isContinuousChainEnabled({ WORK_CONTINUOUS_CHAIN: "on" }), true);
  for (const value of ["off", "OFF", "0", "false", "disabled"]) {
    assert.equal(isContinuousChainEnabled({ WORK_CONTINUOUS_CHAIN: value }), false);
  }
});

test("a link waits for the wake, never spins, and never reaches too far", () => {
  assert.equal(chainDelayMs(null, NOW, 0), null, "nothing to wait for");
  assert.equal(
    chainDelayMs(iso(-60_000), NOW, 0),
    CHAIN_MIN_GAP_MS,
    "an overdue wake still waits the minimum gap"
  );
  assert.equal(chainDelayMs(iso(20_000), NOW, 0), 20_000);
  assert.equal(
    chainDelayMs(iso(CHAIN_MAX_WAIT_MS + 1), NOW, 0),
    null,
    "a distant wake is left to the cron, a tab or the desktop app"
  );
  assert.equal(chainDelayMs(iso(10_000), NOW, CHAIN_MAX_DEPTH), null, "an idle chain ends");
  assert.equal(chainDelayMs("not a date", NOW, 0), null);
});

test("only idle links count toward ending a chain", () => {
  assert.equal(nextIdleDepth(7, true), 0, "a link that worked resets the count");
  assert.equal(nextIdleDepth(7, false), 8);
  assert.equal(parseChainDepth("5"), 5);
  for (const bad of [null, undefined, "", "-1", "1.5", "abc", String(CHAIN_MAX_DEPTH + 1)]) {
    assert.equal(parseChainDepth(bad), 0, `${String(bad)} reads as a fresh chain`);
  }
});

function sleepingMission(
  id: string,
  options: {
    mode: "continuous" | "interval";
    nextWakeAt: string;
    status?: "sleeping" | "paused";
    deadlineAt?: string | null;
  }
) {
  const created = normalizeWorkMissionCreateInput(
    {
      title: `Mission ${id}`,
      objective: "Keep researching and drafting follow-ups for my open leads until told to stop.",
      objectiveMode: "adaptive",
      autonomy: "autopilot",
      successMetrics: [],
      schedule:
        options.mode === "continuous"
          ? { mode: "continuous", timezone: "UTC" }
          : { mode: "interval", intervalMinutes: 15, timezone: "UTC" },
      stopConditions: { deadlineAt: options.deadlineAt ?? null },
    },
    { userId: "alice", now: iso(-3_600_000) }
  );
  const authorized = authorizeWorkMissionAutopilot(
    { id, ...created },
    {
      expectedVersion: 1,
      acknowledgedModelCostLimitCents: created.budget.model_cost_limit_cents,
      acknowledgedExternalSpendLimitCents: created.budget.external_spend_limit_cents,
      now: iso(-3_600_000),
    }
  );
  const { id: _id, ...document } = authorized;
  return {
    ...document,
    status: options.status ?? "sleeping",
    next_wake_at: options.nextWakeAt,
  };
}

test("the earliest wake considers only continuous missions that time alone is holding back", async () => {
  const fake = new InMemoryFirestore();
  await fake.collection("work_missions").doc("later").set(
    sleepingMission("later", { mode: "continuous", nextWakeAt: iso(30_000) })
  );
  await fake.collection("work_missions").doc("sooner").set(
    sleepingMission("sooner", { mode: "continuous", nextWakeAt: iso(10_000) })
  );
  await fake.collection("work_missions").doc("interval").set(
    sleepingMission("interval", { mode: "interval", nextWakeAt: iso(1_000) })
  );
  await fake.collection("work_missions").doc("stopped").set(
    sleepingMission("stopped", { mode: "continuous", nextWakeAt: iso(2_000), status: "paused" })
  );
  await fake.collection("work_missions").doc("past_deadline").set(
    sleepingMission("past_deadline", {
      mode: "continuous",
      nextWakeAt: iso(3_000),
      deadlineAt: iso(-1_000),
    })
  );
  await fake.collection("work_missions").doc("far").set(
    sleepingMission("far", { mode: "continuous", nextWakeAt: iso(CHAIN_MAX_WAIT_MS * 4) })
  );

  assert.equal(
    await earliestContinuousWake(fake.asFirestore(), { now: NOW }),
    iso(10_000),
    "interval, paused, past-deadline and out-of-reach missions never keep the chain alive"
  );
});

test("there is no wake to chain to when nothing continuous is waiting", async () => {
  const fake = new InMemoryFirestore();
  assert.equal(await earliestContinuousWake(fake.asFirestore(), { now: NOW }), null);
});

test("a link authenticates with the scheduler secret and carries the idle count", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  await fireSchedulerLink({
    origin: "https://rearvy.example",
    secret: "s3cret",
    idleDepth: 3,
    fetchImpl: (async (url: URL | string, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response("{}");
    }) as typeof fetch,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://rearvy.example/api/internal/work/scheduler/run?run=1");
  assert.equal(calls[0].init.method, "POST");
  const headers = calls[0].init.headers as Record<string, string>;
  assert.equal(headers["x-work-scheduler-secret"], "s3cret");
  assert.equal(headers[CHAIN_DEPTH_HEADER], "3");
});

test("a failed link is swallowed so the cron can repair the gap", async () => {
  await assert.doesNotReject(
    fireSchedulerLink({
      origin: "https://rearvy.example",
      secret: "s3cret",
      idleDepth: 0,
      fetchImpl: (async () => {
        throw new Error("network down");
      }) as typeof fetch,
    })
  );
});
