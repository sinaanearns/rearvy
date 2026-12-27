import assert from "node:assert/strict";
import test from "node:test";

import {
  buildMissionLogRecord,
  detectMissionAlerts,
  formatMissionLogRecord,
  type MissionAlertSnapshot,
} from "./mission-observability";

const NOW = "2026-08-28T12:00:00.000Z";

function baseSnapshot(
  overrides: Partial<MissionAlertSnapshot> = {}
): MissionAlertSnapshot {
  return {
    mission: {
      id: "mission_1",
      status: "sleeping",
      budget: {
        model_cost_limit_cents: 1_000,
        max_cycles: 10,
        max_total_actions: 40,
        max_actions_per_cycle: 4,
        max_runtime_minutes: 120,
        external_spend_limit_cents: 0,
      },
      usage: {
        model_cost_cents: 10,
        cycles: 1,
        actions: 2,
        runtime_minutes: 3,
        external_spend_cents: 0,
      },
      lease_owner: null,
      lease_expires_at: null,
      consecutive_failures: 0,
      stop_conditions: {
        deadline_at: null,
        max_consecutive_failures: 3,
        max_no_progress_cycles: 3,
      },
    },
    ...overrides,
  };
}

test("a log record keeps the full correlation chain", () => {
  const record = buildMissionLogRecord({
    event: "mission.action.finished",
    missionId: "mission_1",
    userId: "user_1",
    tenantId: "tenant_1",
    contractVersion: 3,
    cycleId: "cycle_1",
    actionId: "action_1",
    receiptId: "mission-receipt_abc",
    approvalRequestId: "mission-approval_abc",
    providerId: "mcp_1",
    workerId: "worker_1",
    outcome: "succeeded",
    durationMs: 1234.6,
    metrics: { model_cost_cents: 12.3456, actions: 1 },
    at: NOW,
  });
  assert.equal(record.mission_id, "mission_1");
  assert.equal(record.cycle_id, "cycle_1");
  assert.equal(record.receipt_id, "mission-receipt_abc");
  assert.equal(record.approval_request_id, "mission-approval_abc");
  assert.equal(record.provider_id, "mcp_1");
  assert.equal(record.contract_version, 3);
  assert.equal(record.duration_ms, 1235);
  assert.equal(record.metrics.model_cost_cents, 12.346);
  assert.equal(record.level, "info");
  assert.equal(JSON.parse(formatMissionLogRecord(record)).event, "mission.action.finished");
});

test("secrets and raw content never reach a log record", () => {
  const record = buildMissionLogRecord({
    event: "mission.adapter.called",
    missionId: "mission_1",
    userId: "user_1",
    tenantId: "tenant_1",
    contractVersion: 1,
    reason: "connector replied with api_key=sk-live-9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c",
    outcome: "failed",
    at: NOW,
  });
  assert.ok(!(record.reason ?? "").includes("sk-live-9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c"));
  assert.ok(!formatMissionLogRecord(record).includes("sk-live-9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c"));
});

test("control characters and oversized text cannot break a log line", () => {
  const record = buildMissionLogRecord({
    event: "mission.policy.decision",
    missionId: "mission_1",
    userId: "user_1",
    tenantId: "tenant_1",
    contractVersion: 1,
    reason: `line one\nline\ttwo${"x".repeat(900)}`,
    at: NOW,
  });
  assert.ok(!(record.reason ?? "").includes("\n"));
  assert.ok((record.reason ?? "").length <= 300);
  assert.equal(formatMissionLogRecord(record).split("\n").length, 1);
});

test("forged identifiers are flagged instead of logged verbatim", () => {
  const record = buildMissionLogRecord({
    event: "mission.cycle.started",
    missionId: "mission_1",
    userId: "user_1",
    tenantId: "tenant_1",
    contractVersion: 1,
    cycleId: 'cycle" , "injected": "value',
    actionId: "",
    at: NOW,
  });
  assert.equal(record.cycle_id, "[invalid-id]");
  assert.equal(record.action_id, null);
  assert.deepEqual(Object.keys(JSON.parse(formatMissionLogRecord(record))).includes("injected"), false);
});

