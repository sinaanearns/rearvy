import assert from "node:assert/strict";
import test from "node:test";

import type { Firestore } from "firebase-admin/firestore";

import { seedPaidAccounts } from "./agent/agent-test-support";
import { normalizeMissionPlanProposal } from "./mission-plan";
import { getMissionPlanDocumentId } from "./mission-plan-store";
import {
  claimMissionCycle,
  getMissionClaimBlockReason,
  recoverExpiredMissionCycle,
} from "./mission-scheduler";
import { normalizeWorkMissionCreateInput } from "./missions";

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
    return new Collection(docs, () => `cycle_${++this.counter}`);
  }
  async runTransaction<T>(handler: (transaction: Transaction) => Promise<T>) {
    return handler(new Transaction());
  }
  asFirestore() { return this as unknown as Firestore; }
}

function activeMission(id = "mission_1") {
  return {
    id,
    ...normalizeWorkMissionCreateInput(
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
    ),
    status: "active" as const,
    approved_plan_version: 1,
    next_wake_at: "2026-08-24T10:05:00.000Z",
  };
}

function approvedPlan(mission: ReturnType<typeof activeMission>) {
  const plan = normalizeMissionPlanProposal(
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
    {
      planId: getMissionPlanDocumentId(mission.id, 1),
      now: "2026-08-24T10:01:00.000Z",
    }
  );
  return {
    ...plan,
    status: "approved" as const,
    approved_at: "2026-08-24T10:02:00.000Z",
    approved_by_user_id: "alice",
  };
}

test("claim guard enforces due time, approval, budgets, and leases", () => {
  const mission = activeMission();
  assert.equal(
    getMissionClaimBlockReason(mission, "2026-08-24T10:05:00.000Z"),
    null
  );
  assert.match(
    getMissionClaimBlockReason(
      { ...mission, approved_plan_version: null },
      "2026-08-24T10:05:00.000Z"
    ) || "",
    /approved plan/i
  );
  assert.match(
    getMissionClaimBlockReason(
      { ...mission, next_wake_at: "2026-08-24T11:00:00.000Z" },
      "2026-08-24T10:05:00.000Z"
    ) || "",
    /not due/i
  );
  assert.match(
    getMissionClaimBlockReason(
      { ...mission, usage: { ...mission.usage, cycles: mission.budget.max_cycles } },
      "2026-08-24T10:05:00.000Z"
    ) || "",
    /cycle budget/i
  );
});

test("transactional claim creates one cycle and blocks a duplicate mission worker", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const mission = activeMission();
  const plan = approvedPlan(mission);
  const { id: _missionId, ...missionDocument } = mission;
  const { id: _planId, ...planDocument } = plan;
  await fake.collection("work_missions").doc(mission.id).set(missionDocument);
  await fake.collection("work_mission_cycles").doc(plan.id).set(planDocument);

  const first = await claimMissionCycle(db, mission.id, {
    trigger: "schedule",
    now: "2026-08-24T10:05:00.000Z",
  });
  const duplicate = await claimMissionCycle(db, mission.id, {
    trigger: "schedule",
    now: "2026-08-24T10:05:01.000Z",
  });

  assert.ok(first);
  assert.equal(first.mission.status, "running");
  assert.equal(first.mission.usage.cycles, 1);
  assert.equal(first.cycle.contract_version, 1);
  assert.equal(first.cycle.action_ids.length, 1);
  assert.equal(duplicate, null);
});

test("the scheduler cannot claim a manual-only mission", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const scheduled = activeMission();
  const mission = {
    ...scheduled,
    schedule: {
      mode: "manual" as const,
      interval_minutes: null,
      timezone: "UTC",
    },
    next_wake_at: "2026-08-24T10:05:00.000Z",
  };
  const plan = approvedPlan(mission);
  const { id: _missionId, ...missionDocument } = mission;
  const { id: _planId, ...planDocument } = plan;
  await fake.collection("work_missions").doc(mission.id).set(missionDocument);
  await fake.collection("work_mission_cycles").doc(plan.id).set(planDocument);

  assert.equal(
    await claimMissionCycle(db, mission.id, {
      trigger: "schedule",
      now: "2026-08-24T10:05:00.000Z",
    }),
    null
  );
  assert.ok(
    await claimMissionCycle(db, mission.id, {
      trigger: "manual",
      now: "2026-08-24T10:05:01.000Z",
    })
  );
});

