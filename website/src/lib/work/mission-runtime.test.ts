import assert from "node:assert/strict";
import test from "node:test";

import type { Firestore } from "firebase-admin/firestore";
import { tool } from "ai";
import { z } from "zod";

import { seedPaidAccounts } from "./agent/agent-test-support";
import { approveMissionActionRequest, normalizeMissionActionRequest } from "./mission-approval";
import { normalizeMissionPlanProposal } from "./mission-plan";
import { getMissionPlanDocumentId } from "./mission-plan-store";
import { runMissionCycle } from "./mission-runtime";
import { claimMissionCycle } from "./mission-scheduler";
import { missionKillSwitchDocumentId } from "./mission-kill-switch";
import { normalizeWorkMissionCreateInput } from "./missions";
import type { MissionToolEnvironment } from "./mission-tool-catalog";

type StoredDocument = Record<string, unknown>;
class Snapshot {
  constructor(readonly id: string, private value?: StoredDocument) {}
  get exists() { return Boolean(this.value); }
  data() { return this.value ? structuredClone(this.value) : undefined; }
}
class Reference {
  constructor(readonly id: string, private docs: Map<string, StoredDocument>) {}
  async get() { return new Snapshot(this.id, this.docs.get(this.id)); }
  async set(value: StoredDocument, options?: { merge?: boolean }) {
    const current = this.docs.get(this.id) ?? {};
    this.docs.set(this.id, structuredClone(options?.merge ? { ...current, ...value } : value));
  }
}
class Collection {
  constructor(private docs: Map<string, StoredDocument>, private nextId: () => string) {}
  doc(id?: string) { return new Reference(id ?? this.nextId(), this.docs); }
}
class Transaction {
  async get(reference: Reference) { return reference.get(); }
  set(reference: Reference, value: StoredDocument, options?: { merge?: boolean }) {
    return reference.set(value, options);
  }
}
class FakeFirestore {
  private counter = 0;
  private collections = new Map<string, Map<string, StoredDocument>>();
  collection(name: string) {
    let docs = this.collections.get(name);
    if (!docs) { docs = new Map(); this.collections.set(name, docs); }
    return new Collection(docs, () => `doc_${++this.counter}`);
  }
  async runTransaction<T>(handler: (transaction: Transaction) => Promise<T>) {
    return handler(new Transaction());
  }
  async read(collection: string, id: string) {
    return this.collection(collection).doc(id).get();
  }
  asFirestore() { return this as unknown as Firestore; }
}

async function setup() {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const base = normalizeWorkMissionCreateInput(
    {
      title: "Opportunity Scout",
      objective: "Find legitimate public consulting opportunities using bounded web research.",
      successMetrics: [{
        id: "opportunities",
        label: "Qualified opportunities",
        target: 5,
        unit: "opportunities",
        verification: "artifact",
      }],
      capabilityScope: { abilityIds: ["web-research"], toolNames: ["searchWeb"] },
      schedule: { mode: "interval", intervalMinutes: 60, timezone: "UTC" },
    },
    { userId: "alice", now: "2026-08-24T10:00:00.000Z" }
  );
  const mission = {
    id: "mission_1",
    ...base,
    status: "active" as const,
    approved_plan_version: 1,
    next_wake_at: "2026-08-24T10:05:00.000Z",
  };
  const plan = {
    ...normalizeMissionPlanProposal(
      mission,
      {
        missionId: mission.id,
        contractVersion: 1,
        confirmedSkills: [],
        items: [],
        missingSourceIds: [],
      },
      {
        summary: "Search a bounded set of public sources for relevant opportunities.",
        assumptions: ["Public research only."],
        confidenceScore: 0.8,
        actions: [{
          id: "search_opportunities",
          title: "Search opportunities",
          rationale: "Find relevant public opportunity listings and requests.",
          capabilityId: "web-research",
          toolName: "searchWeb",
          risk: "read",
          parameters: { query: "product strategy consulting opportunities", searchType: "general", limit: 5 },
          expectedOutcome: "A sourced shortlist of public opportunities.",
          verification: "artifact",
          evidenceIds: ["mission_contract"],
          estimatedModelCostCents: 1,
          externalSpendCents: 0,
        }],
        nextWakeMinutes: 60,
      },
      { planId: getMissionPlanDocumentId(mission.id, 1), now: "2026-08-24T10:01:00.000Z" }
    ),
    status: "approved" as const,
    approved_at: "2026-08-24T10:02:00.000Z",
    approved_by_user_id: "alice",
  };
  const { id: _missionId, ...missionDocument } = mission;
  const { id: _planId, ...planDocument } = plan;
  await fake.collection("work_missions").doc(mission.id).set(missionDocument);
  await fake.collection("work_mission_cycles").doc(plan.id).set(planDocument);
  const claim = await claimMissionCycle(db, mission.id, {
    trigger: "schedule",
    now: "2026-08-24T10:05:00.000Z",
  });
  assert.ok(claim);
  return { fake, db, claim };
}

