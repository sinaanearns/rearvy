import assert from "node:assert/strict";
import test from "node:test";

import {
  applyMissionPlaybook,
  buildMissionCreatePayload,
  createDefaultMissionForm,
  createOngoingMissionFormFromText,
  createMissionSetupFormFromMission,
  parseMissionListPayload,
} from "./mission-client";

test("business playbooks produce bounded mission contracts", () => {
  const form = applyMissionPlaybook(
    createDefaultMissionForm("UTC"),
    "support-triage"
  );
  const payload = buildMissionCreatePayload(form);

  assert.equal(payload.title, "Support Triage");
  assert.equal(payload.objectiveMode, "measurable");
  assert.equal(payload.successMetrics[0]?.unit, "tickets");
  assert.equal(payload.autonomy, "supervised");
});

test("a conversation request prefills an ongoing task without granting hidden access or spending", () => {
  const request = "Research consulting opportunities\nKeep a shortlist with source links.";
  const form = createOngoingMissionFormFromText(request, "Asia/Calcutta");
  const payload = buildMissionCreatePayload(form);

  assert.equal(form.objective, request);
  assert.equal(form.title, "Research consulting opportunities");
  assert.equal(payload.autonomy, "autopilot");
  assert.equal(payload.schedule.mode, "interval");
  assert.equal(payload.schedule.timezone, "Asia/Calcutta");
  assert.equal(payload.knowledgeScope.access, "selected");
  assert.equal(payload.capabilityScope.toolAccess, "selected");
  assert.deepEqual(payload.capabilityScope.toolNames, []);
  assert.deepEqual(payload.capabilityScope.mcpServerIds, []);
  assert.equal(payload.budget.externalSpendLimitCents, 0);
  assert.deepEqual(payload.actionPolicy.requireApproval, ["write", "publish", "financial"]);
});

test("mission client payload includes only explicitly selected knowledge, skills, and abilities", () => {
  const form = {
    ...createDefaultMissionForm("Asia/Calcutta"),
    title: "Build consulting pipeline",
    objective:
      "Find legitimate consulting opportunities using only the selected project, memory, and confirmed skills.",
    metricLabel: "Qualified opportunities",
    metricTarget: 5,
    metricUnit: "opportunities",
    objectiveMode: "measurable" as const,
    selectedProjectIds: ["project_1"],
    selectedMemoryIds: ["memory_1"],
    selectedProfileSkills: ["Product Engineering"],
    selectedAbilityIds: ["web-research", "documents", "browser-operator"],
    selectedMcpServerIds: ["mcp_1"],
    browserDomainsText: "example.com\nexample.com",
    browserAccess: "allowlist" as const,
  };

  const payload = buildMissionCreatePayload(form);

  assert.deepEqual(payload.knowledgeScope, {
    access: "selected",
    projectIds: ["project_1"],
    memoryIds: ["memory_1"],
    sourceIds: [],
    localFolderIds: [],
  });
  assert.deepEqual(payload.skillScope, {
    access: "selected",
    profileSkills: ["Product Engineering"],
    procedureSkillIds: [],
  });
  assert.deepEqual(payload.capabilityScope.abilityIds, [
    "web-research",
    "documents",
    "browser-operator",
    "mcp-extensions",
  ]);
  assert.equal(payload.capabilityScope.toolNames.includes("searchWeb"), true);
  assert.equal(payload.capabilityScope.toolNames.includes("generateDocument"), true);
  assert.equal(payload.capabilityScope.toolNames.includes("getRevenue"), false);
  assert.deepEqual(payload.capabilityScope.mcpServerIds, ["mcp_1"]);
  assert.deepEqual(payload.capabilityScope.browserDomains, ["example.com"]);
  assert.deepEqual(payload.actionPolicy.autoAllow, ["read", "draft"]);
  assert.equal(payload.budget.externalSpendLimitCents, 0);
});

test("adaptive full-access form opts into all current Rearvy context and public web without inventing a metric", () => {
  const payload = buildMissionCreatePayload({
    ...createDefaultMissionForm("UTC"),
    title: "Run an adaptive operating mission",
    objective:
      "Keep choosing and completing the next useful step toward this objective using available Rearvy capabilities.",
    objectiveMode: "adaptive",
    knowledgeAccess: "all_available",
    skillAccess: "all_available",
    toolAccess: "all_available",
    mcpAccess: "all_connected",
    browserAccess: "public_web",
  });

  assert.equal(payload.objectiveMode, "adaptive");
  assert.deepEqual(payload.successMetrics, []);
  assert.equal(payload.knowledgeScope.access, "all_available");
  assert.equal(payload.skillScope.access, "all_available");
  assert.equal(payload.capabilityScope.toolAccess, "all_available");
  assert.equal(payload.capabilityScope.mcpAccess, "all_connected");
  assert.equal(payload.capabilityScope.browserAccess, "public_web");
  assert.deepEqual(payload.capabilityScope.browserDomains, []);
});

