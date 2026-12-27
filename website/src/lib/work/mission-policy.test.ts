import assert from "node:assert/strict";
import test from "node:test";

import type { WorkMission } from "@/lib/firebase/schema";
import type { MissionCapabilityAccess } from "./mission-capabilities";
import { normalizeWorkMissionCreateInput } from "./missions";
import { evaluateMissionActionPolicy } from "./mission-policy";

const NOW = "2026-08-24T10:00:00.000Z";

const ACCESS: MissionCapabilityAccess = {
  builtInAbilityIds: ["web-research", "documents"],
  mcpServerIds: ["mcp_1"],
  includeWebTools: true,
  includeBrowserTools: false,
  includeTerminalTools: false,
  includeFLERBAITools: false,
  allowedToolNames: ["searchWeb", "generateDocument"],
  allowedMcpServerIds: ["mcp_1"],
  browserAccess: "allowlist",
  browserDomains: [],
  localFolderIds: [],
};

function runningMission(overrides: Partial<WorkMission> = {}): WorkMission {
  const mission = normalizeWorkMissionCreateInput(
    {
      title: "Research selected market",
      objective:
        "Research selected public market sources and create a private evidence-backed report.",
      successMetrics: [
        {
          id: "report",
          label: "Verified report",
          target: 1,
          unit: "report",
          verification: "artifact",
        },
      ],
      capabilityScope: {
        abilityIds: ["web-research", "documents", "mcp-extensions"],
        toolNames: ["searchWeb", "generateDocument"],
        mcpServerIds: ["mcp_1"],
      },
    },
    { userId: "user_123", now: NOW }
  );

  return {
    id: "mission_1",
    ...mission,
    status: "running",
    approved_plan_version: 1,
    lease_owner: "worker_1",
    lease_expires_at: "2026-08-24T10:10:00.000Z",
    ...overrides,
  };
}

test("mission policy automatically allows only scoped low-risk actions", () => {
  const decision = evaluateMissionActionPolicy({
    mission: runningMission(),
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: {
      id: "action_1",
      capabilityId: "web-research",
      toolName: "searchWeb",
      risk: "read",
      arguments: { query: "product engineering consulting 2026" },
      modelCostCents: 2,
      externalSpendCents: 0,
    },
  });

  assert.equal(decision.decision, "allow");
  assert.equal(decision.action.risk, "read");
  assert.match(decision.actionDigest, /^[a-f0-9]{64}$/);
});

test("mission policy denies unscoped tools, stale leases, and paused missions", () => {
  const base = {
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: {
      id: "action_1",
      capabilityId: "web-research",
      toolName: "getRevenue",
      risk: "read",
      arguments: {},
      modelCostCents: 0,
      externalSpendCents: 0,
    },
  } as const;

  assert.equal(
    evaluateMissionActionPolicy({ mission: runningMission(), ...base }).decision,
    "deny"
  );
  assert.equal(
    evaluateMissionActionPolicy({
      mission: runningMission({ lease_owner: "other_worker" }),
      ...base,
      action: { ...base.action, toolName: "searchWeb" },
    }).decision,
    "deny"
  );
  assert.equal(
    evaluateMissionActionPolicy({
      mission: runningMission({ status: "paused" }),
      ...base,
      action: { ...base.action, toolName: "searchWeb" },
    }).decision,
    "deny"
  );
});

test("mission policy requires approval for writes and financial actions", () => {
  const write = evaluateMissionActionPolicy({
    mission: runningMission(),
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: {
      id: "action_write",
      capabilityId: "documents",
      toolName: "generateDocument",
      risk: "write",
      destination: "private mission artifacts",
      arguments: { title: "Opportunity report" },
      modelCostCents: 3,
      externalSpendCents: 0,
    },
  });
  const financial = evaluateMissionActionPolicy({
    mission: runningMission({
      budget: {
        ...runningMission().budget,
        external_spend_limit_cents: 5_000,
      },
    }),
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: {
      id: "action_financial",
      capabilityId: "mcp-extensions",
      mcpServerId: "mcp_1",
      operationName: "createInvoice",
      risk: "financial",
      riskSource: "connector_manifest",
      destination: "provider_invoice_1",
      arguments: { amount: 25, currency: "USD" },
      modelCostCents: 0,
      externalSpendCents: 2_500,
    },
  });

  assert.equal(write.decision, "require_approval");
  assert.equal(financial.decision, "require_approval");
});

test("mission policy allows public browser destinations by opt-in and blocks private networks", () => {
  const browserAccess: MissionCapabilityAccess = {
    ...ACCESS,
    builtInAbilityIds: [...ACCESS.builtInAbilityIds, "browser-operator"],
    includeBrowserTools: true,
    allowedToolNames: [...ACCESS.allowedToolNames, "runBrowserTask"],
    browserAccess: "public_web",
  };
  const action = {
    id: "action_browser",
    capabilityId: "browser-operator",
    toolName: "runBrowserTask",
    risk: "write" as const,
    destination: "https://example.com/",
    arguments: { task: "Inspect the public product page." },
    modelCostCents: 1,
    externalSpendCents: 0,
  };

  assert.equal(
    evaluateMissionActionPolicy({
      mission: runningMission(),
      access: browserAccess,
      workerId: "worker_1",
      now: NOW,
      action,
    }).decision,
    "require_approval"
  );
  const blocked = evaluateMissionActionPolicy({
    mission: runningMission(),
    access: browserAccess,
    workerId: "worker_1",
    now: NOW,
    action: { ...action, destination: "http://127.0.0.1/admin" },
  });
  assert.equal(blocked.decision, "deny");
  assert.match(blocked.reasons.join(" "), /private-network|local/i);
});

test("mission policy denies mandatory risks and exhausted budgets", () => {
  const destructive = evaluateMissionActionPolicy({
    mission: runningMission(),
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: {
      id: "action_delete",
      capabilityId: "mcp-extensions",
      mcpServerId: "mcp_1",
      operationName: "deleteRecord",
      risk: "destructive",
      riskSource: "connector_manifest",
      arguments: { recordId: "record_1" },
      modelCostCents: 0,
      externalSpendCents: 0,
    },
  });
  const exhausted = evaluateMissionActionPolicy({
    mission: runningMission({
      usage: {
        ...runningMission().usage,
        actions: runningMission().budget.max_total_actions,
      },
    }),
    access: ACCESS,
    workerId: "worker_1",
    now: NOW,
    action: {
      id: "action_read",
      capabilityId: "web-research",
      toolName: "searchWeb",
      risk: "read",
      arguments: { query: "test" },
      modelCostCents: 0,
      externalSpendCents: 0,
    },
  });

  assert.equal(destructive.decision, "deny");
  assert.match(destructive.reasons.join(" "), /denies risk/i);
  assert.equal(exhausted.decision, "deny");
  assert.match(exhausted.reasons.join(" "), /action budget/i);
});