test("read-only cycle writes evidence, estimated progress, and a next wake without verified-income claims", async () => {
  const { fake, db, claim } = await setup();
  let searches = 0;
  let clockTicks = 0;
  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:05:10.000Z",
    clock: () =>
      new Date(
        new Date("2026-08-24T10:05:10.000Z").getTime() +
          ++clockTicks * 30_000
      ),
    search: async (query, limit, searchType) => {
      searches += 1;
      return {
        ok: true,
        message: "Found two results.",
        query,
        effectiveQuery: query,
        searchType,
        searchedAt: "2026-08-24T10:05:11.000Z",
        results: [
          { title: "Opportunity A", url: "https://example.com/a", snippet: "Public request A", source: "example.com", rank: 1 },
          { title: "Opportunity B", url: "https://example.org/b", snippet: "Public request B", source: "example.org", rank: 2 },
        ].slice(0, limit),
      };
    },
  });

  assert.equal(result.cycle.status, "completed");
  assert.match(result.cycle.summary ?? "", /Search opportunities: Found two results\./);
  assert.match(result.cycle.summary ?? "", /verification is still separate/);
  assert.equal(result.mission.status, "sleeping");
  assert.equal(result.mission.lease_owner, null);
  assert.equal(result.mission.usage.actions, 1);
  assert.equal(result.mission.usage.model_cost_cents, 1);
  assert.equal(result.mission.usage.runtime_minutes, 1.5);
  assert.equal(result.mission.success_metrics[0]?.estimated_value, 2);
  assert.equal(result.mission.success_metrics[0]?.verified_value, 0);
  assert.equal(result.mission.next_wake_at, "2026-08-24T11:06:40.000Z");
  assert.ok(result.cycle.artifact_id);
  assert.equal(searches, 1);

  const duplicate = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    search: async () => {
      searches += 1;
      throw new Error("must not run twice");
    },
  });
  assert.equal(duplicate.cycle.status, "completed");
  assert.equal(searches, 1);

  const receiptId = result.cycle.receipt_ids[0];
  assert.ok(receiptId);
  const receipt = await fake.read("work_action_receipts", receiptId);
  assert.equal(receipt.data()?.status, "succeeded");
  assert.equal(Array.isArray(receipt.data()?.evidence), true);
});

test("cycle fails closed when the mission lease was revoked before execution", async () => {
  const { fake, db, claim } = await setup();
  await fake.collection("work_missions").doc(claim.mission.id).set(
    { status: "paused", lease_owner: null, lease_expires_at: null },
    { merge: true }
  );
  let searched = false;
  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    search: async () => {
      searched = true;
      throw new Error("must not execute");
    },
  });

  assert.equal(result.cycle.status, "skipped");
  assert.equal(searched, false);
});

