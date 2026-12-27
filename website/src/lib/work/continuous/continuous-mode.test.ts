import assert from "node:assert/strict";
import test from "node:test";

import { tool } from "ai";
import { z } from "zod";

import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { seedPaidAccounts } from "../agent/agent-test-support";
import { accountMissionBudget } from "../mission-evaluator";
import { normalizeMissionPlanProposal } from "../mission-plan";
import { runMissionCycle } from "../mission-runtime";
import { claimMissionCycle, getMissionClaimBlockReason } from "../mission-scheduler";
import type { MissionToolEnvironment } from "../mission-tool-catalog";
import {
  authorizeWorkMissionAutopilot,
  normalizeWorkMissionCreateInput,
  normalizeWorkMissionDocument,
} from "../missions";
import type { WorkMission } from "@/lib/firebase/schema";
import {
  CONTINUOUS_BASE_DELAY_MS,
  CONTINUOUS_MAX_BACKOFF_MS,
  continuousCycleStatus,
  continuousDelayMs,
  isContinuousMission,
  missionBudgetReached,
  remainingTotalActions,
  wakesOnItsOwn,
} from "./continuous-mode";

const OWNER = "alice";
const T0 = "2026-10-02T09:00:00.000Z";

test("only manual missions wait for a person to wake them", () => {
  assert.equal(wakesOnItsOwn("manual"), false);
  assert.equal(wakesOnItsOwn("interval"), true);
  assert.equal(wakesOnItsOwn("continuous"), true);
});

test("the delay between cycles backs off on trouble and resets on progress", () => {
  assert.equal(
    continuousDelayMs({ consecutiveFailures: 0, noProgressCycles: 0 }),
    CONTINUOUS_BASE_DELAY_MS
  );
  const delays = [1, 2, 3, 4, 5, 6].map((strikes) =>
    continuousDelayMs({ consecutiveFailures: strikes, noProgressCycles: 0 })
  );
  for (let index = 1; index < delays.length; index += 1) {
    assert.ok(delays[index] >= delays[index - 1], "backoff never shortens mid-streak");
  }
  assert.equal(
    continuousDelayMs({ consecutiveFailures: 0, noProgressCycles: 50 }),
    CONTINUOUS_MAX_BACKOFF_MS,
    "a long stall waits at most the cap, and never stops"
  );
  assert.equal(
    continuousDelayMs({ consecutiveFailures: 3, noProgressCycles: 1 }),
    continuousDelayMs({ consecutiveFailures: 1, noProgressCycles: 3 }),
    "the worse of the two streaks sets the wait"
  );
  assert.equal(
    continuousDelayMs({ consecutiveFailures: -4, noProgressCycles: Number.NaN }),
    CONTINUOUS_BASE_DELAY_MS,
    "nonsense counters read as a clean slate rather than a stop"
  );
});

test("a continuous cycle ends only for a reason the owner can see", () => {
  const calm = {
    verifiedComplete: false,
    operatorHalt: null,
    budgetReached: false,
    deadlinePassed: false,
  };
  assert.equal(continuousCycleStatus(calm), "sleeping");
  assert.equal(continuousCycleStatus({ ...calm, operatorHalt: "halted" }), "paused");
  assert.equal(continuousCycleStatus({ ...calm, budgetReached: true }), "paused");
  assert.equal(continuousCycleStatus({ ...calm, deadlinePassed: true }), "paused");
  assert.equal(continuousCycleStatus({ ...calm, verifiedComplete: true }), "completed");
  assert.equal(
    continuousCycleStatus({ ...calm, verifiedComplete: true, operatorHalt: "halted" }),
    "paused",
    "a stop outranks a success, as it does for every other mission"
  );
});

function continuousMission(overrides: Record<string, unknown> = {}): WorkMission {
  const created = normalizeWorkMissionCreateInput(
    {
      title: "Keep my pipeline moving",
      objective:
        "Keep researching and drafting follow-ups for my open leads until I tell you to stop.",
      objectiveMode: "adaptive",
      autonomy: "autopilot",
      successMetrics: [],
      capabilityScope: {
        toolAccess: "selected",
        abilityIds: ["documents"],
        toolNames: ["generateDocument"],
      },
      budget: {
        modelCostLimitCents: 0,
        maxCycles: 1,
        maxTotalActions: 1,
        maxActionsPerCycle: 2,
        maxRuntimeMinutes: 1,
      },
      schedule: { mode: "continuous", timezone: "UTC" },
      stopConditions: { maxConsecutiveFailures: 1, maxNoProgressCycles: 1 },
      ...overrides,
    },
    { userId: OWNER, now: T0 }
  );
  return { id: "mission_continuous", ...created };
}

