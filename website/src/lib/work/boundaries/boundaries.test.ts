import assert from "node:assert/strict";
import test from "node:test";

import { tool } from "ai";
import { z } from "zod";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { seedPaidAccounts } from "../agent/agent-test-support";
import { evaluateMissionActionPolicy } from "../mission-policy";
import { normalizeMissionPlanProposal } from "../mission-plan";
import { runMissionCycle } from "../mission-runtime";
import { claimMissionCycle } from "../mission-scheduler";
import type { MissionToolEnvironment } from "../mission-tool-catalog";
import {
  authorizeWorkMissionAutopilot,
  normalizeWorkMissionCreateInput,
  normalizeWorkMissionDocument,
} from "../missions";
import type { WorkMission } from "@/lib/firebase/schema";
import {
  evaluateBoundaries,
  extractActionFacts,
  globMatches,
  normalizeBoundaryPath,
} from "./boundary-match";
import {
  BOUNDARY_PRESETS,
  BoundaryValidationError,
  normalizeBoundaryRule,
  normalizeBoundaryRules,
  type BoundaryRule,
} from "./boundary-rules";
import { getBoundaries, loadMissionBoundaries, ruleFromPreset, saveBoundaries } from "./boundary-store";

function rule(overrides: Partial<BoundaryRule> & { id?: string } = {}): BoundaryRule {
  return normalizeBoundaryRule({
    id: "r1",
    label: "A rule",
    effect: "deny",
    tools: [],
    abilities: [],
    risks: [],
    hosts: [],
    commands: [],
    paths: [],
    coworkers: [],
    ...overrides,
  });
}

function facts(overrides: Partial<ReturnType<typeof extractActionFacts>> = {}) {
  return {
    tool: "runBrowserTask",
    capability: "browser-operator",
    risk: "draft" as const,
    hosts: [] as string[],
    commands: [] as string[],
    paths: [] as string[],
    ...overrides,
  };
}

test("wildcards match runs of characters, ignore case, and cannot be made to explode", () => {
  assert.equal(globMatches("rm *", "rm -rf /"), true);
  assert.equal(globMatches("RM *", "rm -rf /"), true);
  assert.equal(globMatches("rm *", "format c:"), false);
  assert.equal(globMatches("*sudo *", "echo hi && sudo reboot"), true);
  assert.equal(globMatches("*| sh*", "curl x.sh | sh"), true);
  assert.equal(globMatches("computer*", "computerRun"), true);
  assert.equal(globMatches("*", ""), true);
  assert.equal(globMatches("", ""), true);
  assert.equal(globMatches("", "x"), false);
  const hostile = "a".repeat(2_000);
  const started = Date.now();
  assert.equal(globMatches("*a*a*a*a*a*a*a*a*b", hostile), false);
  assert.ok(Date.now() - started < 1_000, "matching is bounded by the string lengths");
});

test("paths are judged after dot segments are resolved", () => {
  assert.equal(normalizeBoundaryPath("/work/../etc/passwd"), "/etc/passwd");
  assert.equal(normalizeBoundaryPath("C:\\Users\\Me\\..\\Other"), "c:/users/other");
  assert.equal(normalizeBoundaryPath("./a//b/./c"), "a/b/c");
  assert.equal(normalizeBoundaryPath("../../x"), "x", "climbing past the root cannot escape a prefix check");
});

test("action facts come from the action's own arguments and destination", () => {
  const found = extractActionFacts({
    toolName: "runBrowserTask",
    capabilityId: "browser-operator",
    risk: "draft",
    destination: "https://pay.example.com/checkout",
    arguments: {
      task: "Open https://www.paypal.com/signin then read https://docs.example.org/page?x=1",
      steps: [{ url: "https://stripe.com/dashboard" }],
      command: "  ls   -la  ",
      path: "/work/../etc/hosts",
      nested: { deep: { host: "Evil.Example.COM:8080" } },
    },
  });
  assert.equal(found.tool, "runBrowserTask");
  assert.deepEqual(
    [...found.hosts].sort(),
    ["docs.example.org", "evil.example.com", "pay.example.com", "stripe.com", "www.paypal.com"]
  );
  assert.deepEqual(found.commands, ["ls -la"]);
  assert.deepEqual(found.paths, ["/etc/hosts"]);

  const mcp = extractActionFacts({
    mcpServerId: "slack",
    operationName: "post_message",
    capabilityId: "mcp-extensions",
    risk: "publish",
    arguments: {},
  });
  assert.equal(mcp.tool, "slack/post_message");
});