test("cycle policy uses the current clock and stops when its lease expires", async () => {
  const { db, claim } = await setup();
  let searched = false;
  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:05:10.000Z",
    clock: () => new Date("2026-08-24T10:10:01.000Z"),
    search: async () => {
      searched = true;
      throw new Error("must not execute after lease expiry");
    },
  });

  assert.equal(searched, false);
  assert.equal(result.cycle.status, "failed");
  assert.equal(result.mission.status, "paused");
  assert.match(result.mission.last_error ?? "", /policy denied/i);
});

test("a second delivery cannot enter an already running cycle", async () => {
  const { fake, db, claim } = await setup();
  await fake.collection("work_mission_cycles").doc(claim.cycle.id).set(
    {
      status: "running",
      started_at: "2026-08-24T10:05:10.000Z",
      updated_at: "2026-08-24T10:05:10.000Z",
    },
    { merge: true }
  );
  let searched = false;

  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:05:20.000Z",
    search: async () => {
      searched = true;
      throw new Error("duplicate delivery must not execute");
    },
  });

  assert.equal(searched, false);
  assert.equal(result.cycle.status, "running");
});

test("a manual mission remains active without a scheduled wake after a cycle", async () => {
  const { fake, db, claim } = await setup();
  await fake.collection("work_missions").doc(claim.mission.id).set(
    {
      schedule: {
        mode: "manual",
        interval_minutes: null,
        timezone: "UTC",
      },
      next_wake_at: null,
    },
    { merge: true }
  );

  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:05:10.000Z",
    search: async (query, _limit, searchType) => ({
      ok: true,
      message: "Found one result.",
      query,
      effectiveQuery: query,
      searchType,
      searchedAt: "2026-08-24T10:05:11.000Z",
      results: [
        {
          title: "Opportunity",
          url: "https://example.com/opportunity",
          snippet: "Public opportunity",
          source: "example.com",
          rank: 1,
        },
      ],
    }),
  });

  assert.equal(result.mission.status, "active");
  assert.equal(result.mission.next_wake_at, null);
});

test("a thrown search failure is recorded and releases the mission lease", async () => {
  const { fake, db, claim } = await setup();
  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:05:10.000Z",
    search: async () => {
      throw new Error("provider connection failed");
    },
  });

  assert.equal(result.cycle.status, "failed");
  assert.equal(result.mission.status, "sleeping");
  assert.equal(result.mission.lease_owner, null);
  assert.equal(result.mission.next_wake_at, "2026-08-24T12:05:10.000Z");
  assert.equal(result.mission.usage.actions, 1);
  assert.equal(result.mission.usage.model_cost_cents, 1);
  const receiptId = result.cycle.receipt_ids[0];
  assert.ok(receiptId);
  assert.equal(
    (await fake.read("work_action_receipts", receiptId)).data()?.status,
    "failed"
  );
});

