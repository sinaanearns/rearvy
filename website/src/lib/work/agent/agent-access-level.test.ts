import assert from "node:assert/strict";
import test from "node:test";

import { tool } from "ai";
import { z } from "zod";

import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { saveBoundaries } from "../boundaries/boundary-store";
import { normalizeMissionPlanProposal } from "../mission-plan";
import { evaluateMissionActionPolicy } from "../mission-policy";
import { runMissionCycle } from "../mission-runtime";
import { claimMissionCycle } from "../mission-scheduler";
import type { MissionToolEnvironment } from "../mission-tool-catalog";
import {
  applyWorkMissionContractPatch,
  authorizeWorkMissionAutopilot,
  isMissionFullAccessGranted,
  normalizeWorkMissionCreateInput,
  normalizeWorkMissionDocument,
  revokeWorkMissionAutopilot,
  WorkMissionValidationError,
} from "../missions";
import { InMemoryFirestore } from "./in-memory-firestore";
import { seedPaidAccounts } from "./agent-test-support";

const NOW = "2026-10-02T09:00:00.000Z";

function input(overrides: Record<string, unknown> = {}) {
  return {
    title: "Keep my business moving",
    objective: "Keep researching, saving notes and tidying my accounts until I tell you to stop.",
    objectiveMode: "adaptive",
    autonomy: "autopilot",
    successMetrics: [],
    capabilityScope: {
      toolAccess: "selected",
      abilityIds: ["documents", "browser-operator", "commerce-ops"],
      toolNames: ["generateDocument", "runBrowserTask", "sendGmailMessage", "createCalendarEvent"],
    },
    schedule: { mode: "continuous", timezone: "UTC" },
    ...overrides,
  };
}

function create(overrides: Record<string, unknown> = {}): WorkMission {
  return { id: "mission_access", ...normalizeWorkMissionCreateInput(input(overrides), { userId: "alice", now: NOW }) };
}

function authorize(mission: WorkMission, acknowledgedFullAccess?: boolean) {
  return authorizeWorkMissionAutopilot(mission, {
    expectedVersion: mission.version,
    acknowledgedModelCostLimitCents: mission.budget.model_cost_limit_cents,
    acknowledgedExternalSpendLimitCents: mission.budget.external_spend_limit_cents,
    acknowledgedFullAccess,
    now: NOW,
  });
}

test("the careful setting is the default and is unchanged", () => {
  const mission = create();
  assert.equal(mission.access_level, "ask");
  assert.deepEqual(mission.action_policy.auto_allow, ["read", "draft"]);
  assert.deepEqual(mission.action_policy.require_approval, ["write", "publish", "financial"]);
  assert.deepEqual(mission.action_policy.deny, ["destructive", "credential", "admin"]);
  assert.throws(
    () => create({ actionPolicy: { autoAllow: ["read", "draft", "write"] } }),
    /cannot be automatic/,
    "choosing the careful setting never lets writes be automatic"
  );
});

test("full access puts routine work on its own and keeps the critical things asking", () => {
  const mission = create({ accessLevel: "full" });
  assert.equal(mission.access_level, "full");
  assert.deepEqual(mission.action_policy.auto_allow, ["read", "draft", "write"]);
  assert.deepEqual(mission.action_policy.require_approval, ["publish", "financial", "destructive", "admin"]);
  assert.deepEqual(mission.action_policy.deny, ["credential"], "credentials are never used");
});

test("full access cannot be asked for by a mission that is not on autopilot", () => {
  assert.throws(
    () => create({ accessLevel: "full", autonomy: "supervised" }),
    /autopilot first/
  );
});

