import assert from "node:assert/strict";
import test from "node:test";

import type { WorkMission } from "@/lib/firebase/schema";
import type { MissionCapabilityAccess } from "./mission-capabilities";
import {
  approveMissionActionRequest,
  consumeMissionActionApproval,
  createMissionActionRequest,
  normalizeMissionActionRequest,
  rejectMissionActionRequest,
} from "./mission-approval";
import { normalizeWorkMissionCreateInput } from "./missions";
import { evaluateMissionActionPolicy } from "./mission-policy";

const NOW = "2026-08-24T10:00:00.000Z";

const ACCESS: MissionCapabilityAccess = {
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
};

function mission(): WorkMission {
  return {
    id: "mission_1",
    ...normalizeWorkMissionCreateInput(
      {
        title: "Create opportunity report",
        objective:
          "Create a private opportunity report using only the selected research evidence.",
        successMetrics: [
          {
            id: "report",
            label: "Report",
            target: 1,
            unit: "report",
            verification: "artifact",
          },
        ],
        capabilityScope: {
          abilityIds: ["documents"],
          toolNames: ["generateDocument"],
        },
      },
      { userId: "user_123", now: NOW }
    ),
    status: "running",
    approved_plan_version: 1,
    lease_owner: "worker_1",
    lease_expires_at: "2026-08-24T10:10:00.000Z",
  };
}

function proposedAction(argumentsValue: Record<string, unknown> = { title: "Report" }) {
  return {
    id: "action_1",
    capabilityId: "documents",
    toolName: "generateDocument",
    risk: "write" as const,
    destination: "private mission artifacts",
    arguments: argumentsValue,
    modelCostCents: 1,
    externalSpendCents: 0,
  };
}

test("approval requests bind an exact canonical action and expiry", () => {
  const currentMission = mission();
  const actionA = proposedAction({ title: "Report", format: "pdf" });
  const actionB = proposedAction({ format: "pdf", title: "Report" });
  const decisionA = evaluateMissionActionPolicy({
    mission: currentMission,
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: actionA,
  });
  const decisionB = evaluateMissionActionPolicy({
    mission: currentMission,
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: actionB,
  });
  const requestA = createMissionActionRequest(
    "approval_1",
    currentMission,
    decisionA,
    { now: NOW, ttlMinutes: 15 }
  );
  const requestB = createMissionActionRequest(
    "approval_2",
    currentMission,
    decisionB,
    { now: NOW, ttlMinutes: 15 }
  );

  assert.equal(requestA.action_digest, requestB.action_digest);
  assert.equal(requestA.status, "pending");
  assert.equal(requestA.contract_version, 1);
  assert.equal(requestA.expires_at, "2026-08-24T10:15:00.000Z");
  assert.equal(
    normalizeMissionActionRequest(requestA.id, requestA).action_id,
    "action_1"
  );
});

test("pending actions can be rejected only by the mission owner", () => {
  const currentMission = mission();
  const decision = evaluateMissionActionPolicy({
    mission: currentMission,
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: proposedAction(),
  });
  const pending = createMissionActionRequest(
    "approval_reject",
    currentMission,
    decision,
    { now: NOW }
  );
  assert.throws(
    () => rejectMissionActionRequest(pending, "other_user", NOW),
    /owner/i
  );
  const rejected = rejectMissionActionRequest(
    pending,
    "user_123",
    "2026-08-24T10:01:00.000Z"
  );
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.rejected_by_user_id, "user_123");
});

test("approval is owner-only, expires, and cannot authorize a changed payload", () => {
  const currentMission = mission();
  const originalAction = proposedAction();
  const decision = evaluateMissionActionPolicy({
    mission: currentMission,
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: originalAction,
  });
  const pending = createMissionActionRequest(
    "approval_1",
    currentMission,
    decision,
    { now: NOW, ttlMinutes: 15 }
  );

  assert.throws(
    () => approveMissionActionRequest(pending, "other_user", NOW),
    /owner/i
  );
  const approved = approveMissionActionRequest(
    pending,
    "user_123",
    "2026-08-24T10:01:00.000Z"
  );
  assert.throws(
    () =>
      consumeMissionActionApproval({
        request: approved,
        mission: currentMission,
        action: proposedAction({ title: "Changed report" }),
        workerId: "worker_1",
        now: "2026-08-24T10:02:00.000Z",
      }),
    /changed|digest/i
  );
  assert.throws(
    () =>
      approveMissionActionRequest(
        pending,
        "user_123",
        "2026-08-24T10:16:00.000Z"
      ),
    /expired/i
  );
});

test("an approved action is consumed once and cannot be replayed", () => {
  const currentMission = mission();
  const action = proposedAction();
  const decision = evaluateMissionActionPolicy({
    mission: currentMission,
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action,
  });
  const pending = createMissionActionRequest(
    "approval_1",
    currentMission,
    decision,
    { now: NOW }
  );
  const approved = approveMissionActionRequest(
    pending,
    "user_123",
    "2026-08-24T10:01:00.000Z"
  );
  const consumed = consumeMissionActionApproval({
    request: approved,
    mission: currentMission,
    action,
    workerId: "worker_1",
    now: "2026-08-24T10:02:00.000Z",
  });

  assert.equal(consumed.status, "consumed");
  assert.equal(consumed.consumed_by_worker_id, "worker_1");
  assert.throws(
    () =>
      consumeMissionActionApproval({
        request: consumed,
        mission: currentMission,
        action,
        workerId: "worker_1",
        now: "2026-08-24T10:03:00.000Z",
      }),
    /approved|consumed/i
  );
});
