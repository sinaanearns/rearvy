import assert from "node:assert/strict";
import test from "node:test";

import { evaluateMissionOutcome } from "./mission-evaluator";
import { evaluateMissionActionPolicy } from "./mission-policy";
import type { MissionCapabilityAccess } from "./mission-capabilities";
import type { WorkMissionActionReceipt } from "./mission-runtime-contracts";
import {
  applyWorkMissionContractPatch,
  authorizeWorkMissionAutopilot,
  describeMissionAutopilotBlock,
  isMissionAutopilotAuthorized,
  normalizeWorkMissionCreateInput,
  normalizeWorkMissionDocument,
  revokeWorkMissionAutopilot,
} from "./missions";

const NOW = "2026-09-02T10:00:00.000Z";

function createRevenueMission(overrides: Record<string, unknown> = {}) {
  return {
    id: "mission_money",
    ...normalizeWorkMissionCreateInput(
      {
        title: "Earn consulting revenue",
        objective:
          "Win paid consulting engagements that match my confirmed skills and collect payment for them.",
        objectiveMode: "revenue",
        autonomy: "autopilot",
        successMetrics: [
          {
            id: "collected-revenue",
            label: "Collected revenue",
            target: 500,
            unit: "usd",
            verification: "external_record",
          },
        ],
        budget: { modelCostLimitCents: 500, externalSpendLimitCents: 2_000 },
        ...overrides,
      },
      { userId: "user_1", tenantId: "tenant_1", now: NOW }
    ),
  };
}

test("autopilot runs unattended but only reads and drafts are automatic", () => {
  const mission = createRevenueMission();

  assert.equal(mission.autonomy, "autopilot");
  assert.deepEqual(mission.action_policy.auto_allow, ["read", "draft"]);
  assert.deepEqual(mission.action_policy.require_approval, [
    "write",
    "publish",
    "financial",
  ]);
  assert.deepEqual(mission.action_policy.deny, [
    "destructive",
    "credential",
    "admin",
  ]);
});

test("a new autopilot policy cannot ask for automatic writes, publishing, or spending", () => {
  for (const risk of ["write", "publish", "financial"] as const) {
    assert.throws(
      () =>
        createRevenueMission({
          actionPolicy: { autoAllow: ["read", "draft", risk] },
        }),
      new RegExp(risk + "' cannot be automatic even under autopilot")
    );
  }
});

test("an autopilot mission saved before the rule loads with its automatic writes withdrawn", () => {
  const stored = createRevenueMission();
  const legacy = normalizeWorkMissionDocument("mission_legacy", {
    ...stored,
    id: undefined,
    action_policy: {
      auto_allow: ["read", "draft", "write", "publish", "financial"],
      require_approval: [],
      deny: ["destructive", "credential", "admin"],
    },
    created_at: NOW,
    updated_at: NOW,
  });

  assert.deepEqual(legacy.action_policy.auto_allow, ["read", "draft"]);
  assert.deepEqual(legacy.action_policy.require_approval, [
    "write",
    "publish",
    "financial",
  ]);
});

test("a supervised mission keeps its approval stop", () => {
  const mission = createRevenueMission({
    autonomy: "supervised",
    objectiveMode: "measurable",
    successMetrics: [
      {
        id: "reports",
        label: "Reports",
        target: 1,
        unit: "reports",
        verification: "artifact",
      },
    ],
  });

  assert.deepEqual(mission.action_policy.auto_allow, ["read", "draft"]);
  assert.deepEqual(mission.action_policy.require_approval, [
    "write",
    "publish",
    "financial",
  ]);
});

test("not even autopilot can make destructive, credential, or admin work automatic", () => {
  for (const risk of ["destructive", "credential", "admin"] as const) {
    assert.throws(
      () =>
        createRevenueMission({
          actionPolicy: { autoAllow: ["read", "draft", risk] },
        }),
      new RegExp(risk + "' cannot be automatic even under autopilot")
    );
  }
});

test("an owner may still demand a stop on a further class under autopilot", () => {
  const mission = createRevenueMission({
    actionPolicy: { requireApproval: ["draft"] },
  });

  assert.deepEqual(mission.action_policy.require_approval, [
    "draft",
    "write",
    "publish",
    "financial",
  ]);
  assert.deepEqual(mission.action_policy.auto_allow, ["read"]);
});

test("revenue metrics cannot be settled by the mission's own receipts", () => {
  for (const verification of ["action_receipt", "artifact"] as const) {
    assert.throws(
      () =>
        createRevenueMission({
          successMetrics: [
            {
              id: "collected-revenue",
              label: "Collected revenue",
              target: 500,
              unit: "usd",
              verification,
            },
          ],
        }),
      /external_record/
    );
  }
});

