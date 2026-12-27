import assert from "node:assert/strict";
import test from "node:test";

import type { Firestore } from "firebase-admin/firestore";
import { tool } from "ai";
import { z } from "zod";

import { seedPaidAccounts } from "./agent/agent-test-support";
import {
  approveMissionActionRequest,
  normalizeMissionActionRequest,
} from "./mission-approval";
import { missionKillSwitchDocumentId } from "./mission-kill-switch";
import { normalizeMissionPlanProposal } from "./mission-plan";
import { getMissionPlanDocumentId } from "./mission-plan-store";
import {
  normalizeMissionActionReceipt,
  normalizeMissionCycle,
} from "./mission-runtime-contracts";
import {
  reconcileMissionExternalAction,
  runMissionCycle,
} from "./mission-runtime";
import {
  claimMissionCycle,
  recoverExpiredMissionCycle,
} from "./mission-scheduler";
import {
  normalizeWorkMissionCreateInput,
  transitionWorkMission,
} from "./missions";
import type { MissionToolEnvironment } from "./mission-tool-catalog";

/**
 * End-to-end lifecycle coverage for the autonomous mission engine.
 *
 * These drive the real scheduler, runtime, policy, approval, executor, and
 * evaluator against an in-memory Firestore — every module a production cycle
 * touches, in the order it touches them. They prove the sequence: create,
 * scope, plan review, activation, execution, receipts, approval, external
 * dispatch and reconciliation, crash recovery, operator stop, and tenant
 * isolation.
 */
type StoredDocument = Record<string, unknown>;

class Snapshot {
  constructor(readonly id: string, private value?: StoredDocument) {}
  get exists() {
    return Boolean(this.value);
  }
  data() {
    return this.value ? structuredClone(this.value) : undefined;
  }
}

class Reference {
  constructor(readonly id: string, private docs: Map<string, StoredDocument>) {}
  async get() {
    return new Snapshot(this.id, this.docs.get(this.id));
  }
  async set(value: StoredDocument, options?: { merge?: boolean }) {
    const current = this.docs.get(this.id) ?? {};
    this.docs.set(
      this.id,
      structuredClone(options?.merge ? { ...current, ...value } : value)
    );
  }
}

class Collection {
  constructor(private docs: Map<string, StoredDocument>, private nextId: () => string) {}
  doc(id?: string) {
    return new Reference(id ?? this.nextId(), this.docs);
  }
}

class Transaction {
  async get(reference: Reference) {
    return reference.get();
  }
  set(reference: Reference, value: StoredDocument, options?: { merge?: boolean }) {
    return reference.set(value, options);
  }
}

class FakeFirestore {
  private counter = 0;
  private collections = new Map<string, Map<string, StoredDocument>>();
  collection(name: string) {
    let docs = this.collections.get(name);
    if (!docs) {
      docs = new Map();
      this.collections.set(name, docs);
    }
    return new Collection(docs, () => `doc_${++this.counter}`);
  }
  async runTransaction<T>(handler: (transaction: Transaction) => Promise<T>) {
    return handler(new Transaction());
  }
  async read(collection: string, id: string) {
    return this.collection(collection).doc(id).get();
  }
  async merge(collection: string, id: string, value: StoredDocument) {
    await this.collection(collection).doc(id).set(value, { merge: true });
  }
  asFirestore() {
    return this as unknown as Firestore;
  }
}

const OWNER = "alice";
const INTRUDER = "mallory";
const T0 = "2026-08-28T09:00:00.000Z";

type ActionSpec = {
  id: string;
  toolName: string;
  capabilityId: string;
  risk: "read" | "draft" | "write";
  parameters: Record<string, unknown>;
  destination?: string;
};

function environment(
  toolNames: string[],
  execute: Record<string, (input: Record<string, unknown>) => unknown> = {},
  abilityIds: string[] = ["documents", "browser-operator"]
): MissionToolEnvironment {
  return {
    access: {
      builtInAbilityIds: abilityIds,
      mcpServerIds: [],
      includeWebTools: false,
      includeBrowserTools: true,
      includeTerminalTools: true,
      includeFLERBAITools: false,
      allowedToolNames: toolNames,
      allowedMcpServerIds: [],
      browserAccess: "allowlist",
      browserDomains: [],
      localFolderIds: ["folder_mission_drafts"],
    },
    catalog: [],
    nativeTools: Object.fromEntries(
      Object.entries(execute).map(([name, handler]) => [
        name,
        tool({
          inputSchema: z.record(z.string(), z.unknown()),
          execute: async (parameters) => handler(parameters),
        }),
      ])
    ),
  };
}