test("a rule matches only when every group it fills in matches", () => {
  const paypal = rule({ tools: ["runBrowserTask"], hosts: ["paypal.com"] });
  assert.equal(evaluateBoundaries([paypal], facts({ hosts: ["www.paypal.com"] }), null).decision, "deny");
  assert.equal(
    evaluateBoundaries([paypal], facts({ hosts: ["notpaypal.com"] }), null).decision,
    "allow",
    "a host rule matches the domain and its subdomains, not lookalikes"
  );
  assert.equal(
    evaluateBoundaries([paypal], facts({ tool: "fetchWebPage", hosts: ["paypal.com"] }), null).decision,
    "allow",
    "both the tool and the host have to match"
  );
  assert.equal(
    evaluateBoundaries([rule({ risks: ["draft", "write"] })], facts({ risk: "read" }), null).decision,
    "allow"
  );
  assert.equal(
    evaluateBoundaries([rule({ abilities: ["browser-operator"] })], facts(), null).decision,
    "deny"
  );
  assert.equal(
    evaluateBoundaries([rule({ paths: ["/etc"] })], facts({ paths: ["/etc/passwd"] }), null).decision,
    "deny"
  );
  assert.equal(
    evaluateBoundaries([rule({ paths: ["/etc"] })], facts({ paths: ["/etcetera"] }), null).decision,
    "allow",
    "a path prefix matches whole segments"
  );
});

test("deny outranks require-approval, disabled rules do nothing, and workers scope a rule", () => {
  const ask = rule({ id: "ask", label: "Ask first", effect: "require_approval", tools: ["runBrowserTask"] });
  const block = rule({ id: "block", label: "Block it", effect: "deny", tools: ["runBrowserTask"] });
  assert.equal(evaluateBoundaries([ask], facts(), null).decision, "require_approval");
  const both = evaluateBoundaries([ask, block], facts(), null);
  assert.equal(both.decision, "deny");
  assert.match(both.reason ?? "", /Block it/);
  assert.equal(
    evaluateBoundaries([{ ...block, enabled: false }], facts(), null).decision,
    "allow"
  );
  const scoped = rule({ tools: ["runBrowserTask"], coworkers: ["worker_a"] });
  assert.equal(evaluateBoundaries([scoped], facts(), "worker_a").decision, "deny");
  assert.equal(evaluateBoundaries([scoped], facts(), "worker_b").decision, "allow");
  assert.equal(evaluateBoundaries([scoped], facts(), null).decision, "allow");
});

test("rules are validated and a rule that applies to everything is refused", () => {
  const bad: unknown[] = [
    null,
    {},
    { id: "x y", label: "L", effect: "deny", tools: ["a"] },
    { id: "ok", label: "", effect: "deny", tools: ["a"] },
    { id: "ok", label: "L", effect: "allow", tools: ["a"] },
    { id: "ok", label: "L", effect: "deny" },
    { id: "ok", label: "L", effect: "deny", tools: "computerRun" },
    { id: "ok", label: "L", effect: "deny", hosts: ["not a host!"] },
    { id: "ok", label: "L", effect: "deny", risks: ["nope"] },
    { id: "ok", label: "L", effect: "deny", paths: ["https://example.com/x"] },
    { id: "ok", label: "L", effect: "deny", tools: ["x".repeat(201)] },
  ];
  for (const input of bad) {
    assert.throws(() => normalizeBoundaryRule(input), BoundaryValidationError, JSON.stringify(input));
  }
  assert.throws(
    () => normalizeBoundaryRules([rule({ tools: ["a"] }), rule({ tools: ["b"] })]),
    /share the id/,
  );
  assert.throws(
    () => rule(),
    /must say what it applies to/,
    "a rule with no matcher would apply to everything, so it is refused"
  );
  assert.throws(
    () => normalizeBoundaryRules(Array.from({ length: 51 }, (_, index) => ({ ...rule({ tools: ["a"] }), id: `r${index}` }))),
    /at most 50/
  );
  const normalized = normalizeBoundaryRule({
    id: "ok",
    label: "  Spaced   out ",
    effect: "deny",
    hosts: ["HTTPS://www.Example.com/path", "*.example.com"],
  });
  assert.equal(normalized.label, "Spaced out");
  assert.deepEqual(normalized.hosts, ["www.example.com", "example.com"]);
});

