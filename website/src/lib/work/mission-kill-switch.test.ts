import assert from "node:assert/strict";
import test from "node:test";

import {
  evaluateMissionKillSwitches,
  missionKillSwitchDocumentId,
  normalizeMissionKillSwitch,
  type MissionKillSwitch,
  type MissionKillSwitchContext,
} from "./mission-kill-switch";
import { WorkMissionValidationError } from "./missions";

const NOW = "2026-08-28T12:00:00.000Z";

const CONTEXT: MissionKillSwitchContext = {
  userId: "user_1",
  tenantId: "tenant_1",
  missionId: "mission_1",
  providerIds: ["mcp_1", "browserbase"],
};

function killSwitch(overrides: Partial<MissionKillSwitch>): MissionKillSwitch {
  return {
    id: "switch_1",
    scope: "mission",
    target_id: "mission_1",
    active: true,
    reason: "Investigating a suspected connector fault.",
    created_by: "operator_1",
    created_at: NOW,
    updated_at: NOW,
    expires_at: null,
    ...overrides,
  };
}

test("an empty switch set allows mission work", () => {
  const decision = evaluateMissionKillSwitches([], CONTEXT, NOW);
  assert.equal(decision.blocked, false);
  assert.equal(decision.scope, null);
  assert.equal(decision.reason, null);
});

test("each scope blocks only the missions it names", () => {
  const cases: Array<[MissionKillSwitch, boolean]> = [
    [killSwitch({ scope: "global", target_id: null }), true],
    [killSwitch({ scope: "tenant", target_id: "tenant_1" }), true],
    [killSwitch({ scope: "tenant", target_id: "tenant_2" }), false],
    [killSwitch({ scope: "user", target_id: "user_1" }), true],
    [killSwitch({ scope: "user", target_id: "user_2" }), false],
    [killSwitch({ scope: "mission", target_id: "mission_1" }), true],
    [killSwitch({ scope: "mission", target_id: "mission_2" }), false],
    [killSwitch({ scope: "provider", target_id: "mcp_1" }), true],
    [killSwitch({ scope: "provider", target_id: "mcp_9" }), false],
  ];
  for (const [entry, expected] of cases) {
    const decision = evaluateMissionKillSwitches([entry], CONTEXT, NOW);
    assert.equal(
      decision.blocked,
      expected,
      `${entry.scope}:${entry.target_id} should ${expected ? "block" : "allow"}`
    );
  }
});

test("inactive and expired switches do not block", () => {
  assert.equal(
    evaluateMissionKillSwitches([killSwitch({ active: false })], CONTEXT, NOW)
      .blocked,
    false
  );
  assert.equal(
    evaluateMissionKillSwitches(
      [killSwitch({ expires_at: "2026-08-28T11:59:59.000Z" })],
      CONTEXT,
      NOW
    ).blocked,
    false
  );
  assert.equal(
    evaluateMissionKillSwitches(
      [killSwitch({ expires_at: "2026-08-28T12:00:01.000Z" })],
      CONTEXT,
      NOW
    ).blocked,
    true
  );
});

test("the broadest active scope is reported to the operator", () => {
  const decision = evaluateMissionKillSwitches(
    [
      killSwitch({ scope: "mission", target_id: "mission_1", reason: "Mission halt." }),
      killSwitch({ scope: "global", target_id: null, reason: "Provider incident." }),
      killSwitch({ scope: "user", target_id: "user_1", reason: "User halt." }),
    ],
    CONTEXT,
    NOW
  );
  assert.equal(decision.scope, "global");
  assert.match(decision.reason ?? "", /Provider incident\./);
});

test("a mission without provider context ignores provider switches", () => {
  const decision = evaluateMissionKillSwitches(
    [killSwitch({ scope: "provider", target_id: "mcp_1" })],
    { userId: "user_1", tenantId: "tenant_1", missionId: "mission_1" },
    NOW
  );
  assert.equal(decision.blocked, false);
});

test("document ids are stable and require a target outside global scope", () => {
  assert.equal(missionKillSwitchDocumentId("global"), "global");
  assert.equal(
    missionKillSwitchDocumentId("mission", "mission_1"),
    missionKillSwitchDocumentId("mission", "mission_1")
  );
  assert.notEqual(
    missionKillSwitchDocumentId("user", "user_1"),
    missionKillSwitchDocumentId("mission", "user_1")
  );
  assert.throws(
    () => missionKillSwitchDocumentId("tenant", "   "),
    WorkMissionValidationError
  );
});

test("malformed switch records are rejected rather than silently ignored", () => {
  assert.throws(
    () => normalizeMissionKillSwitch("switch_1", null),
    WorkMissionValidationError
  );
  assert.throws(
    () =>
      normalizeMissionKillSwitch("switch_1", {
        scope: "everything",
        created_at: NOW,
        updated_at: NOW,
      }),
    WorkMissionValidationError
  );
  assert.throws(
    () =>
      normalizeMissionKillSwitch("switch_1", {
        scope: "user",
        target_id: "",
        created_at: NOW,
        updated_at: NOW,
      }),
    WorkMissionValidationError
  );
  assert.throws(
    () =>
      normalizeMissionKillSwitch("switch_1", {
        scope: "global",
        created_at: "not-a-date",
        updated_at: NOW,
      }),
    WorkMissionValidationError
  );
});

test("an unspecified active flag is treated as inactive", () => {
  const record = normalizeMissionKillSwitch("switch_1", {
    scope: "global",
    created_at: NOW,
    updated_at: NOW,
  });
  assert.equal(record.active, false);
  assert.equal(record.target_id, null);
  assert.equal(record.reason, "No reason recorded.");
});