test("expired worker recovery releases the cycle and makes the mission due again", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const mission = activeMission();
  const plan = approvedPlan(mission);
  const { id: _missionId, ...missionDocument } = mission;
  const { id: _planId, ...planDocument } = plan;
  await fake.collection("work_missions").doc(mission.id).set(missionDocument);
  await fake.collection("work_mission_cycles").doc(plan.id).set(planDocument);
  const claim = await claimMissionCycle(db, mission.id, {
    trigger: "schedule",
    now: "2026-08-24T10:05:00.000Z",
  });
  assert.ok(claim);

  const recovered = await recoverExpiredMissionCycle(db, mission.id, {
    now: "2026-08-24T10:11:00.000Z",
  });
  assert.equal(recovered?.mission.status, "active");
  assert.equal(recovered?.mission.active_cycle_id, null);
  assert.equal(recovered?.mission.lease_owner, null);
  assert.equal(recovered?.mission.next_wake_at, "2026-08-24T10:11:00.000Z");
  assert.equal(recovered?.cycle?.status, "failed");

  const nextClaim = await claimMissionCycle(db, mission.id, {
    trigger: "recovery",
    now: "2026-08-24T10:11:01.000Z",
  });
  assert.ok(nextClaim);
});

test("a mission stranded on external work is recovered and paused, not silently retried", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const mission = activeMission();
  const plan = approvedPlan(mission);
  const { id: _missionId, ...missionDocument } = mission;
  const { id: _planId, ...planDocument } = plan;
  await fake.collection("work_missions").doc(mission.id).set(missionDocument);
  await fake.collection("work_mission_cycles").doc(plan.id).set(planDocument);
  const claim = await claimMissionCycle(db, mission.id, {
    trigger: "schedule",
    now: "2026-08-24T10:05:00.000Z",
  });
  assert.ok(claim);

  // The cycle dispatched an action to a paired device and parked on it. The
  // device then went offline and never reported a terminal result.
  await fake
    .collection("work_missions")
    .doc(mission.id)
    .set({ status: "waiting_external" }, { merge: true });
  await fake
    .collection("work_mission_cycles")
    .doc(claim.cycle.id)
    .set({ status: "waiting_external" }, { merge: true });

  const recovered = await recoverExpiredMissionCycle(db, mission.id, {
    now: "2026-08-24T10:11:00.000Z",
  });

  assert.ok(recovered, "an abandoned external action must be recovered");
  assert.equal(recovered?.mission.status, "paused");
  assert.equal(recovered?.mission.active_cycle_id, null);
  assert.equal(recovered?.mission.lease_owner, null);
  assert.equal(recovered?.cycle?.status, "failed");
  // The owner is told the outcome is unknown rather than the action being re-run.
  assert.match(String(recovered?.mission.last_error), /never reported a result/i);
});

test("a mission still inside its external lease is left alone", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const mission = activeMission();
  const plan = approvedPlan(mission);
  const { id: _missionId, ...missionDocument } = mission;
  const { id: _planId, ...planDocument } = plan;
  await fake.collection("work_missions").doc(mission.id).set(missionDocument);
  await fake.collection("work_mission_cycles").doc(plan.id).set(planDocument);
  const claim = await claimMissionCycle(db, mission.id, {
    trigger: "schedule",
    now: "2026-08-24T10:05:00.000Z",
  });
  assert.ok(claim);
  await fake
    .collection("work_missions")
    .doc(mission.id)
    .set({ status: "waiting_external" }, { merge: true });

  assert.equal(
    await recoverExpiredMissionCycle(db, mission.id, {
      now: "2026-08-24T10:05:30.000Z",
    }),
    null,
    "external work that is still within its lease must not be disturbed"
  );
});