test("full access is only in force after the owner confirms it, and only for that exact contract", () => {
  const mission = create({ accessLevel: "full" });
  assert.equal(isMissionFullAccessGranted(mission), false, "no grant, no full access");
  assert.throws(
    () => authorize(mission),
    (error) => error instanceof WorkMissionValidationError && /needs your confirmation/.test(error.message)
  );
  assert.throws(() => authorize(mission, false), /needs your confirmation/);

  const granted = authorize(mission, true);
  assert.equal(isMissionFullAccessGranted(granted), true);
  assert.ok(granted.autopilot_authorization?.auto_allowed_risks.includes("write"), "the consent is recorded with what it allows");

  const edited = applyWorkMissionContractPatch(granted, { title: "A different title for the same job" }, { expectedVersion: granted.version, now: NOW }).mission;
  assert.equal(isMissionFullAccessGranted(edited), false, "a contract edit withdraws the consent");

  const downgraded = applyWorkMissionContractPatch(granted, { accessLevel: "ask" }, { expectedVersion: granted.version, now: NOW }).mission;
  assert.equal(downgraded.access_level, "ask");
  assert.equal(isMissionFullAccessGranted(downgraded), false);
  assert.deepEqual(downgraded.action_policy.auto_allow, ["read", "draft"], "going back to careful takes writes off automatic");
  assert.deepEqual(downgraded.action_policy.deny, ["destructive", "credential", "admin"]);

  const revoked = revokeWorkMissionAutopilot(granted, { expectedVersion: granted.version, now: NOW });
  assert.equal(isMissionFullAccessGranted(revoked), false);

  const raised = { ...granted, budget: { ...granted.budget, model_cost_limit_cents: 900 } };
  assert.equal(isMissionFullAccessGranted(raised), false, "a changed ceiling withdraws it, as for autopilot");
});

test("a careful mission cannot be switched to full access without a new confirmation", () => {
  const careful = authorize(create());
  const upgraded = applyWorkMissionContractPatch(careful, { accessLevel: "full" }, { expectedVersion: careful.version, now: NOW }).mission;
  assert.equal(upgraded.access_level, "full");
  assert.deepEqual(upgraded.action_policy.auto_allow, ["read", "draft", "write"], "the policy follows the level");
  assert.deepEqual(upgraded.action_policy.deny, ["credential"]);
  assert.equal(isMissionFullAccessGranted(upgraded), false, "the old grant does not carry over");
  assert.throws(() => authorize(upgraded), /needs your confirmation/);
});

test("a stored full-access mission that is no longer on autopilot loads as careful", () => {
  const granted = authorize(create({ accessLevel: "full" }), true);
  const { id: _id, ...document } = granted;
  const loaded = normalizeWorkMissionDocument("m", { ...document, autonomy: "supervised" });
  assert.equal(loaded.access_level, "ask");
});

// --- The policy -------------------------------------------------------------

const ACCESS = {
  builtInAbilityIds: ["documents", "browser-operator", "commerce-ops", "mcp-extensions", "terminal-files"],
  mcpServerIds: ["crm"],
  includeWebTools: false,
  includeBrowserTools: true,
  includeTerminalTools: true,
  includeFLERBAITools: false,
  allowedToolNames: ["generateDocument", "runBrowserTask", "sendGmailMessage", "saveMemory", "runTerminalCommand"],
  allowedMcpServerIds: ["crm"],
  browserAccess: "public_web" as const,
  browserDomains: [],
  localFolderIds: [],
};

function running(mission: WorkMission): WorkMission {
  return { ...mission, status: "running", lease_owner: "worker-1", lease_expires_at: "2026-10-02T09:30:00.000Z" };
}

function judge(mission: WorkMission, action: Record<string, unknown>, boundaries?: Parameters<typeof evaluateMissionActionPolicy>[0]["boundaries"]) {
  return evaluateMissionActionPolicy({
    mission: running(mission),
    access: ACCESS,
    workerId: "worker-1",
    now: NOW,
    boundaries,
    action: { id: "a1", arguments: {}, modelCostCents: 0, externalSpendCents: 0, ...action },
  });
}