/**
 * Creates a mission, generates and approves its plan, and activates it — the
 * full setup a user performs before an agent may do anything.
 */
async function createAndActivateMission(
  fake: FakeFirestore,
  actions: ActionSpec[],
  overrides: { abilityIds?: string[]; toolNames?: string[] } = {}
) {
  const base = normalizeWorkMissionCreateInput(
    {
      title: "Prepare a private brief",
      objective:
        "Draft a private brief from the selected sources and keep an evidence trail for review.",
      objectiveMode: "adaptive",
      successMetrics: [],
      capabilityScope: {
        abilityIds: overrides.abilityIds ?? ["documents", "browser-operator"],
        toolNames: overrides.toolNames ?? actions.map((action) => action.toolName),
        localFolderIds: ["folder_mission_drafts"],
      },
    },
    { userId: OWNER, now: T0 }
  );

  const draft = { id: "mission_e2e", ...base };
  assert.equal(draft.status, "draft", "a new mission starts as a draft");
  assert.equal(
    draft.approved_plan_version,
    null,
    "a draft has no approved plan and therefore no authority"
  );

  const plan = {
    ...normalizeMissionPlanProposal(
      draft,
      {
        missionId: draft.id,
        contractVersion: 1,
        confirmedSkills: [],
        items: [],
        missingSourceIds: [],
      },
      {
        summary: "Complete the bounded steps needed for the private brief.",
        assumptions: ["Only the selected sources are used."],
        confidenceScore: 0.82,
        actions: actions.map((action) => ({
          id: action.id,
          title: `Run ${action.toolName}`,
          rationale: "Advance the mission by one bounded, reviewable step.",
          capabilityId: action.capabilityId,
          toolName: action.toolName,
          risk: action.risk,
          parameters: action.parameters,
          destination: action.destination,
          expectedOutcome: "A durable receipt describing what actually happened.",
          verification: "action_receipt",
          evidenceIds: ["mission_contract"],
          estimatedModelCostCents: 1,
          externalSpendCents: 0,
        })),
        nextWakeMinutes: 60,
      },
      { planId: getMissionPlanDocumentId(draft.id, 1), now: T0 }
    ),
  };
  assert.equal(
    plan.status,
    "awaiting_approval",
    "a generated plan waits for review and never self-approves"
  );

  const approvedPlan = {
    ...plan,
    status: "approved" as const,
    approved_at: T0,
    approved_by_user_id: OWNER,
  };
  // Approving the plan is what grants authority: the transition to `active`
  // is refused until the contract has an approved plan of the same version.
  const reviewed = {
    ...draft,
    status: "awaiting_plan_approval" as const,
    approved_plan_version: 1,
  };
  assert.throws(
    () => transitionWorkMission({ ...reviewed, approved_plan_version: null }, "active", T0),
    /does not have an approved plan/,
    "a mission cannot activate without an approved plan"
  );
  const mission = { ...reviewed, ...transitionWorkMission(reviewed, "active", T0) };

  const { id: _missionId, ...missionDocument } = mission;
  const { id: _planId, ...planDocument } = approvedPlan;
  await fake.collection("work_missions").doc(mission.id).set(missionDocument);
  await fake
    .collection("work_mission_cycles")
    .doc(approvedPlan.id)
    .set(planDocument);
  return { missionId: mission.id, planId: approvedPlan.id };
}

