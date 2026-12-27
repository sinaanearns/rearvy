import assert from "node:assert/strict";
import test from "node:test";
import type { OrchestratorPlan, OrchestratorStep } from "../planner/types";
import {
  limitExecutionPlan,
  normalizeExecutionApprovalMode,
  normalizeExecutionMaxSteps,
  requiresApprovalForPlanStep,
  requiresApprovalForSingleTool,
  validateExecutionPlan,
} from "./policy";

function makeStep(
  id: string,
  overrides: Partial<OrchestratorStep> = {}
): OrchestratorStep {
  return {
    id,
    name: id,
    description: id,
    type: "web_research",
    input: { query: id },
    dependencies: [],
    status: "pending",
    requiresApproval: false,
    ...overrides,
  };
}

function makePlan(steps: OrchestratorStep[]): OrchestratorPlan {
  return {
    goal: "test goal",
    assumptions: ["The test data is available."],
    confidence_score: 0.9,
    steps,
    requires_approval: false,
    estimated_duration_ms: 1_000,
    summary: "Test plan",
  };
}

test("normalizes approval mode and step budget at the execution boundary", () => {
  assert.equal(normalizeExecutionApprovalMode("safe_only"), "safe_only");
  assert.equal(normalizeExecutionApprovalMode("unknown"), "auto");
  assert.equal(normalizeExecutionMaxSteps(0), 1);
  assert.equal(normalizeExecutionMaxSteps(4.8), 4);
  assert.equal(normalizeExecutionMaxSteps(999), 12);
  assert.equal(normalizeExecutionMaxSteps(undefined), 10);
});

test("blocks high-impact direct tools before their execute function can run", () => {
  assert.equal(
    requiresApprovalForSingleTool({
      toolName: "runTerminalCommand",
      sensitivity: "moderate",
      approvalMode: "auto",
    }).required,
    true
  );
  assert.equal(
    requiresApprovalForSingleTool({
      toolName: "searchWeb",
      sensitivity: "safe",
      approvalMode: "auto",
    }).required,
    false
  );
  assert.equal(
    requiresApprovalForSingleTool({
      toolName: "searchWeb",
      sensitivity: "safe",
      approvalMode: "require_all",
    }).required,
    true
  );
});

test("safe_only gates writes and permits explicitly safe plan steps", () => {
  assert.equal(
    requiresApprovalForPlanStep(
      makeStep("write", { type: "memory_save" }),
      "safe_only"
    ).required,
    true
  );
  assert.equal(
    requiresApprovalForPlanStep(makeStep("research"), "safe_only").required,
    false
  );
  assert.equal(
    requiresApprovalForPlanStep(
      makeStep("browser", { type: "browser_task" }),
      "auto"
    ).required,
    true
  );
});

test("rejects missing and circular dependencies before execution", () => {
  const missing = validateExecutionPlan(
    makePlan([makeStep("step_1", { dependencies: ["missing"] })])
  );
  assert.match(missing.join(" "), /depends on missing step/);

  const cyclic = validateExecutionPlan(
    makePlan([
      makeStep("step_1", { dependencies: ["step_2"] }),
      makeStep("step_2", { dependencies: ["step_1"] }),
    ])
  );
  assert.match(cyclic.join(" "), /contain a cycle/);
});

test("caps a plan without leaving a dependency that points to an omitted step", () => {
  const result = limitExecutionPlan(
    makePlan([
      makeStep("research"),
      makeStep("analysis", { dependencies: ["research"] }),
      makeStep("publish", { dependencies: ["analysis"] }),
    ]),
    2
  );

  assert.equal(result.truncated, true);
  assert.deepEqual(
    result.plan.steps.map((step) => step.id),
    ["research", "analysis"]
  );
  assert.deepEqual(result.removedStepIds, ["publish"]);
  assert.deepEqual(validateExecutionPlan(result.plan), []);
  assert.match(result.plan.summary, /capped at 2 steps/);
});