test("authorization is required before autopilot may act, and pins the acknowledged ceilings", () => {
  const mission = createRevenueMission();

  assert.equal(isMissionAutopilotAuthorized(mission), false);
  assert.match(
    describeMissionAutopilotBlock(mission) ?? "",
    /has not been authorized/i
  );

  assert.throws(
    () =>
      authorizeWorkMissionAutopilot(mission, {
        expectedVersion: 1,
        acknowledgedModelCostLimitCents: 500,
        acknowledgedExternalSpendLimitCents: 999_999,
        now: NOW,
      }),
    /must acknowledge the live ceilings/i
  );

  const authorized = authorizeWorkMissionAutopilot(mission, {
    expectedVersion: 1,
    acknowledgedModelCostLimitCents: 500,
    acknowledgedExternalSpendLimitCents: 2_000,
    now: NOW,
  });

  assert.equal(isMissionAutopilotAuthorized(authorized), true);
  assert.equal(describeMissionAutopilotBlock(authorized), null);
  assert.equal(authorized.status, "active");
  assert.equal(authorized.approved_plan_version, 1);
  assert.equal(authorized.autopilot_authorization?.granted_by_user_id, "user_1");
  assert.equal(authorized.autopilot_authorization?.contract_version, 1);
});

test("editing the contract invalidates the grant so new terms need a fresh yes", () => {
  const authorized = authorizeWorkMissionAutopilot(createRevenueMission(), {
    expectedVersion: 1,
    acknowledgedModelCostLimitCents: 500,
    acknowledgedExternalSpendLimitCents: 2_000,
    now: NOW,
  });

  const patched = applyWorkMissionContractPatch(
    authorized,
    { budget: { externalSpendLimitCents: 500_000 } },
    { expectedVersion: 1, now: NOW }
  );

  assert.equal(patched.changed, true);
  assert.equal(patched.mission.version, 2);
  assert.equal(patched.mission.autopilot_authorization, null);
  assert.equal(isMissionAutopilotAuthorized(patched.mission), false);
});

test("revoking autopilot drops the grant and parks the mission", () => {
  const authorized = authorizeWorkMissionAutopilot(createRevenueMission(), {
    expectedVersion: 1,
    acknowledgedModelCostLimitCents: 500,
    acknowledgedExternalSpendLimitCents: 2_000,
    now: NOW,
  });

  const revoked = revokeWorkMissionAutopilot(authorized, {
    expectedVersion: 1,
    now: "2026-09-02T11:00:00.000Z",
  });

  assert.equal(revoked.status, "paused");
  assert.equal(revoked.autopilot_authorization, null);
  assert.equal(revoked.approved_plan_version, null);
  assert.equal(isMissionAutopilotAuthorized(revoked), false);
});

test("revoke refuses a supervised mission instead of clearing its approved plan", () => {
  const supervised = {
    ...createRevenueMission({
      autonomy: "supervised",
      objectiveMode: "measurable",
      successMetrics: [
        {
          id: "reports",
          label: "Reports",
          target: 1,
          unit: "reports",
          verification: "artifact",
        },
      ],
    }),
    approved_plan_version: 1,
  };

  assert.throws(
    () => revokeWorkMissionAutopilot(supervised, { expectedVersion: 1, now: NOW }),
    /not running on autopilot/i
  );
  assert.equal(supervised.approved_plan_version, 1);
});

const ACCESS: MissionCapabilityAccess = {
  builtInAbilityIds: ["commerce-ops"],
  mcpServerIds: [],
  includeWebTools: false,
  includeBrowserTools: false,
  includeTerminalTools: false,
  includeFLERBAITools: false,
  allowedToolNames: ["sendGmailMessage"],
  allowedMcpServerIds: [],
  browserAccess: "allowlist",
  browserDomains: [],
  localFolderIds: [],
};

function runningAutopilotMission() {
  const authorized = authorizeWorkMissionAutopilot(createRevenueMission(), {
    expectedVersion: 1,
    acknowledgedModelCostLimitCents: 500,
    acknowledgedExternalSpendLimitCents: 2_000,
    now: NOW,
  });
  return {
    ...authorized,
    status: "running" as const,
    lease_owner: "worker_1",
    lease_expires_at: "2026-09-02T10:05:00.000Z",
  };
}

const PUBLISH_ACTION = {
  id: "send-offer",
  cycleId: "cycle_1",
  capabilityId: "commerce-ops",
  toolName: "sendGmailMessage",
  risk: "publish" as const,
  destination: "client@example.com",
  arguments: { to: "client@example.com", subject: "Proposal" },
  modelCostCents: 1,
  externalSpendCents: 0,
};

