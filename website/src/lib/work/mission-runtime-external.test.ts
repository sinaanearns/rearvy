import assert from "node:assert/strict";
import test from "node:test";

import { tool } from "ai";
import type { Firestore } from "firebase-admin/firestore";
import { z } from "zod";

import { seedPaidAccounts } from "./agent/agent-test-support";
import {
  approveMissionActionRequest,
  normalizeMissionActionRequest,
} from "./mission-approval";
import { normalizeMissionPlanProposal } from "./mission-plan";
import { getMissionPlanDocumentId } from "./mission-plan-store";
import { missionKillSwitchDocumentId } from "./mission-kill-switch";
import { buildMissionLoopSignal } from "./mission-loop-guard";
import { missionLoopHistoryDocumentId } from "./mission-loop-store";
import {
  reconcileMissionExternalAction,
  runMissionCycle,
} from "./mission-runtime";
import { claimMissionCycle } from "./mission-scheduler";
import { normalizeWorkMissionCreateInput } from "./missions";
import type { MissionToolEnvironment } from "./mission-tool-catalog";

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
  asFirestore() {
    return this as unknown as Firestore;
  }
}

const LOCAL_FOLDER = "folder_mission_drafts";

function browserEnvironment(): MissionToolEnvironment {
  return {
    access: {
      builtInAbilityIds: ["browser-operator"],
      mcpServerIds: [],
      includeWebTools: false,
      includeBrowserTools: true,
      includeTerminalTools: false,
      includeFLERBAITools: false,
      allowedToolNames: ["runBrowserTask"],
      allowedMcpServerIds: [],
      browserAccess: "allowlist",
      browserDomains: ["example.com"],
      localFolderIds: [],
    },
    catalog: [],
    nativeTools: {
      runBrowserTask: tool({
        inputSchema: z.record(z.string(), z.unknown()),
        execute: async () => ({
          ok: true,
          browserSessionId: "fc_browser_canary",
          status: "running",
          currentUrl: "https://example.com/",
          summary: "Browser worker started.",
          connectionMethod: "firecrawl",
          strategy: "goal-seeking",
          aiDriving: true,
        }),
      }),
    },
  };
}

function localEnvironment(): MissionToolEnvironment {
  return {
    access: {
      builtInAbilityIds: ["browser-operator", "terminal-files"],
      mcpServerIds: [],
      includeWebTools: false,
      includeBrowserTools: false,
      includeTerminalTools: true,
      includeFLERBAITools: false,
      allowedToolNames: ["executeWorkflow"],
      allowedMcpServerIds: [],
      browserAccess: "allowlist",
      browserDomains: [],
      localFolderIds: [LOCAL_FOLDER],
    },
    catalog: [],
    nativeTools: {},
  };
}

async function setupLocalMission(
  parameters: Record<string, unknown> = {
    folderId: LOCAL_FOLDER,
    path: "draft.md",
    content: "A private mission draft.",
  }
) {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const base = normalizeWorkMissionCreateInput(
    {
      title: "Draft locally",
      objective:
        "Write a private draft into the selected local folder on the paired device.",
      objectiveMode: "adaptive",
      successMetrics: [],
      capabilityScope: {
        abilityIds: ["browser-operator", "terminal-files"],
        toolNames: ["executeWorkflow"],
        localFolderIds: [LOCAL_FOLDER],
      },
    },
    { userId: "alice", now: "2026-08-28T10:00:00.000Z" }
  );
  const mission = {
    id: "mission_local",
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
        summary: "Write one private draft into the selected local folder.",
        assumptions: ["The paired device is reachable."],
        confidenceScore: 0.8,
        actions: [
          {
            id: "write_draft",
            title: "Write the draft",
            rationale: "Persist the mission draft on the owner's device.",
            capabilityId: "browser-operator",
            toolName: "executeWorkflow",
            risk: "write",
            parameters,
            destination: "Rearvy Desktop (paired device)",
            expectedOutcome: "A private draft file inside the selected folder.",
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
        now: "2026-08-28T10:01:00.000Z",
      }
    ),
    status: "approved" as const,
    approved_at: "2026-08-28T10:02:00.000Z",
    approved_by_user_id: "alice",
  };
  const { id: _missionId, ...missionDocument } = mission;
  const { id: _planId, ...planDocument } = plan;
  await fake.collection("work_missions").doc(mission.id).set(missionDocument);
  await fake.collection("work_mission_cycles").doc(plan.id).set(planDocument);
  const claim = await claimMissionCycle(db, mission.id, {
    trigger: "manual",
    now: "2026-08-28T10:05:00.000Z",
  });
  assert.ok(claim);
  return { fake, db, claim };
}