async function setupToolMission(input: {
  capabilityId: string;
  toolName: string;
  risk: "read" | "draft" | "write" | "publish";
  parameters: Record<string, unknown>;
  destination?: string;
}) {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const base = normalizeWorkMissionCreateInput(
    {
      title: "Operate with a Rearvy tool",
      objective:
        "Use the selected Rearvy tool to complete a concrete step and retain a durable action receipt.",
      objectiveMode: "adaptive",
      successMetrics: [],
      capabilityScope: {
        abilityIds: [input.capabilityId],
        toolNames: [input.toolName],
      },
    },
    { userId: "alice", now: "2026-08-24T10:00:00.000Z" }
  );
  const mission = {
    id: "mission_tool",
    ...base,
    status: "active" as const,
    approved_plan_version: 1,
  };
  const plan = {
    ...normalizeMissionPlanProposal(
      mission,
      {
        missionId: mission.id,
        contractVersion: 1,
        confirmedSkills: [],
        items: [],
        missingSourceIds: [],
      },
      {
        summary: "Use the selected Rearvy capability for one bounded mission step.",
        assumptions: ["The selected tool is currently available."],
        confidenceScore: 0.85,
        actions: [
          {
            id: "tool_action",
            title: "Run selected tool",
            rationale: "Complete the next bounded mission step with a durable receipt.",
            capabilityId: input.capabilityId,
            toolName: input.toolName,
            risk: input.risk,
            parameters: input.parameters,
            destination: input.destination,
            expectedOutcome: "A real tool result retained in the mission artifact.",
            verification: "action_receipt",
            evidenceIds: ["mission_contract"],
            estimatedModelCostCents: 1,
            externalSpendCents: 0,
          },
        ],
        nextWakeMinutes: 60,
      },
      {
        planId: getMissionPlanDocumentId(mission.id, 1),
        now: "2026-08-24T10:01:00.000Z",
      }
    ),
    status: "approved" as const,
    approved_at: "2026-08-24T10:02:00.000Z",
    approved_by_user_id: "alice",
  };
  const { id: _missionId, ...missionDocument } = mission;
  const { id: _planId, ...planDocument } = plan;
  await fake.collection("work_missions").doc(mission.id).set(missionDocument);
  await fake.collection("work_mission_cycles").doc(plan.id).set(planDocument);
  const claim = await claimMissionCycle(db, mission.id, {
    trigger: "manual",
    now: "2026-08-24T10:05:00.000Z",
  });
  assert.ok(claim);
  return { fake, db, claim };
}

function toolEnvironment(
  capabilityId: string,
  toolName: string,
  execute: (input: Record<string, unknown>) => unknown
): MissionToolEnvironment {
  return {
    access: {
      builtInAbilityIds: [capabilityId],
      mcpServerIds: [],
      includeWebTools: false,
      includeBrowserTools: false,
      includeTerminalTools: false,
      includeFLERBAITools: false,
      allowedToolNames: [toolName],
      allowedMcpServerIds: [],
      browserAccess: "allowlist",
      browserDomains: [],
      localFolderIds: [],
    },
    catalog: [],
    nativeTools: {
      [toolName]: tool({
        inputSchema: z.record(z.string(), z.unknown()),
        execute: async (parameters) => execute(parameters),
      }),
    },
  };
}

test("a legacy collections plan with empty inputs fails before execution and reports a readable summary", async () => {
  const { fake, db, claim } = await setupToolMission({
    capabilityId: "business-data",
    toolName: "getCollectionsOverview",
    risk: "read",
    parameters: {},
  });
  let executed = false;
  const environment = toolEnvironment("business-data", "getCollectionsOverview", () => ({}));
  environment.nativeTools.getCollectionsOverview = tool({
    inputSchema: z.object({ periodStart: z.string(), periodEnd: z.string() }),
    execute: async () => { executed = true; return { ok: true }; },
  });
  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:05:10.000Z",
    toolEnvironment: environment,
  });
  assert.equal(executed, false);
  assert.equal(result.cycle.status, "failed");
  assert.match(result.cycle.summary!, /missing or invalid details/);
  assert.ok(!result.cycle.summary!.endsWith(".."));
  assert.ok(!/Type validation|invalid_type|periodStart/.test(result.cycle.summary!));
  const receipt = await fake.read("work_action_receipts", result.cycle.receipt_ids[0]!);
  assert.match(String(receipt.data()?.error), /Tool input validation failed/);
});

test("a scoped private-draft tool executes generically and records its real output", async () => {
  const { fake, db, claim } = await setupToolMission({
    capabilityId: "documents",
    toolName: "generateDocument",
    risk: "draft",
    parameters: { title: "Mission brief" },
  });
  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:05:10.000Z",
    toolEnvironment: toolEnvironment(
      "documents",
      "generateDocument",
      (parameters) => ({
        ok: true,
        message: `Created ${String(parameters.title)}.`,
        url: "https://example.com/private/mission-brief.pdf",
      })
    ),
  });

  assert.equal(result.cycle.status, "completed");
  assert.equal(result.mission.status, "active");
  assert.equal(result.mission.success_metrics.length, 0);
  assert.ok(result.cycle.artifact_id);
  const receipt = await fake.read(
    "work_action_receipts",
    result.cycle.receipt_ids[0]!
  );
  assert.equal(receipt.data()?.risk, "draft");
  assert.equal(receipt.data()?.status, "succeeded");
});