test("a continuous mission ignores the bounded-work ceilings", () => {
  const mission = continuousMission();
  assert.equal(isContinuousMission(mission), true);
  assert.equal(mission.schedule.interval_minutes, null);

  const spent = {
    ...mission,
    usage: {
      model_cost_cents: 90_000,
      cycles: 5_000,
      actions: 5_000,
      runtime_minutes: 900_000,
      external_spend_cents: 0,
    },
  };
  assert.equal(missionBudgetReached(spent), false, "no cycle, action or runtime ceiling");
  assert.equal(remainingTotalActions(spent), Number.POSITIVE_INFINITY);
  assert.equal(accountMissionBudget(spent).blocked, false);

  const interval = { ...spent, schedule: { ...spent.schedule, mode: "interval" as const, interval_minutes: 60 } };
  assert.equal(missionBudgetReached(interval), true, "an interval mission still stops at its ceilings");
  assert.equal(remainingTotalActions(interval), 0);
  assert.equal(accountMissionBudget(interval).blocked, true);
});

test("an owner-set model ceiling still ends a continuous mission", () => {
  const mission = continuousMission({
    budget: { modelCostLimitCents: 500, maxActionsPerCycle: 2 },
  });
  const under = { ...mission, usage: { ...mission.usage, model_cost_cents: 499 } };
  const over = { ...mission, usage: { ...mission.usage, model_cost_cents: 500 } };
  assert.equal(missionBudgetReached(under), false);
  assert.equal(missionBudgetReached(over), true);
  assert.equal(accountMissionBudget(over).blockedDimension, "model_cost_cents");
});

test("a continuous mission is claimable past the ceilings an interval mission would hit", () => {
  const mission = authorizeWorkMissionAutopilot(continuousMission(), {
    expectedVersion: 1,
    acknowledgedModelCostLimitCents: 0,
    acknowledgedExternalSpendLimitCents: 0,
    now: T0,
  });
  assert.equal(mission.status, "active");
  assert.equal(mission.next_wake_at, T0, "authorizing makes it due immediately");
  const exhausted: WorkMission = {
    ...mission,
    usage: { ...mission.usage, cycles: 9_999, actions: 9_999, runtime_minutes: 999_999 },
  };
  assert.equal(getMissionClaimBlockReason(exhausted, T0), null);
  assert.match(
    getMissionClaimBlockReason(
      { ...exhausted, schedule: { ...exhausted.schedule, mode: "interval", interval_minutes: 60 } },
      T0
    ) ?? "",
    /budget is exhausted/
  );
});

// --- End to end: the real scheduler, runtime and evaluator ---------------------

function environment(execute: (input: Record<string, unknown>) => unknown): MissionToolEnvironment {
  return {
    access: {
      builtInAbilityIds: ["documents"],
      mcpServerIds: [],
      includeWebTools: false,
      includeBrowserTools: false,
      includeTerminalTools: false,
      includeFLERBAITools: false,
      allowedToolNames: ["generateDocument"],
      allowedMcpServerIds: [],
      browserAccess: "allowlist",
      browserDomains: [],
      localFolderIds: [],
    },
    catalog: [],
    nativeTools: {
      generateDocument: tool({
        inputSchema: z.record(z.string(), z.unknown()),
        execute: async (parameters) => execute(parameters),
      }),
    },
  };
}

/** Plans one draft action per cycle, varying its parameters so no loop is detected. */
function planner(counter: { value: number }): import("../mission-plan-store").MissionPlanGenerator {
  return async (mission, _context, options) => {
    counter.value += 1;
    return normalizeMissionPlanProposal(
      mission,
      {
        missionId: mission.id,
        contractVersion: mission.version,
        confirmedSkills: [],
        items: [],
        missingSourceIds: [],
      },
      {
        summary: `Attempt ${counter.value} at the next useful step.`,
        assumptions: ["The leads are the ones named in the objective."],
        confidenceScore: 0.8,
        actions: [
          {
            id: `draft_${counter.value}`,
            title: `Draft follow-up ${counter.value}`,
            rationale: "Move one lead forward.",
            capabilityId: "documents",
            toolName: "generateDocument",
            risk: "draft",
            parameters: { title: `Follow-up ${counter.value}` },
            expectedOutcome: "A draft saved for review.",
            verification: "action_receipt",
            evidenceIds: ["mission_contract"],
            estimatedModelCostCents: 1,
            externalSpendCents: 0,
          },
        ],
        nextWakeMinutes: 60,
      },
      { planId: options.planId, now: options.now }
    );
  };
}

async function activate(fake: InMemoryFirestore, mission: WorkMission) {
  const authorized = authorizeWorkMissionAutopilot(mission, {
    expectedVersion: mission.version,
    acknowledgedModelCostLimitCents: mission.budget.model_cost_limit_cents,
    acknowledgedExternalSpendLimitCents: mission.budget.external_spend_limit_cents,
    now: T0,
  });
  const { id, ...document } = authorized;
  await fake.collection("work_missions").doc(id).set(document);
  return id;
}

async function readMission(fake: InMemoryFirestore, id: string) {
  const document = fake.read("work_missions", id);
  assert.ok(document, "mission exists");
  return normalizeWorkMissionDocument(id, document);
}