async function setupBrowserMission() {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const base = normalizeWorkMissionCreateInput(
    {
      title: "Inspect public canary",
      objective:
        "Open a public allowlisted page in a cloud browser and wait for its terminal result.",
      objectiveMode: "adaptive",
      successMetrics: [],
      capabilityScope: {
        abilityIds: ["browser-operator"],
        toolNames: ["runBrowserTask"],
        browserAccess: "allowlist",
        browserDomains: ["example.com"],
      },
    },
    { userId: "alice", now: "2026-08-28T10:00:00.000Z" }
  );
  const mission = {
    id: "mission_browser",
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
        summary: "Open one public allowlisted page.",
        assumptions: ["The cloud browser is available."],
        confidenceScore: 0.8,
        actions: [
          {
            id: "open_canary",
            title: "Open the public canary page",
            rationale: "Start one bounded cloud browser action.",
            capabilityId: "browser-operator",
            toolName: "runBrowserTask",
            risk: "write",
            parameters: {
              task: "Open https://example.com/ only.",
              connectionMethod: "firecrawl",
              strategy: "goal-seeking",
            },
            destination: "https://example.com/",
            expectedOutcome: "A browser worker reports a terminal result.",
            verification: "external_record",
            evidenceIds: ["mission_contract"],
            estimatedModelCostCents: 1,
            externalSpendCents: 0,
          },
        ],
        nextWakeMinutes: 60,
      },
      {
        planId: getMissionPlanDocumentId(mission.id, 1),
        now: "2026-08-28T10:01:00.000Z",
      }
    ),
    status: "approved" as const,
    approved_at: "2026-08-28T10:02:00.000Z",
    approved_by_user_id: "alice",
  };
  const { id: _missionId, ...missionDocument } = mission;
  const { id: _planId, ...planDocument } = plan;
  await fake.collection("work_missions").doc(mission.id).set(missionDocument);
  await fake.collection("work_mission_cycles").doc(plan.id).set(planDocument);
  const claim = await claimMissionCycle(db, mission.id, {
    trigger: "manual",
    now: "2026-08-28T10:05:00.000Z",
  });
  assert.ok(claim);
  return { fake, db, claim };
}

/**
 * A device write is a `write`-risk action, so the real path is: pause for exact
 * approval, approve, then dispatch to the device. Every external test starts
 * from an approved action so it exercises the same flow a user would.
 */
async function approveAndDispatch(
  context: Awaited<ReturnType<typeof setupLocalMission>>
) {
  const { fake, db, claim } = context;
  const paused = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:05:10.000Z",
    localDeviceId: "device_1",
    toolEnvironment: localEnvironment(),
  });
  assert.equal(paused.mission.status, "awaiting_action_approval");
  const requestSnapshot = await fake.read(
    "work_action_requests",
    paused.cycle.approval_request_id as string
  );
  const approved = approveMissionActionRequest(
    normalizeMissionActionRequest(requestSnapshot.id, requestSnapshot.data()),
    "alice",
    "2026-08-28T10:05:30.000Z"
  );
  const { id: _requestId, ...approvedDocument } = approved;
  await fake
    .collection("work_action_requests")
    .doc(approved.id)
    .set(approvedDocument);
  return runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:05:40.000Z",
    resumeActionRequestId: approved.id,
    localDeviceId: "device_1",
    toolEnvironment: localEnvironment(),
  });
}