test("a mission runs a full read cycle and records verifiable evidence", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  let executed = 0;
  const { missionId } = await createAndActivateMission(fake, [
    {
      id: "draft_brief",
      toolName: "generateDocument",
      capabilityId: "documents",
      risk: "draft",
      parameters: { title: "Private brief", body: "Findings so far." },
    },
  ]);

  const claim = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    now: "2026-08-28T09:05:00.000Z",
  });
  assert.ok(claim, "an approved, active mission can be claimed");
  assert.equal(claim.cycle.status, "queued");

  const result = await runMissionCycle(db, {
    missionId,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T09:05:10.000Z",
    toolEnvironment: environment(["generateDocument"], {
      generateDocument: () => {
        executed += 1;
        return { ok: true, message: "Draft written.", url: "https://example.com/brief" };
      },
    }),
  });

  assert.equal(executed, 1, "the scoped tool ran exactly once");
  assert.equal(result.cycle.status, "completed");
  assert.equal(result.mission.status, "active");
  assert.equal(result.mission.usage.actions, 1);
  assert.equal(result.mission.lease_owner, null, "the lease is released");

  const receipt = normalizeMissionActionReceipt(
    result.cycle.receipt_ids[0],
    (await fake.read("work_action_receipts", result.cycle.receipt_ids[0])).data()
  );
  assert.equal(receipt.status, "succeeded");
  assert.equal(receipt.user_id, OWNER);
  assert.equal(receipt.action_id, "draft_brief");
  assert.ok(result.cycle.artifact_id, "evidence is retained as an artifact");
});

test("a duplicate delivery cannot re-run a finished cycle", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  let executed = 0;
  const { missionId } = await createAndActivateMission(fake, [
    {
      id: "draft_brief",
      toolName: "generateDocument",
      capabilityId: "documents",
      risk: "draft",
      parameters: { title: "Private brief" },
    },
  ]);
  const claim = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    now: "2026-08-28T09:05:00.000Z",
  });
  assert.ok(claim);
  const run = () =>
    runMissionCycle(db, {
      missionId,
      cycleId: claim.cycle.id,
      workerId: claim.cycle.worker_id,
      now: "2026-08-28T09:05:10.000Z",
      toolEnvironment: environment(["generateDocument"], {
        generateDocument: () => {
          executed += 1;
          return { ok: true, message: "Draft written." };
        },
      }),
    });

  await run();
  await run();
  assert.equal(executed, 1, "the tool never ran a second time");
});

test("a write action pauses for approval and is charged exactly once", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  let published = 0;
  const { missionId } = await createAndActivateMission(
    fake,
    [
      {
        id: "publish_note",
        toolName: "createNotionPage",
        capabilityId: "commerce-ops",
        risk: "write",
        parameters: { parentPageId: "page_1", title: "Brief" },
        destination: "Notion page page_1",
      },
    ],
    { abilityIds: ["commerce-ops"], toolNames: ["createNotionPage"] }
  );

  const claim = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    now: "2026-08-28T09:05:00.000Z",
  });
  assert.ok(claim);
  const toolEnvironment = environment(
    ["createNotionPage"],
    {
      createNotionPage: () => {
        published += 1;
        return { ok: true, message: "Page created." };
      },
    },
    ["commerce-ops"]
  );

  const paused = await runMissionCycle(db, {
    missionId,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T09:05:10.000Z",
    toolEnvironment,
  });
  assert.equal(paused.mission.status, "awaiting_action_approval");
  assert.equal(published, 0, "nothing was published before approval");

  const requestId = paused.cycle.approval_request_id as string;
  const pending = normalizeMissionActionRequest(
    requestId,
    (await fake.read("work_action_requests", requestId)).data()
  );
  assert.equal(pending.status, "pending");
  assert.equal(pending.risk, "write");
  assert.equal(pending.destination, "Notion page page_1");

  const approved = approveMissionActionRequest(
    pending,
    OWNER,
    "2026-08-28T09:06:00.000Z"
  );
  const { id: _id, ...approvedDocument } = approved;
  await fake.collection("work_action_requests").doc(approved.id).set(approvedDocument);

  const resumed = await runMissionCycle(db, {
    missionId,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T09:06:10.000Z",
    resumeActionRequestId: approved.id,
    toolEnvironment,
  });
  assert.equal(resumed.cycle.status, "completed");
  assert.equal(published, 1);
  assert.equal(resumed.mission.usage.actions, 1, "charged once across the pause");

  const consumed = normalizeMissionActionRequest(
    approved.id,
    (await fake.read("work_action_requests", approved.id)).data()
  );
  assert.equal(consumed.status, "consumed", "an approval is single use");
});