async function runOne(
  fake: InMemoryFirestore,
  missionId: string,
  now: string,
  execute: (input: Record<string, unknown>) => unknown,
  counter: { value: number }
) {
  const db = fake.asFirestore();
  const claim = await claimMissionCycle(db, missionId, { trigger: "schedule", now });
  assert.ok(claim, `a cycle can be claimed at ${now}`);
  await runMissionCycle(db, {
    missionId,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now,
    toolEnvironment: environment(execute),
    generatePlan: planner(counter),
  });
  return readMission(fake, missionId);
}

test("a failing worker backs off and keeps going instead of parking itself", async () => {
  const fake = new InMemoryFirestore();
  await seedPaidAccounts(fake.asFirestore(), OWNER);
  const missionId = await activate(fake, continuousMission());
  const counter = { value: 0 };

  let clock = new Date(T0).getTime();
  const waits: number[] = [];
  for (let cycle = 0; cycle < 6; cycle += 1) {
    const mission = await runOne(
      fake,
      missionId,
      new Date(clock).toISOString(),
      () => {
        throw new Error(`upstream is down (attempt ${cycle})`);
      },
      counter
    );
    assert.equal(
      mission.status,
      "sleeping",
      `cycle ${cycle + 1} leaves the worker asleep, not paused (limits were 1 failure, 1 stall, 1 cycle)`
    );
    assert.ok(mission.next_wake_at, "it is due again");
    const wait = new Date(mission.next_wake_at).getTime() - clock;
    waits.push(wait);
    clock = new Date(mission.next_wake_at).getTime();
  }

  assert.equal(counter.value, 6, "it planned a fresh step every cycle");
  assert.ok(waits[waits.length - 1] > waits[0], "waits grow while it keeps failing");
  assert.ok(waits.every((wait) => wait <= CONTINUOUS_MAX_BACKOFF_MS), "and never past the cap");
  const final = await readMission(fake, missionId);
  // The loop guard skips some of these cycles once the same error repeats. A
  // skipped cycle is not a failure, but it is a cycle without progress, and
  // that streak is what keeps stretching the wait.
  assert.equal(final.no_progress_cycles, 6);
  assert.match(final.last_error ?? "", /retry|different approach|change approach/i);
  const cycles = Object.values(fake.all("work_mission_cycles")).filter(
    (cycle) => (cycle as { cycle_type?: string }).cycle_type === "execution"
  ) as Array<{ status: string }>;
  assert.ok(
    cycles.some((cycle) => cycle.status === "skipped"),
    "a repeated error trips the loop guard, which skips a cycle instead of pausing the worker"
  );
});

test("progress resets the wait to the base delay", async () => {
  const fake = new InMemoryFirestore();
  await seedPaidAccounts(fake.asFirestore(), OWNER);
  const missionId = await activate(fake, continuousMission());
  const counter = { value: 0 };

  let clock = new Date(T0).getTime();
  for (let cycle = 0; cycle < 2; cycle += 1) {
    const mission = await runOne(
      fake,
      missionId,
      new Date(clock).toISOString(),
      () => {
        throw new Error("still down");
      },
      counter
    );
    clock = new Date(mission.next_wake_at as string).getTime();
  }
  const recovered = await runOne(
    fake,
    missionId,
    new Date(clock).toISOString(),
    () => ({ ok: true, message: "Draft saved.", url: "https://example.com/draft" }),
    counter
  );
  assert.equal(recovered.status, "sleeping");
  assert.equal(recovered.consecutive_failures, 0);
  assert.equal(
    new Date(recovered.next_wake_at as string).getTime() - clock,
    CONTINUOUS_BASE_DELAY_MS
  );
});

test("the same limits still park an interval mission", async () => {
  const fake = new InMemoryFirestore();
  await seedPaidAccounts(fake.asFirestore(), OWNER);
  const mission = continuousMission({
    schedule: { mode: "interval", intervalMinutes: 15, timezone: "UTC" },
  });
  const missionId = await activate(fake, mission);
  const parked = await runOne(
    fake,
    missionId,
    T0,
    () => {
      throw new Error("upstream is down");
    },
    { value: 0 }
  );
  assert.equal(parked.status, "paused", "an interval mission still stops at its failure limit");
});

test("a user stop is honored and ends a continuous mission's wake-ups", async () => {
  const fake = new InMemoryFirestore();
  await seedPaidAccounts(fake.asFirestore(), OWNER);
  const missionId = await activate(fake, continuousMission());
  await runOne(fake, missionId, T0, () => ({ ok: true }), { value: 0 });

  const document = fake.read("work_missions", missionId);
  assert.ok(document);
  await fake.collection("work_missions").doc(missionId).set({
    ...document,
    status: "paused",
    next_wake_at: null,
  });
  const claim = await claimMissionCycle(fake.asFirestore(), missionId, {
    trigger: "schedule",
    now: "2026-10-02T12:00:00.000Z",
  });
  assert.equal(claim, null, "a paused continuous mission is never claimed again");
});