const BROWSER_WRITE = {
  capabilityId: "browser-operator",
  toolName: "runBrowserTask",
  risk: "write",
  destination: "https://example.com/dashboard",
  arguments: { url: "https://example.com/dashboard", task: "Update the listing" },
};
const MEMORY_WRITE = { capabilityId: "documents", toolName: "saveMemory", risk: "write", arguments: { text: "Note" } };
const E2E_WRITE = { capabilityId: "commerce-ops", toolName: "createCalendarEvent", risk: "write", destination: "primary calendar", arguments: { title: "Follow-up call" } };
const SEND_EMAIL = { capabilityId: "commerce-ops", toolName: "sendGmailMessage", risk: "publish", destination: "lead@example.com", arguments: { to: "lead@example.com" } };
const TERMINAL = { capabilityId: "terminal-files", toolName: "runTerminalCommand", risk: "admin", destination: "local-device", arguments: { command: "npm test" } };
const mcp = (risk: string) => ({
  capabilityId: "mcp-extensions",
  mcpServerId: "crm",
  operationName: "do_thing",
  risk,
  riskSource: "connector_manifest",
  destination: "crm",
  arguments: {},
});

test("under the careful setting every write waits and administration is refused", () => {
  const mission = authorize(create());
  assert.equal(judge(mission, BROWSER_WRITE).decision, "require_approval");
  assert.equal(judge(mission, TERMINAL).decision, "deny");
  assert.equal(judge(mission, mcp("destructive")).decision, "deny");
});

test("under full access routine work just runs", () => {
  const mission = authorize(create({ accessLevel: "full" }), true);
  assert.equal(judge(mission, BROWSER_WRITE).decision, "allow", "a browser task acts without asking");
  assert.equal(judge(mission, MEMORY_WRITE).decision, "allow", "and so does saving a note, with no destination to name");
});

test("under full access the critical things still ask, and credentials never run", () => {
  const mission = authorize(create({ accessLevel: "full" }), true);
  assert.equal(judge(mission, SEND_EMAIL).decision, "require_approval", "sending a message asks");
  assert.equal(judge(mission, TERMINAL).decision, "require_approval", "administration asks instead of being refused");
  assert.equal(judge(mission, mcp("destructive")).decision, "require_approval", "deletion asks");
  assert.equal(judge(mission, mcp("financial")).decision, "require_approval", "money asks");
  assert.equal(judge(mission, mcp("credential")).decision, "deny", "credentials are never used");
});

test("the careful setting still needs a destination for a write; full access does not", () => {
  assert.equal(judge(authorize(create()), MEMORY_WRITE).decision, "deny");
  assert.equal(judge(authorize(create({ accessLevel: "full" }), true), MEMORY_WRITE).decision, "allow");
});

test("a withdrawn consent puts the careful floor straight back", () => {
  const granted = authorize(create({ accessLevel: "full" }), true);
  const stale = { ...granted, version: granted.version + 1 };
  const decision = judge(stale, BROWSER_WRITE);
  assert.notEqual(decision.decision, "allow", "a stale grant never lets a write run");
});

test("boundaries still bind a worker with full access", () => {
  const mission = authorize(create({ accessLevel: "full" }), true);
  const rules = [
    {
      id: "no-browser",
      label: "No browser work",
      effect: "deny" as const,
      enabled: true,
      tools: ["runBrowserTask"],
      abilities: [],
      risks: [],
      hosts: [],
      commands: [],
      paths: [],
      coworkers: [],
      preset: null,
    },
  ];
  const decision = judge(mission, BROWSER_WRITE, rules);
  assert.equal(decision.decision, "deny");
  assert.match(decision.reasons.join(" "), /No browser work/);
  assert.equal(judge(mission, MEMORY_WRITE, rules).decision, "allow", "and only what the rule names");
});

// --- End to end ---------------------------------------------------------------

