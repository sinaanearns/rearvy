import assert from "node:assert/strict";
import test from "node:test";

import {
  buildMissionLoopSignal,
  DEFAULT_MISSION_LOOP_LIMITS,
  digestMissionError,
  evaluateMissionLoopGuard,
  type MissionLoopSignal,
} from "./mission-loop-guard";

function signal(
  cycleId: string,
  actionDigests: string[],
  overrides: Partial<Omit<MissionLoopSignal, "cycleId" | "actionDigests">> = {}
) {
  return {
    ...buildMissionLoopSignal({
      cycleId,
      actionDigests,
      failed: false,
      progressed: true,
    }),
    ...overrides,
  };
}

test("an empty or progressing history continues", () => {
  assert.equal(evaluateMissionLoopGuard([]).tripped, false);
  assert.equal(
    evaluateMissionLoopGuard([
      signal("cycle_1", ["a"]),
      signal("cycle_2", ["b"]),
      signal("cycle_3", ["c"]),
    ]).tripped,
    false
  );
});

test("an identical plan repeated past the limit forces a replan", () => {
  const history = [
    signal("cycle_1", ["a", "b"]),
    signal("cycle_2", ["a", "b"]),
    signal("cycle_3", ["a", "b"]),
  ];
  const verdict = evaluateMissionLoopGuard(history);
  assert.equal(verdict.tripped, true);
  assert.equal(verdict.kind, "repeated_plan");
  assert.equal(verdict.recommendation, "replan");
});

test("a plan repeated within the limit is still allowed", () => {
  const verdict = evaluateMissionLoopGuard([
    signal("cycle_1", ["a"]),
    signal("cycle_2", ["a"]),
  ]);
  assert.equal(verdict.tripped, false);
});

test("an alternating two-plan loop is detected", () => {
  const verdict = evaluateMissionLoopGuard([
    signal("cycle_1", ["a"]),
    signal("cycle_2", ["b"]),
    signal("cycle_3", ["a"]),
    signal("cycle_4", ["b"]),
  ]);
  assert.equal(verdict.tripped, true);
  assert.equal(verdict.kind, "alternating_plan");
  assert.equal(verdict.recommendation, "replan");
});

test("the same error repeated past the limit pauses the mission", () => {
  const failed = (cycleId: string, message: string) =>
    buildMissionLoopSignal({
      cycleId,
      actionDigests: [cycleId],
      failed: true,
      errorMessage: message,
      progressed: false,
    });
  const verdict = evaluateMissionLoopGuard([
    failed("cycle_1", "Connector timed out after 30000ms (trace 4f2a9c1b)"),
    failed("cycle_2", "Connector timed out after 45000ms (trace 8b3d2e7f)"),
    failed("cycle_3", "Connector timed out after 60000ms (trace 1c9e4a5d)"),
  ]);
  assert.equal(verdict.tripped, true);
  assert.equal(verdict.kind, "repeated_error");
  assert.equal(verdict.recommendation, "pause");
});

test("error digests ignore ids, numbers, and spacing but keep the fault", () => {
  assert.equal(
    digestMissionError("Timed out after 30000ms (trace 4f2a9c1b)"),
    digestMissionError("Timed out after   45000ms (trace 8b3d2e7f)")
  );
  assert.notEqual(
    digestMissionError("Timed out after 30000ms"),
    digestMissionError("Permission denied for folder")
  );
});

test("different errors in a row do not trip the repeated-error guard", () => {
  const verdict = evaluateMissionLoopGuard([
    buildMissionLoopSignal({
      cycleId: "cycle_1",
      actionDigests: ["a"],
      failed: true,
      errorMessage: "Connector timed out",
      progressed: false,
    }),
    buildMissionLoopSignal({
      cycleId: "cycle_2",
      actionDigests: ["b"],
      failed: true,
      errorMessage: "Permission denied",
      progressed: false,
    }),
    buildMissionLoopSignal({
      cycleId: "cycle_3",
      actionDigests: ["c"],
      failed: true,
      errorMessage: "Source unavailable",
      progressed: false,
    }),
  ]);
  assert.notEqual(verdict.kind, "repeated_error");
});

test("a cycle that plans one action repeatedly is caught before it runs again", () => {
  const verdict = evaluateMissionLoopGuard([signal("cycle_1", ["a", "a", "a"])]);
  assert.equal(verdict.tripped, true);
  assert.equal(verdict.kind, "repeated_action");
});

test("consecutive cycles without progress pause the mission", () => {
  const stalled = (cycleId: string, digest: string) =>
    buildMissionLoopSignal({
      cycleId,
      actionDigests: [digest],
      failed: false,
      progressed: false,
    });
  const verdict = evaluateMissionLoopGuard([
    stalled("cycle_1", "a"),
    stalled("cycle_2", "b"),
    stalled("cycle_3", "c"),
  ]);
  assert.equal(verdict.tripped, true);
  assert.equal(verdict.kind, "no_progress");
  assert.equal(verdict.recommendation, "pause");
});

test("progress resets the no-progress counter", () => {
  const verdict = evaluateMissionLoopGuard([
    buildMissionLoopSignal({
      cycleId: "cycle_1",
      actionDigests: ["a"],
      failed: false,
      progressed: false,
    }),
    buildMissionLoopSignal({
      cycleId: "cycle_2",
      actionDigests: ["b"],
      failed: false,
      progressed: true,
    }),
    buildMissionLoopSignal({
      cycleId: "cycle_3",
      actionDigests: ["c"],
      failed: false,
      progressed: false,
    }),
  ]);
  assert.equal(verdict.tripped, false);
});

test("limits are configurable and enforced as given", () => {
  const history = [signal("cycle_1", ["a"]), signal("cycle_2", ["a"])];
  assert.equal(evaluateMissionLoopGuard(history).tripped, false);
  assert.equal(
    evaluateMissionLoopGuard(history, {
      ...DEFAULT_MISSION_LOOP_LIMITS,
      maxRepeatedPlans: 1,
    }).tripped,
    true
  );
});

test("a signal only records an error digest when the cycle actually failed", () => {
  const clean = buildMissionLoopSignal({
    cycleId: "cycle_1",
    actionDigests: ["a"],
    failed: false,
    errorMessage: "ignored because the cycle succeeded",
    progressed: true,
  });
  assert.equal(clean.errorDigest, null);
});