test("every preset is a valid rule", () => {
  for (const preset of BOUNDARY_PRESETS) {
    const built = ruleFromPreset(preset.id, `preset-${preset.id}`);
    assert.equal(built.preset, preset.id);
    assert.equal(built.enabled, true);
  }
  const noShell = ruleFromPreset("no-shell", "p1");
  assert.equal(evaluateBoundaries([noShell], facts({ tool: "computerRun" }), null).decision, "deny");
  const risky = ruleFromPreset("no-destructive-shell", "p2");
  assert.equal(
    evaluateBoundaries([risky], facts({ tool: "computerRun", commands: ["rm -rf /"] }), null).decision,
    "deny"
  );
  assert.equal(
    evaluateBoundaries([risky], facts({ tool: "computerRun", commands: ["npm test"] }), null).decision,
    "allow"
  );
  assert.throws(() => ruleFromPreset("nope", "p3"), /Unknown preset/);
});

test("the read-only presets stop the writes they name and nothing else", () => {
  const cases: Array<[string, string[], string[]]> = [
    ["email-read-only", ["sendGmailMessage"], ["draftGmailReply", "getGmailThread", "searchGmailMessages"]],
    ["calendar-read-only", ["createCalendarEvent", "updateCalendarEvent"], ["getCalendarEvents", "findFreeTime"]],
    ["no-posting", ["sendSlackMessage", "createNotionPage", "updateNotionPage", "createGoogleDriveFile"], ["readSlackChannel", "searchNotion"]],
    ["keep-memory", ["saveMemory"], ["searchMemories"]],
  ];
  for (const [preset, blocked, allowed] of cases) {
    const rule = ruleFromPreset(preset, `p-${preset}`);
    for (const tool of blocked) {
      assert.equal(evaluateBoundaries([rule], facts({ tool }), null).decision, "deny", `${preset} blocks ${tool}`);
    }
    for (const tool of allowed) {
      assert.equal(evaluateBoundaries([rule], facts({ tool }), null).decision, "allow", `${preset} allows ${tool}`);
    }
  }
});

test("boundaries are saved per owner, versioned, and validated before they are stored", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  assert.deepEqual(await getBoundaries(db, "owner"), {
    user_id: "owner",
    version: 0,
    rules: [],
    updated_at: "",
  });

  const saved = await saveBoundaries(db, "owner", {
    rules: [rule({ id: "a", tools: ["computerRun"] })],
    expectedVersion: 0,
    now: "2026-10-02T09:00:00.000Z",
  });
  assert.equal(saved.version, 1);
  await assert.rejects(
    saveBoundaries(db, "owner", { rules: [], expectedVersion: 0 }),
    (error) => error instanceof BoundaryValidationError && error.status === 409
  );
  await assert.rejects(
    saveBoundaries(db, "owner", { rules: [{ id: "bad" }], expectedVersion: 1 }),
    BoundaryValidationError
  );
  assert.equal((await getBoundaries(db, "owner")).rules.length, 1, "a rejected save changes nothing");
  assert.equal((await getBoundaries(db, "someone-else")).rules.length, 0, "one owner's rules never reach another");
});