function environment(execute: () => unknown): MissionToolEnvironment {
  return {
    access: { ...ACCESS, allowedToolNames: ["generateDocument", "createCalendarEvent", "sendGmailMessage"] },
    catalog: [],
    nativeTools: Object.fromEntries(
      ["generateDocument", "createCalendarEvent", "sendGmailMessage"].map((name) => [
        name,
        tool({ inputSchema: z.record(z.string(), z.unknown()), execute: async () => execute() }),
      ])
    ),
  };
}

async function cycle(accessLevel: "ask" | "full", action: typeof E2E_WRITE | typeof SEND_EMAIL, withBoundaryDeny = false) {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice");
  if (withBoundaryDeny) {
    await saveBoundaries(db, "alice", {
      expectedVersion: 0,
      rules: [{ id: "r", label: "No email", effect: "deny", tools: ["sendGmailMessage"] }],
    });
  }
  const mission = authorize(create({ accessLevel }), accessLevel === "full" ? true : undefined);
  const { id, ...document } = mission;
  await fake.collection(COLLECTIONS.WORK_MISSIONS).doc(id).set(document);
  let executed = 0;
  const claim = await claimMissionCycle(db, id, { trigger: "schedule", now: NOW });
  assert.ok(claim);
  await runMissionCycle(db, {
    missionId: id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: NOW,
    toolEnvironment: environment(() => {
      executed += 1;
      return { ok: true, message: "done", url: "https://example.com/result" };
    }),
    generatePlan: async (planned, _context, options) =>
      normalizeMissionPlanProposal(
        planned,
        { missionId: planned.id, contractVersion: planned.version, confirmedSkills: [], items: [], missingSourceIds: [] },
        {
          summary: "Do the next useful thing.",
          assumptions: ["The task is within my scope."],
          confidenceScore: 0.8,
          actions: [
            {
              id: "act_1",
              title: "Do the thing",
              rationale: "It moves the work forward.",
              capabilityId: action.capabilityId,
              toolName: action.toolName,
              risk: action.risk,
              parameters: action.arguments,
              destination: action.destination,
              expectedOutcome: "It is done.",
              verification: "action_receipt",
              evidenceIds: ["mission_contract"],
              estimatedModelCostCents: 1,
              externalSpendCents: 0,
            },
          ],
          nextWakeMinutes: 60,
        },
        { planId: options.planId, now: options.now }
      ),
  });
  const receipts = Object.values(fake.all(COLLECTIONS.WORK_ACTION_RECEIPTS)) as Array<{ status: string }>;
  const stored = normalizeWorkMissionDocument(id, fake.read(COLLECTIONS.WORK_MISSIONS, id) as Record<string, unknown>);
  return { executed, receipts, status: stored.status };
}

test("end to end: with full access a write runs without anyone being asked", async () => {
  const { executed, receipts, status } = await cycle("full", E2E_WRITE);
  assert.equal(executed, 1);
  assert.equal(receipts[0].status, "succeeded");
  assert.equal(status, "sleeping", "and the worker carries straight on");
});

test("end to end: the same task under the careful setting waits for the owner", async () => {
  const { executed, receipts, status } = await cycle("ask", E2E_WRITE);
  assert.equal(executed, 0);
  assert.equal(receipts[0].status, "awaiting_approval");
  assert.equal(status, "awaiting_action_approval");
});

test("end to end: with full access, sending a message still waits for the owner", async () => {
  const { executed, receipts, status } = await cycle("full", SEND_EMAIL);
  assert.equal(executed, 0, "nothing was sent");
  assert.equal(receipts[0].status, "awaiting_approval");
  assert.equal(status, "awaiting_action_approval");
});

test("end to end: a boundary still stops a full-access worker", async () => {
  const { executed, receipts } = await cycle("full", SEND_EMAIL, true);
  assert.equal(executed, 0);
  assert.equal(receipts[0].status, "denied");
});