test("a publish action pauses for exact approval, then resumes and consumes it once", async () => {
  const { fake, db, claim } = await setupToolMission({
    capabilityId: "commerce-ops",
    toolName: "sendSlackMessage",
    risk: "publish",
    parameters: { channel: "ops", message: "Mission update" },
    destination: "Slack channel #ops",
  });
  let published = 0;
  const environment = toolEnvironment(
    "commerce-ops",
    "sendSlackMessage",
    () => {
      published += 1;
      return { ok: true, message: "Slack message sent." };
    }
  );
  const paused = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:05:10.000Z",
    toolEnvironment: environment,
  });

  assert.equal(paused.mission.status, "awaiting_action_approval");
  assert.equal(paused.cycle.status, "awaiting_action_approval");
  assert.equal(published, 0);
  assert.ok(paused.cycle.approval_request_id);
  const requestSnapshot = await fake.read(
    "work_action_requests",
    paused.cycle.approval_request_id!
  );
  const pending = normalizeMissionActionRequest(
    requestSnapshot.id,
    requestSnapshot.data()
  );
  const approved = approveMissionActionRequest(
    pending,
    "alice",
    "2026-08-24T10:06:00.000Z"
  );
  const { id: _requestId, ...approvedDocument } = approved;
  await fake
    .collection("work_action_requests")
    .doc(approved.id)
    .set(approvedDocument);

  const resumed = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:06:10.000Z",
    resumeActionRequestId: approved.id,
    toolEnvironment: environment,
  });

  assert.equal(resumed.cycle.status, "completed");
  assert.equal(published, 1);
  assert.equal(
    normalizeMissionActionRequest(
      approved.id,
      (await fake.read("work_action_requests", approved.id)).data()
    ).status,
    "consumed"
  );
});

test("resuming an approval does not repeat earlier safe actions or charge them twice", async () => {
  const { fake, db, claim } = await setupToolMission({
    capabilityId: "commerce-ops",
    toolName: "sendSlackMessage",
    risk: "publish",
    parameters: { channel: "ops", message: "Mission update" },
    destination: "Slack channel #ops",
  });
  const planSnapshot = await fake.read(
    "work_mission_cycles",
    claim.cycle.plan_id
  );
  const storedPlan = planSnapshot.data();
  const [publishAction] = (storedPlan?.actions ?? []) as Array<
    Record<string, unknown>
  >;
  assert.ok(publishAction);
  const draftAction = {
    ...publishAction,
    id: "draft_message",
    title: "Draft mission update",
    rationale: "Prepare the update before any external publication.",
    tool_name: "draftGmailReply",
    risk: "draft",
    parameters: { threadId: "thread_1", body: "Mission update" },
    destination: null,
    expected_outcome: "A private draft retained for the mission.",
  };
  await fake
    .collection("work_mission_cycles")
    .doc(claim.cycle.plan_id)
    .set({ actions: [draftAction, publishAction] }, { merge: true });
  await fake
    .collection("work_mission_cycles")
    .doc(claim.cycle.id)
    .set({ action_ids: ["draft_message", "tool_action"] }, { merge: true });
  await fake
    .collection("work_missions")
    .doc(claim.mission.id)
    .set(
      {
        capability_scope: {
          ...claim.mission.capability_scope,
          tool_names: ["draftGmailReply", "sendSlackMessage"],
        },
      },
      { merge: true }
    );

  let drafted = 0;
  let published = 0;
  const environment: MissionToolEnvironment = {
    access: {
      ...toolEnvironment("commerce-ops", "sendSlackMessage", () => null).access,
      allowedToolNames: ["draftGmailReply", "sendSlackMessage"],
    },
    catalog: [],
    nativeTools: {
      draftGmailReply: tool({
        inputSchema: z.record(z.string(), z.unknown()),
        execute: async () => {
          drafted += 1;
          return { ok: true, message: "Draft saved." };
        },
      }),
      sendSlackMessage: tool({
        inputSchema: z.record(z.string(), z.unknown()),
        execute: async () => {
          published += 1;
          return { ok: true, message: "Slack message sent." };
        },
      }),
    },
  };

  const paused = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:05:10.000Z",
    toolEnvironment: environment,
  });
  assert.equal(paused.cycle.status, "awaiting_action_approval");
  assert.equal(drafted, 1);
  assert.equal(published, 0);
  assert.equal(paused.cycle.receipt_ids.length, 2);

  const approvalId = paused.cycle.approval_request_id;
  assert.ok(approvalId);
  const pending = normalizeMissionActionRequest(
    approvalId,
    (await fake.read("work_action_requests", approvalId)).data()
  );
  const approved = approveMissionActionRequest(
    pending,
    "alice",
    "2026-08-24T10:06:00.000Z"
  );
  const { id: _approvedId, ...approvedDocument } = approved;
  await fake
    .collection("work_action_requests")
    .doc(approved.id)
    .set(approvedDocument);

  const resumed = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:06:10.000Z",
    resumeActionRequestId: approved.id,
    toolEnvironment: environment,
  });
  assert.equal(resumed.cycle.status, "completed");
  assert.equal(drafted, 1);
  assert.equal(published, 1);
  assert.deepEqual(resumed.cycle.receipt_ids, paused.cycle.receipt_ids);
  assert.equal(resumed.mission.usage.actions, 2);
  assert.equal(resumed.mission.usage.model_cost_cents, 2);
});

