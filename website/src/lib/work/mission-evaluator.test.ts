import assert from "node:assert/strict";
import test from "node:test";

import type { WorkMission } from "@/lib/firebase/schema";
import {
  accountMissionBudget,
  evaluateMissionOutcome,
  type MissionOutcomeEvidence,
} from "./mission-evaluator";
import {
  normalizeMissionActionReceipt,
  type WorkMissionActionReceipt,
} from "./mission-runtime-contracts";

const NOW = "2026-08-28T12:00:00.000Z";

const BUDGET: WorkMission["budget"] = {
  model_cost_limit_cents: 500,
  max_cycles: 10,
  max_total_actions: 20,
  max_actions_per_cycle: 4,
  max_runtime_minutes: 60,
  external_spend_limit_cents: 0,
};

const USAGE: WorkMission["usage"] = {
  model_cost_cents: 100,
  cycles: 2,
  actions: 5,
  runtime_minutes: 10,
  external_spend_cents: 0,
};

function receipt(
  id: string,
  overrides: Partial<Record<string, unknown>> = {}
): WorkMissionActionReceipt {
  return normalizeMissionActionReceipt(id, {
    user_id: "user_1",
    tenant_id: "tenant_1",
    mission_id: "mission_1",
    cycle_id: "cycle_1",
    action_id: "action_1",
    contract_version: 1,
    capability_id: "web-research",
    tool_name: "searchWeb",
    mcp_server_id: null,
    operation_name: null,
    risk: "read",
    action_digest: "a".repeat(64),
    idempotency_key: "mission:mission_1:cycle:cycle_1:action:action_1",
    status: "succeeded",
    approval_request_id: null,
    input_summary: "searchWeb: {}",
    output_summary: "ok",
    evidence: [],
    policy_reasons: [],
    error: null,
    started_at: NOW,
    finished_at: NOW,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  });
}

function mission(
  overrides: Partial<Pick<WorkMission, "objective_mode" | "success_metrics">> = {}
) {
  return {
    objective_mode: "measurable" as const,
    success_metrics: [
      {
        id: "reports",
        label: "Verified reports",
        target: 2,
        unit: "report",
        verification: "artifact" as const,
        estimated_value: 0,
        verified_value: 0,
      },
    ],
    ...overrides,
  };
}

test("every budget dimension is accounted independently", () => {
  const verdict = accountMissionBudget({ budget: BUDGET, usage: USAGE });
  const names = verdict.accounts.map((entry) => entry.dimension);
  assert.deepEqual(names, [
    "cycles",
    "actions",
    "model_cost_cents",
    "runtime_minutes",
    "external_spend_cents",
    "connector_calls",
  ]);
  assert.equal(verdict.blocked, false);
  assert.equal(
    verdict.accounts.find((entry) => entry.dimension === "actions")?.remaining,
    15
  );
});

test("a single exhausted dimension blocks the whole cycle", () => {
  const verdict = accountMissionBudget(
    { budget: BUDGET, usage: { ...USAGE, actions: 19 } },
    { actions: 1 }
  );
  assert.equal(verdict.blocked, true);
  assert.equal(verdict.blockedDimension, "actions");
  assert.match(verdict.reason ?? "", /actions budget is exhausted \(20\/20\)/);
});

test("pending usage is charged before execution, not after", () => {
  const clean = accountMissionBudget({ budget: BUDGET, usage: USAGE });
  assert.equal(clean.blocked, false);
  const pending = accountMissionBudget(
    { budget: BUDGET, usage: USAGE },
    { modelCostCents: 400 }
  );
  assert.equal(pending.blocked, true);
  assert.equal(pending.blockedDimension, "model_cost_cents");
});

test("a zero external-spend budget prohibits spending rather than allowing it", () => {
  const verdict = accountMissionBudget(
    { budget: BUDGET, usage: USAGE },
    { externalSpendCents: 1 }
  );
  assert.equal(verdict.blocked, true);
  assert.equal(verdict.blockedDimension, "external_spend_cents");
  assert.match(verdict.reason ?? "", /no authorized external spend cents budget/);
});

test("an unset model budget is treated as unlimited, not as prohibited", () => {
  const verdict = accountMissionBudget({
    budget: { ...BUDGET, model_cost_limit_cents: 0 },
    usage: USAGE,
  });
  assert.equal(
    verdict.accounts.find((entry) => entry.dimension === "model_cost_cents")
      ?.exhausted,
    false
  );
});

test("a dimension enforced elsewhere can be excluded from the block decision", () => {
  const usage = { ...USAGE, cycles: 10 };
  assert.equal(
    accountMissionBudget({ budget: BUDGET, usage }).blockedDimension,
    "cycles"
  );
  const runtimeGate = accountMissionBudget(
    { budget: BUDGET, usage },
    {},
    { ignoreDimensions: ["cycles"] }
  );
  assert.equal(runtimeGate.blocked, false);
  // The account is still reported so an operator sees the real number.
  assert.equal(
    runtimeGate.accounts.find((entry) => entry.dimension === "cycles")?.exhausted,
    true
  );
});

test("connector calls cannot exceed the action budget", () => {
  const verdict = accountMissionBudget(
    { budget: BUDGET, usage: USAGE },
    { connectorCalls: 1 },
    { connectorCalls: 20 }
  );
  assert.equal(verdict.blocked, true);
  assert.equal(verdict.blockedDimension, "connector_calls");
});