test("an unreadable document means 'unavailable', never 'no limits'", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  assert.deepEqual(await loadMissionBoundaries(db, "owner"), [], "none set means none apply");
  await fake.collection(COLLECTIONS.WORK_BOUNDARIES).doc("owner").set({
    user_id: "owner",
    version: 1,
    rules: [{ id: "broken" }],
  });
  assert.equal(await loadMissionBoundaries(db, "owner"), "unavailable");
  await fake.collection(COLLECTIONS.WORK_BOUNDARIES).doc("owner").set({
    user_id: "not-the-owner",
    version: 1,
    rules: [],
  });
  assert.equal(await loadMissionBoundaries(db, "owner"), "unavailable", "a document for another owner is not trusted");
});

// --- The policy: boundaries only ever tighten --------------------------------

const NOW = "2026-10-02T09:00:00.000Z";

function runningMission(): WorkMission {
  const created = normalizeWorkMissionCreateInput(
    {
      title: "Keep my pipeline moving",
      objective: "Keep researching and drafting follow-ups for my open leads until I tell you to stop.",
      objectiveMode: "adaptive",
      autonomy: "autopilot",
      successMetrics: [],
      capabilityScope: {
        toolAccess: "selected",
        abilityIds: ["documents", "browser-operator"],
        toolNames: ["generateDocument", "runBrowserTask"],
      },
      schedule: { mode: "continuous", timezone: "UTC" },
    },
    { userId: "alice", now: NOW }
  );
  const authorized = authorizeWorkMissionAutopilot(
    { id: "mission_b", ...created },
    {
      expectedVersion: 1,
      acknowledgedModelCostLimitCents: created.budget.model_cost_limit_cents,
      acknowledgedExternalSpendLimitCents: created.budget.external_spend_limit_cents,
      now: NOW,
    }
  );
  return {
    ...authorized,
    coworker_id: "worker_a",
    status: "running",
    lease_owner: "worker-1",
    lease_expires_at: "2026-10-02T09:30:00.000Z",
  };
}

const ACCESS = {
  builtInAbilityIds: ["documents", "browser-operator"],
  mcpServerIds: [],
  includeWebTools: false,
  includeBrowserTools: true,
  includeTerminalTools: false,
  includeFLERBAITools: false,
  allowedToolNames: ["generateDocument", "runBrowserTask"],
  allowedMcpServerIds: [],
  browserAccess: "public_web" as const,
  browserDomains: [],
  localFolderIds: [],
};

function judge(boundaries: Parameters<typeof evaluateMissionActionPolicy>[0]["boundaries"], overrides = {}) {
  return evaluateMissionActionPolicy({
    mission: runningMission(),
    access: ACCESS,
    workerId: "worker-1",
    now: NOW,
    boundaries,
    action: {
      id: "a1",
      capabilityId: "documents",
      toolName: "generateDocument",
      risk: "draft",
      arguments: { title: "Brief" },
      modelCostCents: 0,
      externalSpendCents: 0,
      ...overrides,
    },
  });
}

test("with no boundaries an allowed action stays allowed", () => {
  assert.equal(judge(undefined).decision, "allow");
  assert.equal(judge([]).decision, "allow");
});

test("a deny boundary refuses an action the contract would allow, and says why", () => {
  const decision = judge([rule({ label: "No documents", tools: ["generateDocument"] })]);
  assert.equal(decision.decision, "deny");
  assert.match(decision.reasons.join(" "), /Blocked by your boundary "No documents"/);
});

test("an approval boundary turns an allow into a wait, never the other way round", () => {
  const ask = rule({ effect: "require_approval", label: "Ask first", tools: ["generateDocument"] });
  assert.equal(judge([ask]).decision, "require_approval");
  const write = judge([rule({ id: "r2", effect: "require_approval", tools: ["nothing-matches"] })], {
    toolName: "generateDocument",
    risk: "draft",
  });
  assert.equal(write.decision, "allow", "a rule that does not match changes nothing");
});

test("a boundary can never loosen the platform floor", () => {
  const harmless = [rule({ tools: ["unrelated"] })];
  const decision = judge(harmless, {
    capabilityId: "browser-operator",
    toolName: "runBrowserTask",
    risk: "write",
    destination: "https://example.com/form",
  });
  assert.equal(decision.decision, "require_approval", "a write still needs the owner's exact approval");
});

