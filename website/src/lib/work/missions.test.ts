import assert from "node:assert/strict";
import test from "node:test";

import {
  applyWorkMissionContractPatch,
  normalizeWorkMissionCreateInput,
  parseWorkMissionMutation,
  transitionWorkMission,
} from "./missions";

const NOW = "2026-08-24T10:00:00.000Z";

function createMission() {
  return {
    id: "mission_1",
    ...normalizeWorkMissionCreateInput(
      {
        title: "  Build a consulting opportunity pipeline  ",
        objective:
          "Find legitimate consulting opportunities that match my confirmed product and engineering skills.",
        successMetrics: [
          {
            id: "qualified-opportunities",
            label: "Qualified opportunities",
            target: 5,
            unit: "opportunities",
            verification: "action_receipt",
          },
        ],
      },
      {
        userId: "user_123",
        tenantId: "tenant_123",
        now: NOW,
      }
    ),
  };
}

test("normalizeWorkMissionCreateInput creates a fail-closed draft contract", () => {
  const mission = createMission();

  assert.equal(mission.user_id, "user_123");
  assert.equal(mission.tenant_id, "tenant_123");
  assert.equal(mission.title, "Build a consulting opportunity pipeline");
  assert.equal(mission.status, "draft");
  assert.equal(mission.version, 1);
  assert.deepEqual(mission.knowledge_scope, {
    access: "selected",
    project_ids: [],
    memory_ids: [],
    source_ids: [],
    local_folder_ids: [],
  });
  assert.deepEqual(mission.capability_scope, {
    tool_access: "selected",
    mcp_access: "selected",
    browser_access: "allowlist",
    ability_ids: [],
    tool_names: [],
    mcp_server_ids: [],
    browser_domains: [],
    local_folder_ids: [],
  });
  assert.deepEqual(mission.skill_scope, {
    access: "selected",
    profile_skills: [],
    procedure_skill_ids: [],
  });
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
  assert.equal(mission.budget.max_actions_per_cycle, 3);
  assert.equal(mission.budget.external_spend_limit_cents, 0);
  assert.equal(mission.approved_plan_version, null);
  assert.equal(mission.next_wake_at, null);
  assert.equal(mission.objective_mode, "measurable");
});

test("adaptive missions may use all available context, tools, MCP servers, and public websites", () => {
  const mission = normalizeWorkMissionCreateInput(
    {
      title: "Operate toward the objective",
      objective:
        "Keep working toward the stated objective and adapt the next useful action from verified results.",
      objectiveMode: "adaptive",
      successMetrics: [],
      knowledgeScope: { access: "all_available" },
      skillScope: { access: "all_available" },
      capabilityScope: {
        toolAccess: "all_available",
        mcpAccess: "all_connected",
        browserAccess: "public_web",
      },
    },
    { userId: "user_123", now: NOW }
  );

  assert.equal(mission.objective_mode, "adaptive");
  assert.deepEqual(mission.success_metrics, []);
  assert.equal(mission.knowledge_scope.access, "all_available");
  assert.equal(mission.skill_scope.access, "all_available");
  assert.equal(mission.capability_scope.tool_access, "all_available");
  assert.equal(mission.capability_scope.mcp_access, "all_connected");
  assert.equal(mission.capability_scope.browser_access, "public_web");
  assert.deepEqual(mission.capability_scope.browser_domains, []);
});

test("measurable missions still require a success metric", () => {
  assert.throws(
    () =>
      normalizeWorkMissionCreateInput(
        {
          title: "Measure the outcome",
          objective:
            "Reach a concrete result and verify progress against a numeric success target.",
          objectiveMode: "measurable",
          successMetrics: [],
        },
        { userId: "user_123", now: NOW }
      ),
    /success metric/i
  );
});

test("normalizeWorkMissionCreateInput rejects incomplete and unsafe contracts", () => {
  assert.throws(
    () =>
      normalizeWorkMissionCreateInput(
        {
          title: "Missing objective",
          objective: "short",
          successMetrics: [],
        },
        { userId: "user_123", now: NOW }
      ),
    /objective|success metric/i
  );

  assert.throws(
    () =>
      normalizeWorkMissionCreateInput(
        {
          title: "Unsafe automation",
          objective:
            "Publish marketing messages continuously without reviewing the destination or final payload.",
          successMetrics: [
            {
              id: "messages",
              label: "Messages",
              target: 1,
              unit: "messages",
              verification: "action_receipt",
            },
          ],
          actionPolicy: {
            autoAllow: ["read", "publish"],
          },
        },
        { userId: "user_123", now: NOW }
      ),
    /automatic|risk/i
  );

  assert.throws(
    () =>
      normalizeWorkMissionCreateInput(
        {
          title: "Invalid project scope",
          objective:
            "Research only a specifically selected project without expanding access.",
          successMetrics: [
            {
              id: "report",
              label: "Report",
              target: 1,
              unit: "report",
              verification: "artifact",
            },
          ],
          knowledgeScope: { projectIds: ["project/child"] },
        },
        { userId: "user_123", now: NOW }
      ),
    /document identifiers|projectids/i
  );
});