test("an authorized autopilot mission still stops for exact approval before it publishes", () => {
  const decision = evaluateMissionActionPolicy({
    mission: runningAutopilotMission(),
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: PUBLISH_ACTION,
  });

  assert.equal(decision.decision, "require_approval");
});

test("a stored policy that still lists automatic publishing cannot widen the platform floor", () => {
  const mission = runningAutopilotMission();
  const decision = evaluateMissionActionPolicy({
    mission: {
      ...mission,
      action_policy: {
        auto_allow: ["read", "draft", "write", "publish", "financial"],
        require_approval: [],
        deny: ["destructive", "credential", "admin"],
      },
    },
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: PUBLISH_ACTION,
  });

  assert.equal(decision.decision, "require_approval");
  assert.ok(decision.reasons.some((reason) => /exact approval/i.test(reason)));
});

test("a revoked grant stops the very next action mid-cycle", () => {
  const decision = evaluateMissionActionPolicy({
    mission: { ...runningAutopilotMission(), autopilot_authorization: null },
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: PUBLISH_ACTION,
  });

  assert.equal(decision.decision, "deny");
  assert.ok(
    decision.reasons.some((reason) => /has not been authorized/i.test(reason))
  );
});

test("a ceiling raised after the fact does not widen an old authorization", () => {
  const mission = runningAutopilotMission();
  const decision = evaluateMissionActionPolicy({
    mission: {
      ...mission,
      budget: { ...mission.budget, external_spend_limit_cents: 500_000 },
    },
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: PUBLISH_ACTION,
  });

  assert.equal(decision.decision, "deny");
  assert.ok(
    decision.reasons.some((reason) =>
      /budget changed after autopilot/i.test(reason)
    )
  );
});

test("autopilot still cannot spend past the ceiling it was granted", () => {
  const decision = evaluateMissionActionPolicy({
    mission: runningAutopilotMission(),
    access: { ...ACCESS, allowedToolNames: ["uploadCloudFile"] },
    workerId: "worker_1",
    now: NOW,
    action: {
      ...PUBLISH_ACTION,
      id: "overspend",
      toolName: "uploadCloudFile",
      risk: "financial" as const,
      externalSpendCents: 5_000,
    },
  });

  assert.equal(decision.decision, "deny");
  assert.ok(
    decision.reasons.some((reason) =>
      /external-spend budget would be exceeded/i.test(reason)
    )
  );
});

function receipt(
  overrides: Partial<WorkMissionActionReceipt> = {}
): WorkMissionActionReceipt {
  return {
    id: "receipt_1",
    user_id: "user_1",
    tenant_id: "tenant_1",
    mission_id: "mission_money",
    cycle_id: "cycle_1",
    action_id: "send-offer",
    contract_version: 1,
    capability_id: "commerce-ops",
    tool_name: "sendGmailMessage",
    mcp_server_id: null,
    operation_name: null,
    risk: "publish",
    action_digest: "a".repeat(64),
    idempotency_key: "key",
    status: "succeeded",
    approval_request_id: null,
    external_job_id: null,
    input_summary: "sendGmailMessage",
    output_summary: "sent",
    evidence: [],
    policy_reasons: [],
    error: null,
    started_at: NOW,
    finished_at: NOW,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

test("activity never manufactures revenue: three sent emails are not three dollars", () => {
  const evaluation = evaluateMissionOutcome({
    mission: createRevenueMission(),
    receipts: [
      receipt({ id: "r1" }),
      receipt({ id: "r2" }),
      receipt({ id: "r3" }),
    ],
  });

  assert.equal(evaluation.activity.actionsSucceeded, 3);
  assert.equal(evaluation.metrics[0].estimated_value, 0);
  assert.equal(evaluation.metrics[0].verified_value, 0);
  assert.equal(evaluation.verifiedComplete, false);
});

test("revenue moves only on evidence the metric's own verification method backs", () => {
  const mission = createRevenueMission();
  const receipts = [receipt({ id: "r1" })];

  const wrongMethod = evaluateMissionOutcome({
    mission,
    receipts,
    evidence: [
      {
        receiptId: "r1",
        metricId: "collected-revenue",
        verification: "action_receipt",
        value: 500,
      },
    ],
  });
  assert.equal(wrongMethod.metrics[0].verified_value, 0);
  assert.equal(wrongMethod.rejectedEvidence.length, 1);

  const settled = evaluateMissionOutcome({
    mission,
    receipts,
    evidence: [
      {
        receiptId: "r1",
        metricId: "collected-revenue",
        verification: "external_record",
        value: 500,
      },
    ],
  });
  assert.equal(settled.metrics[0].verified_value, 500);
  assert.equal(settled.verifiedComplete, true);
});