test("non-numeric and unnamed metrics are dropped", () => {
  const record = buildMissionLogRecord({
    event: "mission.budget.consumed",
    missionId: "mission_1",
    userId: "user_1",
    tenantId: "tenant_1",
    contractVersion: 1,
    metrics: {
      actions: 2,
      broken: Number.NaN,
      "not a key": 4,
    } as unknown as Record<string, number>,
    at: NOW,
  });
  assert.deepEqual(record.metrics, { actions: 2 });
});

test("lifecycle events carry a sensible default level", () => {
  const claimed = buildMissionLogRecord({
    event: "mission.cycle.claimed",
    missionId: "mission_1",
    userId: "user_1",
    tenantId: "tenant_1",
    contractVersion: 1,
    at: NOW,
  });
  const blocked = buildMissionLogRecord({
    event: "mission.killswitch.blocked",
    missionId: "mission_1",
    userId: "user_1",
    tenantId: "tenant_1",
    contractVersion: 1,
    at: NOW,
  });
  assert.equal(claimed.level, "info");
  assert.equal(blocked.level, "warn");
});

test("a healthy mission raises no alerts", () => {
  assert.deepEqual(detectMissionAlerts(baseSnapshot(), NOW), []);
});

test("a running mission with an expired lease is a critical stuck lease", () => {
  const snapshot = baseSnapshot();
  snapshot.mission.status = "running";
  snapshot.mission.lease_owner = "worker_1";
  snapshot.mission.lease_expires_at = "2026-08-28T11:50:00.000Z";
  const alerts = detectMissionAlerts(snapshot, NOW);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].kind, "stuck_lease");
  assert.equal(alerts[0].severity, "critical");
});

test("a finished cycle with actions but no receipts is a receipt mismatch", () => {
  const alerts = detectMissionAlerts(
    baseSnapshot({
      cycles: [
        {
          id: "cycle_1",
          status: "completed",
          lease_expires_at: "2026-08-28T12:30:00.000Z",
          receipt_ids: [],
          action_ids: ["action_1"],
        },
      ],
    }),
    NOW
  );
  assert.equal(alerts.some((alert) => alert.kind === "receipt_mismatch"), true);
});

test("repeated provider failures and policy denials surface to operators", () => {
  const alerts = detectMissionAlerts(
    baseSnapshot({
      providerFailures: [
        { providerId: "mcp_1", consecutiveFailures: 3 },
        { providerId: "mcp_2", consecutiveFailures: 1 },
      ],
      deniedActions: 2,
    }),
    NOW
  );
  const providerAlerts = alerts.filter(
    (alert) => alert.kind === "repeated_provider_failure"
  );
  assert.equal(providerAlerts.length, 1);
  assert.equal(providerAlerts[0].detail.provider_id, "mcp_1");
  assert.equal(alerts.some((alert) => alert.kind === "policy_violation"), true);
});

test("an expired approval is a critical backlog even when the queue is short", () => {
  const alerts = detectMissionAlerts(
    baseSnapshot({
      pendingApprovals: [
        { id: "approval_1", expires_at: "2026-08-28T11:00:00.000Z" },
      ],
    }),
    NOW
  );
  const backlog = alerts.find((alert) => alert.kind === "approval_backlog");
  assert.equal(backlog?.severity, "critical");
  assert.equal(backlog?.detail.expired, 1);
});

test("budget pressure warns near the limit and escalates past it", () => {
  const near = baseSnapshot();
  near.mission.usage.actions = 36;
  assert.equal(
    detectMissionAlerts(near, NOW).find(
      (alert) => alert.kind === "budget_anomaly"
    )?.severity,
    "warning"
  );

  const over = baseSnapshot();
  over.mission.usage.actions = 41;
  assert.equal(
    detectMissionAlerts(over, NOW).find(
      (alert) => alert.kind === "budget_anomaly"
    )?.severity,
    "critical"
  );
});

test("any spend against a zero-spend budget is a critical anomaly", () => {
  const snapshot = baseSnapshot();
  snapshot.mission.usage.external_spend_cents = 1;
  const alert = detectMissionAlerts(snapshot, NOW).find(
    (entry) => entry.kind === "budget_anomaly"
  );
  assert.equal(alert?.severity, "critical");
  assert.equal(alert?.detail.budget, "external_spend_cents");
});