test("normalizeWorkMissionCreateInput normalizes explicit scopes without granting more", () => {
  const mission = normalizeWorkMissionCreateInput(
    {
      title: "Research selected sources",
      objective:
        "Research the selected project and public domains, then create a private evidence-backed draft.",
      successMetrics: [
        {
          id: "report",
          label: "Verified report",
          target: 1,
          unit: "report",
          verification: "artifact",
        },
      ],
      knowledgeScope: {
        projectIds: [" project_1 ", "project_1"],
        memoryIds: ["memory_1"],
      },
      capabilityScope: {
        toolAccess: "selected",
        browserAccess: "allowlist",
        abilityIds: ["web-research", "web-research"],
        toolNames: ["searchWeb", "fetchWebPage"],
        browserDomains: ["Example.com", "docs.example.com"],
      },
      skillScope: {
        profileSkills: ["Product Engineering", "Product Engineering"],
      },
      schedule: {
        mode: "interval",
        intervalMinutes: 60,
        timezone: "Asia/Calcutta",
      },
    },
    { userId: "user_123", now: NOW }
  );

  assert.deepEqual(mission.knowledge_scope.project_ids, ["project_1"]);
  assert.deepEqual(mission.knowledge_scope.memory_ids, ["memory_1"]);
  assert.deepEqual(mission.capability_scope.ability_ids, ["web-research"]);
  assert.deepEqual(mission.capability_scope.tool_names, [
    "searchWeb",
    "fetchWebPage",
  ]);
  assert.deepEqual(mission.capability_scope.browser_domains, [
    "example.com",
    "docs.example.com",
  ]);
  assert.deepEqual(mission.skill_scope.profile_skills, ["Product Engineering"]);
  assert.equal(mission.schedule.interval_minutes, 60);
  assert.equal(mission.capability_scope.tool_access, "selected");
  assert.equal(mission.capability_scope.browser_access, "allowlist");
  assert.deepEqual(mission.capability_scope.mcp_server_ids, []);
});

test("transitionWorkMission enforces activation, pause, resume, and terminal boundaries", () => {
  const mission = createMission();

  // A draft still cannot activate. The refusal now comes from the approval
  // guard rather than the transition table, because autopilot missions reach
  // `active` directly - but only once they carry authority for this version.
  assert.throws(
    () => transitionWorkMission(mission, "active", NOW),
    /does not have an approved plan/i
  );
  assert.throws(
    () =>
      transitionWorkMission(
        { ...mission, autonomy: "autopilot" as const },
        "active",
        NOW
      ),
    /Autopilot has not been authorized/i
  );

  const awaitingPlan = transitionWorkMission(
    mission,
    "awaiting_plan_approval",
    "2026-08-24T10:01:00.000Z"
  );
  const rejectedDraft = transitionWorkMission(
    awaitingPlan,
    "draft",
    "2026-08-24T10:01:30.000Z"
  );
  const pausedReview = transitionWorkMission(
    awaitingPlan,
    "paused",
    "2026-08-24T10:01:40.000Z"
  );
  const resumedReview = transitionWorkMission(
    pausedReview,
    "awaiting_plan_approval",
    "2026-08-24T10:01:50.000Z"
  );
  const active = transitionWorkMission(
    { ...awaitingPlan, approved_plan_version: 1 },
    "active",
    "2026-08-24T10:02:00.000Z"
  );
  const paused = transitionWorkMission(
    active,
    "paused",
    "2026-08-24T10:03:00.000Z"
  );
  const resumed = transitionWorkMission(
    paused,
    "active",
    "2026-08-24T10:04:00.000Z"
  );
  const completed = transitionWorkMission(
    resumed,
    "completed",
    "2026-08-24T10:05:00.000Z"
  );

  assert.equal(paused.paused_from_status, "active");
  assert.equal(rejectedDraft.status, "draft");
  assert.equal(resumedReview.paused_from_status, null);
  assert.equal(resumed.paused_from_status, null);
  assert.equal(completed.completed_at, "2026-08-24T10:05:00.000Z");
  assert.throws(
    () => transitionWorkMission(completed, "active", NOW),
    /cannot transition/i
  );
});

test("applyWorkMissionContractPatch increments versions and invalidates old authority", () => {
  const active = {
    ...createMission(),
    status: "active" as const,
    approved_plan_version: 1,
    next_wake_at: "2026-08-24T11:00:00.000Z",
    lease_owner: "worker_1",
    lease_expires_at: "2026-08-24T10:10:00.000Z",
  };

  const result = applyWorkMissionContractPatch(
    active,
    {
      objective:
        "Find legitimate product consulting opportunities using only the newly selected project sources.",
    },
    {
      expectedVersion: 1,
      now: "2026-08-24T10:06:00.000Z",
    }
  );

  assert.equal(result.changed, true);
  assert.equal(result.invalidatedContractVersion, 1);
  assert.equal(result.mission.version, 2);
  assert.equal(result.mission.status, "draft");
  assert.equal(result.mission.approved_plan_version, null);
  assert.equal(result.mission.next_wake_at, null);
  assert.equal(result.mission.lease_owner, null);
  assert.equal(result.mission.lease_expires_at, null);

  assert.throws(
    () =>
      applyWorkMissionContractPatch(active, { title: "Stale update" }, {
        expectedVersion: 0,
        now: NOW,
      }),
    /version conflict/i
  );
});

test("parseWorkMissionMutation exposes only contract edits and user controls", () => {
  assert.deepEqual(
    parseWorkMissionMutation({
      action: "pause",
      expectedVersion: 2,
    }),
    {
      action: "pause",
      expectedVersion: 2,
    }
  );
  assert.equal(
    parseWorkMissionMutation({
      action: "update_contract",
      expectedVersion: 2,
      contract: { title: "Updated mission title" },
    }).action,
    "update_contract"
  );

  assert.throws(
    () =>
      parseWorkMissionMutation({
        action: "running",
        expectedVersion: 2,
      }),
    /action|invalid/i
  );
  assert.throws(
    () =>
      parseWorkMissionMutation({
        action: "pause",
        expectedVersion: 0,
        status: "active",
      }),
    /version|unrecognized/i
  );
});