test("a queued device action parks the cycle instead of reporting success", async () => {
  const context = await setupLocalMission();
  const { fake, claim } = context;
  const result = await approveAndDispatch(context);

  assert.equal(result.cycle.status, "waiting_external");
  assert.equal(result.mission.status, "waiting_external");
  assert.equal(result.cycle.external_backend, "local_device");
  assert.ok(result.cycle.external_job_id);
  assert.ok(result.cycle.external_receipt_id);

  const receipt = await fake.read(
    "work_action_receipts",
    result.cycle.external_receipt_id as string
  );
  assert.equal((receipt.data() as Record<string, unknown>).status, "waiting_external");

  const job = await fake.read(
    "work_local_jobs",
    result.cycle.external_job_id as string
  );
  const jobData = job.data() as Record<string, unknown>;
  assert.equal(jobData.status, "queued");
  assert.equal(jobData.device_id, "device_1");
});

test("a device result completes the parked action and finishes the cycle", async () => {
  const context = await setupLocalMission();
  const { fake, db, claim } = context;
  const parked = await approveAndDispatch(context);

  // Still waiting: the device has not reported anything yet.
  const early = await reconcileMissionExternalAction(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:06:00.000Z",
  });
  assert.equal(early.resumed, false);
  assert.equal(early.cycle.status, "waiting_external");

  await fake
    .collection("work_local_jobs")
    .doc(parked.cycle.external_job_id as string)
    .set(
      {
        status: "completed",
        result: { ok: true, path: "draft.md" },
        finished_at: "2026-08-28T10:07:00.000Z",
      },
      { merge: true }
    );

  const resumed = await reconcileMissionExternalAction(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:07:30.000Z",
    toolEnvironment: localEnvironment(),
    localDeviceId: "device_1",
  });
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.cycle.status, "completed");
  assert.equal(resumed.mission.status, "active");

  const receipt = await fake.read(
    "work_action_receipts",
    parked.cycle.external_receipt_id as string
  );
  const receiptData = receipt.data() as Record<string, unknown>;
  assert.equal(receiptData.status, "succeeded");
  // Charged exactly once across the park and the resume.
  assert.equal(resumed.mission.usage.actions, 1);
});

test("a device failure is recorded truthfully and does not complete the action", async () => {
  const context = await setupLocalMission();
  const { fake, db, claim } = context;
  const parked = await approveAndDispatch(context);
  await fake
    .collection("work_local_jobs")
    .doc(parked.cycle.external_job_id as string)
    .set({ status: "failed", error: "The folder is read-only." }, { merge: true });

  const resumed = await reconcileMissionExternalAction(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:07:30.000Z",
    toolEnvironment: localEnvironment(),
    localDeviceId: "device_1",
  });
  assert.equal(resumed.resumed, true);
  const receipt = await fake.read(
    "work_action_receipts",
    parked.cycle.external_receipt_id as string
  );
  const receiptData = receipt.data() as Record<string, unknown>;
  assert.equal(receiptData.status, "failed");
  assert.match(String(receiptData.error), /read-only/);
});

test("a browser session parks until its durable terminal result is recorded", async () => {
  const { fake, db, claim } = await setupBrowserMission();
  const environment = browserEnvironment();
  const paused = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:05:10.000Z",
    toolEnvironment: environment,
  });
  assert.equal(paused.mission.status, "awaiting_action_approval");

  const requestSnapshot = await fake.read(
    "work_action_requests",
    paused.cycle.approval_request_id as string
  );
  const approved = approveMissionActionRequest(
    normalizeMissionActionRequest(requestSnapshot.id, requestSnapshot.data()),
    "alice",
    "2026-08-28T10:05:30.000Z"
  );
  const { id: _requestId, ...approvedDocument } = approved;
  await fake.collection("work_action_requests").doc(approved.id).set(approvedDocument);

  const parked = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:05:40.000Z",
    resumeActionRequestId: approved.id,
    toolEnvironment: environment,
  });
  assert.equal(parked.mission.status, "waiting_external");
  assert.equal(parked.cycle.status, "waiting_external");
  assert.equal(parked.cycle.external_backend, "browser");
  assert.ok(parked.cycle.external_job_id);

  const early = await reconcileMissionExternalAction(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:06:00.000Z",
  });
  assert.equal(early.resumed, false, "an open browser session is not success");

  await fake
    .collection("work_mission_browser_sessions")
    .doc(parked.cycle.external_job_id as string)
    .set(
      {
        status: "succeeded",
        final_url: "https://example.com/verified",
        summary: "The public canary page was opened.",
        result: { ok: true, verified: true },
      },
      { merge: true }
    );

  const resumed = await reconcileMissionExternalAction(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:06:30.000Z",
    toolEnvironment: environment,
  });
  assert.equal(resumed.resumed, true);
  assert.equal(resumed.cycle.status, "completed");
  assert.equal(resumed.mission.status, "active");

  const receipt = await fake.read(
    "work_action_receipts",
    parked.cycle.external_receipt_id as string
  );
  assert.equal((receipt.data() as Record<string, unknown>).status, "succeeded");
});

