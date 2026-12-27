import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyExpiredNativeExecution,
  isNativeLeaseLive,
  isReplaySafeNativeStep,
} from "./native-execution-state";

test("only read and reasoning steps are automatically replayable", () => {
  assert.equal(isReplaySafeNativeStep({ type: "web_research", requiresApproval: false }), true);
  assert.equal(isReplaySafeNativeStep({ type: "llm_reasoning", requiresApproval: false }), true);
  assert.equal(isReplaySafeNativeStep({ type: "browser_task", requiresApproval: false }), false);
  assert.equal(isReplaySafeNativeStep({ type: "web_research", requiresApproval: true }), false);
});

test("expired execution recovery separates safe and uncertain running steps", () => {
  const recovery = classifyExpiredNativeExecution({
    step_states: {
      search: {
        id: "search",
        name: "Search",
        description: "Search public sources",
        type: "web_research",
        input: {},
        dependencies: [],
        status: "running",
        requiresApproval: false,
      },
      publish: {
        id: "publish",
        name: "Publish",
        description: "Publish the result",
        type: "browser_task",
        input: {},
        dependencies: ["search"],
        status: "running",
        requiresApproval: true,
      },
      done: {
        id: "done",
        name: "Done",
        description: "Already finished",
        type: "llm_reasoning",
        input: {},
        dependencies: [],
        status: "done",
        requiresApproval: false,
      },
    },
  });

  assert.deepEqual(recovery.safeRunningStepIds, ["search"]);
  assert.deepEqual(recovery.uncertainRunningStepIds, ["publish"]);
});

test("native lease liveness is fail closed for malformed or expired timestamps", () => {
  const now = new Date("2026-09-09T12:00:00.000Z");
  assert.equal(
    isNativeLeaseLive(
      {
        owner: "worker-1",
        acquired_at: "2026-09-09T11:59:00.000Z",
        heartbeat_at: "2026-09-09T11:59:30.000Z",
        expires_at: "2026-09-09T12:01:00.000Z",
      },
      now,
    ),
    true,
  );
  assert.equal(
    isNativeLeaseLive(
      {
        owner: "worker-1",
        acquired_at: "2026-09-09T11:50:00.000Z",
        heartbeat_at: "2026-09-09T11:55:00.000Z",
        expires_at: "2026-09-09T11:59:59.000Z",
      },
      now,
    ),
    false,
  );
  assert.equal(isNativeLeaseLive(null, now), false);
});