test("activity, estimates, and verified values stay separate", () => {
  const evaluation = evaluateMissionOutcome({
    mission: mission(),
    receipts: [receipt("receipt_1"), receipt("receipt_2")],
  });
  assert.equal(evaluation.activity.actionsSucceeded, 2);
  assert.equal(evaluation.metrics[0].estimated_value, 2);
  assert.equal(evaluation.metrics[0].verified_value, 0);
  assert.equal(evaluation.verifiedComplete, false);
  assert.equal(evaluation.progressed, true);
});

test("matching evidence moves the verified value and can complete a mission", () => {
  const evidence: MissionOutcomeEvidence[] = [
    { receiptId: "receipt_1", metricId: "reports", verification: "artifact", value: 1 },
    { receiptId: "receipt_2", metricId: "reports", verification: "artifact", value: 1 },
  ];
  const evaluation = evaluateMissionOutcome({
    mission: mission(),
    receipts: [receipt("receipt_1"), receipt("receipt_2")],
    evidence,
  });
  assert.equal(evaluation.metrics[0].verified_value, 2);
  assert.equal(evaluation.verifiedComplete, true);
  assert.deepEqual(evaluation.rejectedEvidence, []);
});

test("evidence without a succeeded receipt behind it is rejected", () => {
  const evaluation = evaluateMissionOutcome({
    mission: mission(),
    receipts: [receipt("receipt_1", { status: "failed", error: "tool failed" })],
    evidence: [
      { receiptId: "receipt_1", metricId: "reports", verification: "artifact", value: 5 },
    ],
  });
  assert.equal(evaluation.metrics[0].verified_value, 0);
  assert.equal(evaluation.rejectedEvidence.length, 1);
  assert.match(
    evaluation.rejectedEvidence[0].reason,
    /no succeeded action receipt/
  );
});

test("evidence verified by the wrong method cannot move a verified value", () => {
  const evaluation = evaluateMissionOutcome({
    mission: mission(),
    receipts: [receipt("receipt_1")],
    evidence: [
      {
        receiptId: "receipt_1",
        metricId: "reports",
        verification: "user_confirmation",
        value: 2,
      },
    ],
  });
  assert.equal(evaluation.metrics[0].verified_value, 0);
  assert.match(evaluation.rejectedEvidence[0].reason, /requires 'artifact'/);
});

test("evidence for an unknown metric is rejected", () => {
  const evaluation = evaluateMissionOutcome({
    mission: mission(),
    receipts: [receipt("receipt_1")],
    evidence: [
      { receiptId: "receipt_1", metricId: "revenue", verification: "artifact", value: 900 },
    ],
  });
  assert.equal(evaluation.rejectedEvidence.length, 1);
  assert.match(evaluation.rejectedEvidence[0].reason, /not part of the mission contract/);
});

test("the same receipt cannot be counted twice for one metric", () => {
  const evaluation = evaluateMissionOutcome({
    mission: mission(),
    receipts: [receipt("receipt_1")],
    evidence: [
      { receiptId: "receipt_1", metricId: "reports", verification: "artifact", value: 1 },
      { receiptId: "receipt_1", metricId: "reports", verification: "artifact", value: 1 },
    ],
  });
  assert.equal(evaluation.metrics[0].verified_value, 1);
  assert.match(evaluation.rejectedEvidence[0].reason, /already counted/);
});

test("a verified value never exceeds its target", () => {
  const evaluation = evaluateMissionOutcome({
    mission: mission(),
    receipts: [receipt("receipt_1")],
    evidence: [
      { receiptId: "receipt_1", metricId: "reports", verification: "artifact", value: 99 },
    ],
  });
  assert.equal(evaluation.metrics[0].verified_value, 2);
});

test("an adaptive mission is never marked verified-complete by activity alone", () => {
  const evaluation = evaluateMissionOutcome({
    mission: mission({ objective_mode: "adaptive", success_metrics: [] }),
    receipts: [receipt("receipt_1")],
  });
  assert.equal(evaluation.verifiedComplete, false);
  assert.equal(evaluation.progressed, true);
});

test("a denied cycle records activity without progress", () => {
  const evaluation = evaluateMissionOutcome({
    mission: mission(),
    receipts: [
      receipt("receipt_1", {
        status: "denied",
        error: "Mission policy denied the proposed action.",
        output_summary: "The action was denied before execution.",
      }),
    ],
  });
  assert.equal(evaluation.activity.actionsDenied, 1);
  assert.equal(evaluation.activity.actionsSucceeded, 0);
  assert.equal(evaluation.progressed, false);
  assert.equal(evaluation.metrics[0].estimated_value, 0);
});

test("secondary metrics only move through evidence, never through activity", () => {
  const evaluation = evaluateMissionOutcome({
    mission: mission({
      success_metrics: [
        {
          id: "reports",
          label: "Reports",
          target: 2,
          unit: "report",
          verification: "artifact",
          estimated_value: 0,
          verified_value: 0,
        },
        {
          id: "revenue",
          label: "Verified revenue",
          target: 100,
          unit: "usd",
          verification: "external_record",
          estimated_value: 0,
          verified_value: 0,
        },
      ],
    }),
    receipts: [receipt("receipt_1"), receipt("receipt_2")],
  });
  assert.equal(evaluation.metrics[0].estimated_value, 2);
  assert.equal(evaluation.metrics[1].estimated_value, 0);
  assert.equal(evaluation.metrics[1].verified_value, 0);
});

test("connector calls are counted from receipts, not from claims", () => {
  const evaluation = evaluateMissionOutcome({
    mission: mission(),
    receipts: [
      receipt("receipt_1"),
      receipt("receipt_2", {
        tool_name: null,
        mcp_server_id: "mcp_1",
        operation_name: "create_page",
        capability_id: "mcp-extensions",
      }),
    ],
  });
  assert.equal(evaluation.activity.connectorCalls, 1);
});