test("external work parks the cycle and only a terminal result completes it", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const { missionId } = await createAndActivateMission(
    fake,
    [
      {
        id: "run_workflow",
        toolName: "executeWorkflow",
        capabilityId: "browser-operator",
        risk: "write",
        parameters: { folderId: "folder_mission_drafts", path: "brief.md" },
        destination: "Rearvy Desktop (paired device)",
      },
    ],
    { abilityIds: ["browser-operator"], toolNames: ["executeWorkflow"] }
  );
  const claim = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    now: "2026-08-28T09:05:00.000Z",
  });
  assert.ok(claim);
  const toolEnvironment = environment(["executeWorkflow"]);

  const paused = await runMissionCycle(db, {
    missionId,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T09:05:10.000Z",
    localDeviceId: "device_1",
    toolEnvironment,
  });
  const requestId = paused.cycle.approval_request_id as string;
  const approved = approveMissionActionRequest(
    normalizeMissionActionRequest(
      requestId,
      (await fake.read("work_action_requests", requestId)).data()
    ),
    OWNER,
    "2026-08-28T09:06:00.000Z"
  );
  const { id: _id, ...approvedDocument } = approved;
  await fake.collection("work_action_requests").doc(approved.id).set(approvedDocument);

  const parked = await runMissionCycle(db, {
    missionId,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T09:06:10.000Z",
    resumeActionRequestId: approved.id,
    localDeviceId: "device_1",
    toolEnvironment,
  });
  assert.equal(parked.mission.status, "waiting_external");
  assert.equal(parked.cycle.status, "waiting_external");

  const waitingReceipt = normalizeMissionActionReceipt(
    parked.cycle.external_receipt_id as string,
    (
      await fake.read(
        "work_action_receipts",
        parked.cycle.external_receipt_id as string
      )
    ).data()
  );
  assert.equal(
    waitingReceipt.status,
    "waiting_external",
    "queued device work is not success"
  );

  // The device reports back, and only then does the action complete.
  await fake.merge("work_local_jobs", parked.cycle.external_job_id as string, {
    status: "completed",
    result: { ok: true },
  });
  const reconciled = await reconcileMissionExternalAction(db, {
    missionId,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T09:08:00.000Z",
    localDeviceId: "device_1",
    toolEnvironment,
  });
  assert.equal(reconciled.resumed, true);
  assert.equal(reconciled.cycle.status, "completed");
  assert.equal(
    normalizeMissionActionReceipt(
      parked.cycle.external_receipt_id as string,
      (
        await fake.read(
          "work_action_receipts",
          parked.cycle.external_receipt_id as string
        )
      ).data()
    ).status,
    "succeeded"
  );
});

test("a crashed worker's lease is recovered and the mission becomes due again", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const { missionId } = await createAndActivateMission(fake, [
    {
      id: "draft_brief",
      toolName: "generateDocument",
      capabilityId: "documents",
      risk: "draft",
      parameters: { title: "Private brief" },
    },
  ]);
  const claim = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    now: "2026-08-28T09:05:00.000Z",
  });
  assert.ok(claim);
  assert.equal(claim.mission.status, "running");

  // The worker dies: its lease expires with the cycle still queued.
  const recovered = await recoverExpiredMissionCycle(db, missionId, {
    now: "2026-08-28T09:30:00.000Z",
  });
  assert.ok(recovered, "an expired lease is recoverable");
  assert.equal(recovered.mission.lease_owner, null);
  assert.notEqual(recovered.mission.status, "running");

  const orphaned = normalizeMissionCycle(
    claim.cycle.id,
    (await fake.read("work_mission_cycles", claim.cycle.id)).data()
  );
  // The cycle is closed as failed, not silently reopened: a worker that died
  // mid-cycle did not finish its work, and the record says so.
  assert.equal(orphaned.status, "failed", "the orphaned cycle is closed truthfully");
  assert.ok(orphaned.finished_at, "the orphaned cycle is terminal");

  const reclaim = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    now: "2026-08-28T09:31:00.000Z",
  });
  assert.ok(reclaim, "the mission can be claimed again after recovery");
  assert.notEqual(reclaim.cycle.id, claim.cycle.id);
});