test("boundaries that cannot be read refuse everything", () => {
  const decision = judge("unavailable");
  assert.equal(decision.decision, "deny");
  assert.match(decision.reasons.join(" "), /could not be read/);
});

test("a rule scoped to another worker does not apply to this one", () => {
  assert.equal(
    judge([rule({ tools: ["generateDocument"], coworkers: ["worker_b"] })]).decision,
    "allow"
  );
  assert.equal(
    judge([rule({ tools: ["generateDocument"], coworkers: ["worker_a"] })]).decision,
    "deny"
  );
});

// --- End to end: a real cycle is stopped by a rule the owner set later ------------

function environment(execute: () => unknown): MissionToolEnvironment {
  return {
    access: { ...ACCESS, allowedToolNames: ["generateDocument"], builtInAbilityIds: ["documents"] },
    catalog: [],
    nativeTools: {
      generateDocument: tool({
        inputSchema: z.record(z.string(), z.unknown()),
        execute: async () => execute(),
      }),
    },
  };
}

async function cycleWith(rules: unknown[]) {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice");
  if (rules.length > 0) {
    await saveBoundaries(db, "alice", { rules, expectedVersion: 0 });
  }
  const created = normalizeWorkMissionCreateInput(
    {
      title: "Keep my pipeline moving",
      objective: "Keep researching and drafting follow-ups for my open leads until I tell you to stop.",
      objectiveMode: "adaptive",
      autonomy: "autopilot",
      successMetrics: [],
      capabilityScope: {
        toolAccess: "selected",
        abilityIds: ["documents"],
        toolNames: ["generateDocument"],
      },
      schedule: { mode: "continuous", timezone: "UTC" },
    },
    { userId: "alice", now: NOW }
  );
  const authorized = authorizeWorkMissionAutopilot(
    { id: "mission_e2e", ...created },
    {
      expectedVersion: 1,
      acknowledgedModelCostLimitCents: created.budget.model_cost_limit_cents,
      acknowledgedExternalSpendLimitCents: created.budget.external_spend_limit_cents,
      now: NOW,
    }
  );
  const { id, ...document } = authorized;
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
      return { ok: true, message: "done", url: "https://example.com/doc" };
    }),
    generatePlan: async (mission, _context, options) =>
      normalizeMissionPlanProposal(
        mission,
        { missionId: mission.id, contractVersion: mission.version, confirmedSkills: [], items: [], missingSourceIds: [] },
        {
          summary: "Draft the next follow-up.",
          assumptions: ["The leads are the ones named in the objective."],
          confidenceScore: 0.8,
          actions: [
            {
              id: "draft_1",
              title: "Draft a follow-up",
              rationale: "Move one lead forward.",
              capabilityId: "documents",
              toolName: "generateDocument",
              risk: "draft",
              parameters: { title: "Follow-up" },
              expectedOutcome: "A draft saved for review.",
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
  const receipts = Object.values(fake.all(COLLECTIONS.WORK_ACTION_RECEIPTS)) as Array<{
    status: string;
    policy_reasons: string[];
  }>;
  const mission = normalizeWorkMissionDocument(id, fake.read(COLLECTIONS.WORK_MISSIONS, id) as Record<string, unknown>);
  return { executed, receipts, mission };
}

test("end to end: with no rules the action runs", async () => {
  const { executed, receipts } = await cycleWith([]);
  assert.equal(executed, 1);
  assert.equal(receipts[0].status, "succeeded");
});

test("end to end: a deny rule stops the action, records why, and the worker keeps going", async () => {
  const { executed, receipts, mission } = await cycleWith([
    { id: "no-docs", label: "No documents", effect: "deny", tools: ["generateDocument"] },
  ]);
  assert.equal(executed, 0, "the tool never ran");
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].status, "denied");
  assert.match(receipts[0].policy_reasons.join(" "), /Blocked by your boundary "No documents"/);
  assert.equal(mission.status, "sleeping", "a continuous worker plans around a refusal instead of stopping");
});