test("a local action outside the selected folder is denied before it is queued", async () => {
  const context = await setupLocalMission({
    folderId: "folder_private_keys",
    path: "id_rsa",
    content: "nope",
  });
  const { fake } = context;
  const result = await approveAndDispatch(context);
  assert.equal(result.cycle.status, "failed");
  assert.equal(result.mission.status, "paused");
  const receiptId = result.cycle.receipt_ids[0];
  const receipt = await fake.read("work_action_receipts", receiptId);
  const receiptData = receipt.data() as Record<string, unknown>;
  assert.equal(receiptData.status, "denied");
  assert.match(String(receiptData.error), /outside the selected folders/);
});

test("a local action without a paired device is denied rather than guessed", async () => {
  const { fake, db, claim } = await setupLocalMission();
  const paused = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:05:10.000Z",
    localDeviceId: null,
    toolEnvironment: localEnvironment(),
  });
  const requestSnapshot = await fake.read(
    "work_action_requests",
    paused.cycle.approval_request_id as string
  );
  const approved = approveMissionActionRequest(
    normalizeMissionActionRequest(requestSnapshot.id, requestSnapshot.data()),
    "alice",
    "2026-08-28T10:05:30.000Z"
  );
  const { id: _requestId, ...approvedDocument } = approved;
  await fake.collection("work_action_requests").doc(approved.id).set(approvedDocument);
  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:05:40.000Z",
    resumeActionRequestId: approved.id,
    localDeviceId: null,
    toolEnvironment: localEnvironment(),
  });
  assert.equal(result.cycle.status, "failed");
  const receipt = await fake.read(
    "work_action_receipts",
    result.cycle.receipt_ids[0]
  );
  assert.match(
    String((receipt.data() as Record<string, unknown>).error),
    /no selected paired device/
  );
});

test("an active kill switch stops a claimed cycle before any action runs", async () => {
  const { fake, db, claim } = await setupLocalMission();
  await fake
    .collection("work_mission_kill_switches")
    .doc(missionKillSwitchDocumentId("user", "alice"))
    .set({
      scope: "user",
      target_id: "alice",
      active: true,
      reason: "Investigating a connector incident.",
      created_by: "operator_1",
      created_at: "2026-08-28T10:04:00.000Z",
      updated_at: "2026-08-28T10:04:00.000Z",
      expires_at: null,
    });

  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:05:10.000Z",
    localDeviceId: "device_1",
    toolEnvironment: localEnvironment(),
  });

  assert.equal(result.cycle.status, "skipped");
  assert.equal(result.mission.status, "paused");
  assert.match(String(result.mission.last_error), /user kill switch/);
  assert.equal(result.mission.usage.actions, 0);
  assert.deepEqual(result.cycle.receipt_ids, []);
});

