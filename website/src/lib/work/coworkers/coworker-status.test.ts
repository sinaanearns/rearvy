import assert from "node:assert/strict";
import test from "node:test";

import type { WorkMission } from "@/lib/firebase/schema";
import { normalizeWorkMissionCreateInput } from "../missions";
import {
  deriveCoworkerStatus,
  isDueForNudge,
  resumableMissions,
  stoppableMissions,
} from "./coworker-status";

const NOW = new Date("2026-10-02T09:00:00.000Z");

function mission(
  id: string,
  coworkerId: string | null,
  status: WorkMission["status"],
  options: { mode?: "continuous" | "interval" | "manual"; nextWakeAt?: string | null; leaseUntil?: string } = {}
): WorkMission {
  const base = normalizeWorkMissionCreateInput(
    {
      title: `Mission ${id}`,
      objective: "Keep researching and drafting follow-ups for my open leads until told to stop.",
      objectiveMode: "adaptive",
      successMetrics: [],
      schedule:
        options.mode === "continuous"
          ? { mode: "continuous", timezone: "UTC" }
          : options.mode === "interval"
            ? { mode: "interval", intervalMinutes: 60, timezone: "UTC" }
            : { mode: "manual", timezone: "UTC" },
    },
    { userId: "alice", now: NOW.toISOString() }
  );
  return {
    id,
    ...base,
    coworker_id: coworkerId,
    status,
    next_wake_at: options.nextWakeAt ?? null,
    lease_owner: options.leaseUntil ? "worker" : null,
    lease_expires_at: options.leaseUntil ?? null,
  };
}

test("a worker with nothing live is idle, and stopped when its tasks were paused", () => {
  assert.equal(deriveCoworkerStatus([], "w1", false).state, "idle");
  assert.equal(
    deriveCoworkerStatus([mission("m", "w1", "completed")], "w1", false).state,
    "idle"
  );
  assert.equal(
    deriveCoworkerStatus([mission("m", "w1", "paused", { mode: "continuous" })], "w1", false).state,
    "stopped"
  );
});

test("a continuous worker reads as working even between two cycles", () => {
  const status = deriveCoworkerStatus(
    [mission("m", "w1", "sleeping", { mode: "continuous", nextWakeAt: "2026-10-02T09:00:15.000Z" })],
    "w1",
    false
  );
  assert.equal(status.state, "working");
  assert.equal(status.nextWakeAt, "2026-10-02T09:00:15.000Z");
  assert.equal(status.liveTasks, 1);
});

test("an interval worker is scheduled while it sleeps and working while it runs", () => {
  assert.equal(
    deriveCoworkerStatus([mission("m", "w1", "sleeping", { mode: "interval" })], "w1", false).state,
    "scheduled"
  );
  assert.equal(
    deriveCoworkerStatus([mission("m", "w1", "running", { mode: "interval" })], "w1", false).state,
    "working"
  );
});

test("a pending approval outranks everything else", () => {
  const status = deriveCoworkerStatus(
    [
      mission("a", "w1", "running", { mode: "continuous" }),
      mission("b", "w1", "awaiting_action_approval", { mode: "continuous" }),
    ],
    "w1",
    false
  );
  assert.equal(status.state, "needs_you");
  assert.equal(status.label, "Needs you");
});

test("tasks belong to their worker, and pre-roster tasks to the default one", () => {
  const missions = [mission("mine", "w1", "running"), mission("old", null, "running"), mission("other", "w2", "running")];
  assert.equal(deriveCoworkerStatus(missions, "w1", false).liveTasks, 1);
  assert.equal(deriveCoworkerStatus(missions, "w3", false).state, "idle");
  assert.equal(deriveCoworkerStatus(missions, "default", true).liveTasks, 1, "unassigned work is the default worker's");
  assert.deepEqual(stoppableMissions(missions, "default", true).map((m) => m.id), ["old"]);
});

test("stopping and resuming target the right tasks", () => {
  const missions = [
    mission("live", "w1", "sleeping", { mode: "continuous" }),
    mission("done", "w1", "completed", { mode: "continuous" }),
    mission("paused", "w1", "paused", { mode: "continuous" }),
    mission("pausedManual", "w1", "paused", { mode: "manual" }),
  ];
  assert.deepEqual(stoppableMissions(missions, "w1", false).map((m) => m.id), ["live"]);
  assert.deepEqual(
    resumableMissions(missions, "w1", false).map((m) => m.id),
    ["paused"],
    "only a continuous task is woken by Resume"
  );
});

test("an open workspace nudges only a continuous task that is due and free", () => {
  const due = mission("m", "w1", "sleeping", { mode: "continuous", nextWakeAt: "2026-10-02T08:59:00.000Z" });
  assert.equal(isDueForNudge(due, NOW), true);
  assert.equal(
    isDueForNudge({ ...due, next_wake_at: "2026-10-02T09:00:30.000Z" }, NOW),
    false,
    "not due yet"
  );
  assert.equal(isDueForNudge({ ...due, status: "paused" }, NOW), false, "a stopped task is left alone");
  assert.equal(isDueForNudge({ ...due, status: "awaiting_action_approval" }, NOW), false);
  assert.equal(
    isDueForNudge(
      mission("m", "w1", "sleeping", {
        mode: "continuous",
        nextWakeAt: "2026-10-02T08:59:00.000Z",
        leaseUntil: "2026-10-02T09:03:00.000Z",
      }),
      NOW
    ),
    false,
    "a live lease means a worker already has it"
  );
  assert.equal(
    isDueForNudge(mission("m", "w1", "sleeping", { mode: "interval", nextWakeAt: "2026-10-02T08:00:00.000Z" }), NOW),
    false,
    "interval tasks keep to their cadence"
  );
});