test("a kill switch raised mid-cycle stops the actions that have not run yet", async () => {
  const { fake, db, claim } = await setupToolMission({
    capabilityId: "commerce-ops",
    toolName: "draftGmailReply",
    risk: "draft",
    parameters: { threadId: "thread_1", body: "First" },
  });

  // Two low-risk actions, so both would otherwise run in this one cycle.
  const planSnapshot = await fake.read("work_mission_cycles", claim.cycle.plan_id);
  const storedPlan = planSnapshot.data();
  const [firstAction] = (storedPlan?.actions ?? []) as Array<Record<string, unknown>>;
  assert.ok(firstAction);
  const secondAction = {
    ...firstAction,
    id: "second_action",
    title: "Second draft",
    parameters: { threadId: "thread_2", body: "Second" },
  };
  await fake
    .collection("work_mission_cycles")
    .doc(claim.cycle.plan_id)
    .set({ actions: [firstAction, secondAction] }, { merge: true });
  await fake
    .collection("work_mission_cycles")
    .doc(claim.cycle.id)
    .set({ action_ids: ["tool_action", "second_action"] }, { merge: true });

  let executions = 0;
  const environment: MissionToolEnvironment = {
    ...toolEnvironment("commerce-ops", "draftGmailReply", () => null),
    nativeTools: {
      draftGmailReply: tool({
        inputSchema: z.record(z.string(), z.unknown()),
        execute: async () => {
          executions += 1;
          // An operator halts the mission while this cycle is still running.
          await fake
            .collection("work_mission_kill_switches")
            .doc(missionKillSwitchDocumentId("user", "alice"))
            .set({
              scope: "user",
              target_id: "alice",
              active: true,
              reason: "Operator stopped the mission mid-cycle.",
              created_by: "operator_1",
              created_at: "2026-08-24T10:05:11.000Z",
              updated_at: "2026-08-24T10:05:11.000Z",
              expires_at: null,
            });
          return { ok: true, message: "Action done." };
        },
      }),
    },
  };

  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-24T10:05:10.000Z",
    toolEnvironment: environment,
  });

  assert.equal(executions, 1, "the queued action must not run after the operator stop");
  assert.equal(result.mission.usage.actions, 1, "only the finished action is charged");
});