test("a halted mission cannot take a new lease", async () => {
  const { fake, db, claim } = await setupLocalMission();
  await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:05:10.000Z",
    localDeviceId: "device_1",
    toolEnvironment: localEnvironment(),
  });
  await fake
    .collection("work_missions")
    .doc(claim.mission.id)
    .set({ status: "active", paused_from_status: null }, { merge: true });
  await fake
    .collection("work_mission_kill_switches")
    .doc(missionKillSwitchDocumentId("global"))
    .set({
      scope: "global",
      target_id: null,
      active: true,
      reason: "Platform-wide pause.",
      created_by: "operator_1",
      created_at: "2026-08-28T10:04:00.000Z",
      updated_at: "2026-08-28T10:04:00.000Z",
      expires_at: null,
    });

  const claimed = await claimMissionCycle(db, claim.mission.id, {
    trigger: "manual",
    now: "2026-08-28T10:10:00.000Z",
  });
  assert.equal(claimed, null);
});

test("the loop guard stops a cycle that keeps repeating one plan", async () => {
  const { fake, db, claim } = await setupLocalMission();
  const repeated = ["digest_a"];
  await fake
    .collection("work_mission_memories")
    .doc(missionLoopHistoryDocumentId(claim.mission.id))
    .set({
      user_id: "alice",
      mission_id: claim.mission.id,
      contract_version: 1,
      signals: [
        buildMissionLoopSignal({
          cycleId: "cycle_a",
          actionDigests: repeated,
          failed: false,
          progressed: false,
        }),
        buildMissionLoopSignal({
          cycleId: "cycle_b",
          actionDigests: repeated,
          failed: false,
          progressed: false,
        }),
        buildMissionLoopSignal({
          cycleId: "cycle_c",
          actionDigests: repeated,
          failed: false,
          progressed: false,
        }),
      ],
      updated_at: "2026-08-28T10:04:00.000Z",
    });

  const result = await runMissionCycle(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:05:10.000Z",
    localDeviceId: "device_1",
    toolEnvironment: localEnvironment(),
  });

  assert.equal(result.cycle.status, "skipped");
  assert.match(String(result.mission.last_error), /identical plan/);
  assert.equal(result.mission.usage.actions, 0);
});

test("loop history from an earlier contract version does not stop a rescoped mission", async () => {
  const context = await setupLocalMission();
  const { fake, claim } = context;
  await fake
    .collection("work_mission_memories")
    .doc(missionLoopHistoryDocumentId(claim.mission.id))
    .set({
      user_id: "alice",
      mission_id: claim.mission.id,
      contract_version: 0,
      signals: Array.from({ length: 3 }, (_, index) =>
        buildMissionLoopSignal({
          cycleId: `cycle_${index}`,
          actionDigests: ["digest_a"],
          failed: false,
          progressed: false,
        })
      ),
      updated_at: "2026-08-28T10:04:00.000Z",
    });

  const result = await approveAndDispatch(context);
  assert.equal(result.cycle.status, "waiting_external");
});

test("a finished cycle records its loop signal and a mission episode", async () => {
  const context = await setupLocalMission();
  const { fake, db, claim } = context;
  const parked = await approveAndDispatch(context);
  await fake
    .collection("work_local_jobs")
    .doc(parked.cycle.external_job_id as string)
    .set({ status: "completed", result: { ok: true } }, { merge: true });
  await reconcileMissionExternalAction(db, {
    missionId: claim.mission.id,
    cycleId: claim.cycle.id,
    workerId: claim.cycle.worker_id,
    now: "2026-08-28T10:07:30.000Z",
    toolEnvironment: localEnvironment(),
    localDeviceId: "device_1",
  });

  const history = await fake.read(
    "work_mission_memories",
    missionLoopHistoryDocumentId(claim.mission.id)
  );
  const historyData = history.data() as Record<string, unknown>;
  assert.equal(Array.isArray(historyData.signals), true);
  assert.equal((historyData.signals as unknown[]).length, 1);

  const episode = await fake.read(
    "work_mission_memories",
    `mission-episode_${claim.cycle.id}`
  );
  const episodeData = episode.data() as Record<string, unknown>;
  assert.equal(episodeData.mission_id, claim.mission.id);
  assert.equal(episodeData.user_id, "alice");
  assert.match(String(episodeData.summary), /actions succeeded/);
});