test("an operator stop halts a mission mid-flight without losing its receipts", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const { missionId } = await createAndActivateMission(fake, [
    {
      id: "draft_brief",
      toolName: "generateDocument",
      capabilityId: "documents",
      risk: "draft",
      parameters: { title: "Private brief" },
    },
  ]);
  const toolEnvironment = environment(["generateDocument"], {
    generateDocument: () => ({ ok: true, message: "Draft written." }),
  });

  const first = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    now: "2026-08-28T09:05:00.000Z",
  });
  assert.ok(first);
  const completed = await runMissionCycle(db, {
    missionId,
    cycleId: first.cycle.id,
    workerId: first.cycle.worker_id,
    now: "2026-08-28T09:05:10.000Z",
    toolEnvironment,
  });
  const keptReceipt = completed.cycle.receipt_ids[0];
  assert.ok(keptReceipt);

  await fake
    .collection("work_mission_kill_switches")
    .doc(missionKillSwitchDocumentId("global"))
    .set({
      scope: "global",
      target_id: null,
      active: true,
      reason: "Platform incident 2026-08-28.",
      created_by: "operator_1",
      created_at: "2026-08-28T09:06:00.000Z",
      updated_at: "2026-08-28T09:06:00.000Z",
      expires_at: null,
    });

  const blocked = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    now: "2026-08-28T09:07:00.000Z",
  });
  assert.equal(blocked, null, "a halted mission cannot take a new lease");

  // Earlier evidence survives the halt.
  assert.equal(
    normalizeMissionActionReceipt(
      keptReceipt,
      (await fake.read("work_action_receipts", keptReceipt)).data()
    ).status,
    "succeeded"
  );
});

test("another user cannot claim, run, or reconcile someone else's mission", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const { missionId } = await createAndActivateMission(fake, [
    {
      id: "draft_brief",
      toolName: "generateDocument",
      capabilityId: "documents",
      risk: "draft",
      parameters: { title: "Private brief" },
    },
  ]);

  const stolenClaim = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    expectedUserId: INTRUDER,
    now: "2026-08-28T09:05:00.000Z",
  });
  assert.equal(stolenClaim, null, "a claim scoped to another user is refused");

  const claim = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    expectedUserId: OWNER,
    now: "2026-08-28T09:05:00.000Z",
  });
  assert.ok(claim);

  await assert.rejects(
    () =>
      runMissionCycle(db, {
        missionId,
        cycleId: claim.cycle.id,
        workerId: "mission-worker_forged",
        now: "2026-08-28T09:05:10.000Z",
        toolEnvironment: environment(["generateDocument"], {
          generateDocument: () => ({ ok: true }),
        }),
      }),
    /not found or does not match this worker/,
    "a forged worker id cannot drive someone else's cycle"
  );

  const reconciliation = await reconcileMissionExternalAction(db, {
    missionId,
    cycleId: claim.cycle.id,
    workerId: "mission-worker_forged",
    now: "2026-08-28T09:05:20.000Z",
  });
  assert.equal(reconciliation.resumed, false);
});

test("every persisted mission record carries its owner and tenant", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const { missionId, planId } = await createAndActivateMission(fake, [
    {
      id: "draft_brief",
      toolName: "generateDocument",
      capabilityId: "documents",
      risk: "draft",
      parameters: { title: "Private brief" },
    },
  ]);
  const claim = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    now: "2026-08-28T09:05:00.000Z",
  });
  assert.ok(claim);
  const result = await runMissionCycle(db, {
    missionId,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T09:05:10.000Z",
    toolEnvironment: environment(["generateDocument"], {
      generateDocument: () => ({ ok: true, message: "Draft written." }),
    }),
  });

  for (const [collection, id] of [
    ["work_missions", missionId],
    ["work_mission_cycles", planId],
    ["work_mission_cycles", claim.cycle.id],
    ["work_action_receipts", result.cycle.receipt_ids[0]],
  ] as const) {
    const data = (await fake.read(collection, id)).data() as Record<string, unknown>;
    assert.equal(data.user_id, OWNER, `${collection}/${id} records its owner`);
    assert.equal(data.tenant_id, OWNER, `${collection}/${id} records its tenant`);
  }
});
