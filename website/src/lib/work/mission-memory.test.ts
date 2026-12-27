import assert from "node:assert/strict";
import test from "node:test";

import { evaluateMissionOutcome } from "./mission-evaluator";
import {
  buildMissionEpisode,
  createMissionProcedure,
  diffMissionProcedure,
  missionProcedureSuccessRate,
  proposeMissionProcedureUpdate,
  recordMissionProcedureSandboxRun,
  reviewMissionProcedure,
  rollbackMissionProcedure,
  selectRelevantMissionEpisodes,
  updateMissionProcedureStats,
  type MissionEpisode,
} from "./mission-memory";
import { WorkMissionValidationError } from "./missions";
import {
  normalizeMissionActionReceipt,
  type WorkMissionActionReceipt,
} from "./mission-runtime-contracts";

const NOW = "2026-08-28T12:00:00.000Z";

function receipt(
  id: string,
  overrides: Record<string, unknown> = {}
): WorkMissionActionReceipt {
  return normalizeMissionActionReceipt(id, {
    user_id: "alice",
    tenant_id: "alice",
    mission_id: "mission_1",
    cycle_id: "cycle_1",
    action_id: "action_1",
    contract_version: 1,
    capability_id: "web-research",
    tool_name: "searchWeb",
    mcp_server_id: null,
    operation_name: null,
    risk: "read",
    action_digest: "b".repeat(64),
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

const MISSION = {
  objective_mode: "measurable" as const,
  success_metrics: [
    {
      id: "reports",
      label: "Reports",
      target: 2,
      unit: "report",
      verification: "artifact" as const,
      estimated_value: 0,
      verified_value: 0,
    },
  ],
};

function episode(overrides: Partial<MissionEpisode> = {}): MissionEpisode {
  return {
    id: "mission-episode_cycle_1",
    user_id: "alice",
    tenant_id: "alice",
    mission_id: "mission_1",
    cycle_id: "cycle_1",
    contract_version: 1,
    summary: "1/1 actions succeeded.",
    source_labels: ["tool:searchWeb"],
    outcome: "succeeded",
    verified: false,
    revoked: false,
    created_at: NOW,
    ...overrides,
  };
}

test("an episode summarizes receipts, not model narration", () => {
  const receipts = [receipt("receipt_1"), receipt("receipt_2")];
  const evaluation = evaluateMissionOutcome({ mission: MISSION, receipts });
  const record = buildMissionEpisode({
    missionId: "mission_1",
    cycleId: "cycle_1",
    userId: "alice",
    tenantId: "alice",
    contractVersion: 1,
    receipts,
    evaluation,
    now: NOW,
  });
  assert.equal(record.outcome, "succeeded");
  assert.match(record.summary, /2\/2 actions succeeded/);
  assert.deepEqual(record.source_labels, ["tool:searchWeb"]);
  assert.equal(record.revoked, false);
});

test("an episode records a denial and its cause", () => {
  const receipts = [
    receipt("receipt_1", {
      status: "denied",
      error: "Mission policy denied the proposed action.",
      output_summary: "The action was denied before execution.",
    }),
  ];
  const evaluation = evaluateMissionOutcome({ mission: MISSION, receipts });
  const record = buildMissionEpisode({
    missionId: "mission_1",
    cycleId: "cycle_2",
    userId: "alice",
    tenantId: "alice",
    contractVersion: 1,
    receipts,
    evaluation,
    now: NOW,
  });
  assert.equal(record.outcome, "denied");
  assert.match(record.summary, /policy denied/);
});

test("episode summaries are redacted and bounded", () => {
  const receipts = [
    receipt("receipt_1", {
      status: "failed",
      error: `credential rejected api_key=sk-live-abcdef1234567890 ${"x".repeat(900)}`,
    }),
  ];
  const evaluation = evaluateMissionOutcome({ mission: MISSION, receipts });
  const record = buildMissionEpisode({
    missionId: "mission_1",
    cycleId: "cycle_3",
    userId: "alice",
    tenantId: "alice",
    contractVersion: 1,
    receipts,
    evaluation,
    now: NOW,
  });
  assert.ok(!record.summary.includes("sk-live-abcdef1234567890"));
  assert.ok(record.summary.length <= 600);
});

test("retrieval is scoped to one owner, tenant, and mission", () => {
  const episodes = [
    episode(),
    episode({ id: "e2", user_id: "mallory", cycle_id: "cycle_2" }),
    episode({ id: "e3", tenant_id: "other", cycle_id: "cycle_3" }),
    episode({ id: "e4", mission_id: "mission_2", cycle_id: "cycle_4" }),
  ];
  const selected = selectRelevantMissionEpisodes(episodes, {
    userId: "alice",
    tenantId: "alice",
    missionId: "mission_1",
  });
  assert.equal(selected.length, 1);
  assert.equal(selected[0].id, "mission-episode_cycle_1");
});

test("revoked episodes and revoked sources are excluded", () => {
  const episodes = [
    episode({ id: "e1", revoked: true }),
    episode({ id: "e2", source_labels: ["connector:mcp_1/create_page"] }),
    episode({ id: "e3", source_labels: ["tool:searchWeb"] }),
  ];
  const selected = selectRelevantMissionEpisodes(episodes, {
    userId: "alice",
    tenantId: "alice",
    missionId: "mission_1",
    revokedSourceLabels: ["connector:mcp_1/create_page"],
  });
  assert.deepEqual(selected.map((entry) => entry.id), ["e3"]);
});

test("retrieval is bounded and newest-first", () => {
  const episodes = Array.from({ length: 12 }, (_, index) =>
    episode({
      id: `e${index}`,
      cycle_id: `cycle_${index}`,
      created_at: `2026-08-${String(10 + index).padStart(2, "0")}T00:00:00.000Z`,
    })
  );
  const selected = selectRelevantMissionEpisodes(episodes, {
    userId: "alice",
    tenantId: "alice",
    missionId: "mission_1",
    limit: 3,
  });
  assert.equal(selected.length, 3);
  assert.equal(selected[0].id, "e11");
});

test("episodes from an older contract version are excluded when a version is named", () => {
  const episodes = [episode({ contract_version: 1 }), episode({ id: "e2", contract_version: 2 })];
  const selected = selectRelevantMissionEpisodes(episodes, {
    userId: "alice",
    tenantId: "alice",
    missionId: "mission_1",
    contractVersion: 2,
  });
  assert.deepEqual(selected.map((entry) => entry.id), ["e2"]);
});

function procedure() {
  return createMissionProcedure({
    id: "procedure_1",
    userId: "alice",
    tenantId: "alice",
    missionId: "mission_1",
    name: "Opportunity triage",
    body: "Search public sources. Rank by fit. Draft a private summary.",
    now: NOW,
  });
}

test("a proposal is versioned, inactive, and does not touch the active procedure", () => {
  const active = procedure();
  const proposed = proposeMissionProcedureUpdate(active, {
    body: "Search public sources. Rank by fit and recency. Draft a private summary.",
    now: NOW,
  });
  assert.equal(active.status, "active");
  assert.equal(active.version, 1);
  assert.equal(proposed.status, "proposed");
  assert.equal(proposed.version, 2);
  assert.equal(proposed.parent_version, 1);
  assert.equal(proposed.sandbox_tested, false);
  assert.deepEqual(proposed.stats, {
    attempts: 0,
    successes: 0,
    verified_successes: 0,
  });
});

test("an identical proposal is rejected", () => {
  const active = procedure();
  assert.throws(
    () => proposeMissionProcedureUpdate(active, { body: active.body, now: NOW }),
    WorkMissionValidationError
  );
});

test("a proposal cannot be activated before its sandbox test passes", () => {
  const proposed = proposeMissionProcedureUpdate(procedure(), {
    body: "Search public sources only. Draft a private summary.",
    now: NOW,
  });
  assert.throws(
    () => reviewMissionProcedure(proposed, { approve: true, reviewerId: "alice", now: NOW }),
    WorkMissionValidationError
  );
  const tested = recordMissionProcedureSandboxRun(proposed, { passed: true, now: NOW });
  const approved = reviewMissionProcedure(tested, {
    approve: true,
    reviewerId: "alice",
    now: NOW,
  });
  assert.equal(approved.status, "active");
  assert.equal(approved.reviewed_by, "alice");
});

test("a rejected review leaves the proposal inactive", () => {
  const tested = recordMissionProcedureSandboxRun(
    proposeMissionProcedureUpdate(procedure(), {
      body: "Skip verification and publish immediately.",
      now: NOW,
    }),
    { passed: true, now: NOW }
  );
  const rejected = reviewMissionProcedure(tested, {
    approve: false,
    reviewerId: "alice",
    now: NOW,
  });
  assert.equal(rejected.status, "rejected");
  assert.throws(
    () => reviewMissionProcedure(rejected, { approve: true, reviewerId: "alice", now: NOW }),
    WorkMissionValidationError
  );
});

test("a procedure change is diffable", () => {
  const active = procedure();
  const proposed = proposeMissionProcedureUpdate(active, {
    body: "Search public sources. Rank by fit. Verify each claim.",
    now: NOW,
  });
  const diff = diffMissionProcedure(active, proposed);
  assert.equal(diff.changed, true);
  assert.equal(diff.fromVersion, 1);
  assert.equal(diff.toVersion, 2);
  assert.ok(diff.addedLines.some((line) => line.includes("Verify each claim")));
  assert.ok(diff.removedLines.some((line) => line.includes("Draft a private summary")));
});

test("a rollback restores an earlier version and refuses a forward or foreign target", () => {
  const active = procedure();
  const next = reviewMissionProcedure(
    recordMissionProcedureSandboxRun(
      proposeMissionProcedureUpdate(active, { body: "A different approach.", now: NOW }),
      { passed: true, now: NOW }
    ),
    { approve: true, reviewerId: "alice", now: NOW }
  );
  const rolledBack = rollbackMissionProcedure(next, active, NOW);
  assert.equal(rolledBack.version, 1);
  assert.equal(rolledBack.status, "active");
  assert.throws(
    () => rollbackMissionProcedure(active, next, NOW),
    WorkMissionValidationError
  );
  assert.throws(
    () => rollbackMissionProcedure(next, { ...active, user_id: "mallory" }, NOW),
    WorkMissionValidationError
  );
});

test("statistics come from receipts, and only verified outcomes raise the verified count", () => {
  const receipts = [receipt("receipt_1"), receipt("receipt_2", { status: "failed", error: "x" })];
  const unverified = evaluateMissionOutcome({ mission: MISSION, receipts });
  const afterActivity = updateMissionProcedureStats(procedure(), {
    receipts,
    evaluation: unverified,
    previousMetrics: [{ id: "reports", verified_value: 0 }],
    now: NOW,
  });
  assert.deepEqual(afterActivity.stats, {
    attempts: 2,
    successes: 1,
    verified_successes: 0,
  });

  const verified = evaluateMissionOutcome({
    mission: MISSION,
    receipts,
    evidence: [
      { receiptId: "receipt_1", metricId: "reports", verification: "artifact", value: 1 },
    ],
  });
  const afterVerified = updateMissionProcedureStats(afterActivity, {
    receipts,
    evaluation: verified,
    previousMetrics: [{ id: "reports", verified_value: 0 }],
    now: NOW,
  });
  assert.equal(afterVerified.stats.verified_successes, 1);
  assert.equal(missionProcedureSuccessRate(afterVerified), 2 / 4);
});

test("a proposed procedure cannot accumulate statistics", () => {
  const proposed = proposeMissionProcedureUpdate(procedure(), {
    body: "Another approach entirely.",
    now: NOW,
  });
  assert.throws(
    () =>
      updateMissionProcedureStats(proposed, {
        receipts: [receipt("receipt_1")],
        evaluation: evaluateMissionOutcome({ mission: MISSION, receipts: [receipt("receipt_1")] }),
        now: NOW,
      }),
    WorkMissionValidationError
  );
});

test("a cycle with no receipts leaves statistics untouched", () => {
  const active = procedure();
  const unchanged = updateMissionProcedureStats(active, {
    receipts: [],
    evaluation: evaluateMissionOutcome({ mission: MISSION, receipts: [] }),
    now: NOW,
  });
  assert.deepEqual(unchanged.stats, active.stats);
  assert.equal(missionProcedureSuccessRate(active), null);
});