test("default mission form does not grant hidden data or tool access", () => {
  const form = {
    ...createDefaultMissionForm("UTC"),
    title: "Research opportunity",
    objective:
      "Research one legitimate opportunity using only public sources selected for this mission.",
    metricLabel: "Opportunity report",
  };
  const payload = buildMissionCreatePayload(form);

  assert.deepEqual(payload.knowledgeScope.projectIds, []);
  assert.deepEqual(payload.knowledgeScope.memoryIds, []);
  assert.deepEqual(payload.skillScope.profileSkills, []);
  assert.deepEqual(payload.capabilityScope.abilityIds, []);
  assert.deepEqual(payload.capabilityScope.toolNames, []);
  assert.deepEqual(payload.capabilityScope.mcpServerIds, []);
});

test("parseMissionListPayload ignores malformed mission records", () => {
  const payload = buildMissionCreatePayload({
    ...createDefaultMissionForm("UTC"),
    objectiveMode: "measurable",
    title: "Research opportunity",
    objective:
      "Research one legitimate opportunity using only public sources selected for this mission.",
    metricLabel: "Opportunity report",
  });

  const missions = parseMissionListPayload({
    missions: [
      {
        id: "mission_1",
        user_id: "user_1",
        tenant_id: "user_1",
        version: 1,
        title: payload.title,
        objective: payload.objective,
        non_goals: payload.nonGoals,
        status: "draft",
        paused_from_status: null,
        success_metrics: payload.successMetrics.map((metric) => ({
          ...metric,
          estimated_value: 0,
          verified_value: 0,
        })),
        knowledge_scope: {
          access: "selected",
          project_ids: [],
          memory_ids: [],
          source_ids: [],
          local_folder_ids: [],
        },
        skill_scope: { profile_skills: [], procedure_skill_ids: [] },
        capability_scope: {
          tool_access: "selected",
          mcp_access: "selected",
          browser_access: "allowlist",
          ability_ids: [],
          tool_names: [],
          mcp_server_ids: [],
          browser_domains: [],
          local_folder_ids: [],
        },
        action_policy: {
          auto_allow: ["read", "draft"],
          require_approval: ["write", "publish", "financial"],
          deny: ["destructive", "credential", "admin"],
        },
        budget: {
          model_cost_limit_cents: 500,
          max_cycles: 100,
          max_total_actions: 300,
          max_actions_per_cycle: 3,
          max_runtime_minutes: 1440,
          external_spend_limit_cents: 0,
        },
        usage: {
          model_cost_cents: 0,
          cycles: 0,
          actions: 0,
          runtime_minutes: 0,
          external_spend_cents: 0,
        },
        schedule: { mode: "manual", interval_minutes: null, timezone: "UTC" },
        stop_conditions: {
          deadline_at: null,
          max_consecutive_failures: 3,
          max_no_progress_cycles: 3,
        },
        approved_plan_version: null,
        next_wake_at: null,
        lease_owner: null,
        lease_expires_at: null,
        consecutive_failures: 0,
        no_progress_cycles: 0,
        last_error: null,
        created_at: "2026-08-24T10:00:00.000Z",
        updated_at: "2026-08-24T10:00:00.000Z",
        completed_at: null,
      },
      { id: "corrupt", status: "running" },
    ],
  });

  assert.equal(missions.length, 1);
  assert.equal(missions[0]?.id, "mission_1");

  const editForm = createMissionSetupFormFromMission(missions[0]!);
  assert.equal(editForm.title, payload.title);
  assert.equal(editForm.modelBudgetDollars, 5);
  assert.equal(editForm.maxRuntimeMinutes, 1_440);
  assert.deepEqual(editForm.selectedAbilityIds, []);
  assert.equal(editForm.objectiveMode, "measurable");
  assert.equal(editForm.browserAccess, "allowlist");
  assert.equal(
    buildMissionCreatePayload(editForm).stopConditions.maxNoProgressCycles,
    3
  );
});
