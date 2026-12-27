import assert from "node:assert/strict";
import test from "node:test";

import type { Firestore } from "firebase-admin/firestore";

import { seedPaidAccounts } from "./agent/agent-test-support";
import { createWorkMission, getWorkMission } from "./mission-store";
import { normalizeMissionPlanProposal } from "./mission-plan";
import {
  createMissionPlanProposal,
  getCurrentMissionPlan,
  reviewMissionPlan,
} from "./mission-plan-store";

type StoredDocument = Record<string, unknown>;

class FakeSnapshot {
  constructor(readonly id: string, private readonly value?: StoredDocument) {}
  get exists() {
    return Boolean(this.value);
  }
  data() {
    return this.value ? structuredClone(this.value) : undefined;
  }
}

class FakeDocumentReference {
  constructor(readonly id: string, private readonly docs: Map<string, StoredDocument>) {}
  async get() {
    return new FakeSnapshot(this.id, this.docs.get(this.id));
  }
  async set(value: StoredDocument, options?: { merge?: boolean }) {
    const current = this.docs.get(this.id) ?? {};
    this.docs.set(this.id, structuredClone(options?.merge ? { ...current, ...value } : value));
  }
}

class FakeQuery {
  private filters: Array<[string, unknown]> = [];
  private max = 100;
  constructor(private readonly docs: Map<string, StoredDocument>) {}
  where(field: string, _operation: string, value: unknown) {
    this.filters.push([field, value]);
    return this;
  }
  limit(value: number) {
    this.max = value;
    return this;
  }
  async get() {
    return {
      docs: Array.from(this.docs.entries())
        .filter(([, doc]) => this.filters.every(([field, value]) => doc[field] === value))
        .slice(0, this.max)
        .map(([id, doc]) => new FakeSnapshot(id, doc)),
    };
  }
}

class FakeCollection {
  constructor(
    private readonly docs: Map<string, StoredDocument>,
    private readonly nextId: () => string
  ) {}
  doc(id?: string) {
    return new FakeDocumentReference(id ?? this.nextId(), this.docs);
  }
  where(field: string, operation: string, value: unknown) {
    return new FakeQuery(this.docs).where(field, operation, value);
  }
}

class FakeTransaction {
  async get(reference: FakeDocumentReference | FakeQuery) {
    return reference.get();
  }
  set(reference: FakeDocumentReference, value: StoredDocument, options?: { merge?: boolean }) {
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
    return new FakeCollection(docs, () => `mission_${++this.counter}`);
  }
  async runTransaction<T>(handler: (transaction: FakeTransaction) => Promise<T>) {
    return handler(new FakeTransaction());
  }
  asFirestore() {
    return this as unknown as Firestore;
  }
}

const INPUT = {
  title: "Opportunity Scout",
  objective:
    "Find legitimate product strategy consulting opportunities for independent software teams.",
  successMetrics: [
    {
      id: "opportunities",
      label: "Qualified opportunities",
      target: 5,
      unit: "opportunities",
      verification: "artifact",
    },
  ],
  knowledgeScope: { memoryIds: ["memory_1"] },
  skillScope: { profileSkills: ["Product strategy"] },
  capabilityScope: {
    abilityIds: ["web-research"],
    toolNames: ["searchWeb"],
  },
};

async function setup() {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const mission = await createWorkMission(db, "alice", INPUT, {
    now: "2026-08-24T10:00:00.000Z",
  });
  await fake.collection("memories").doc("memory_1").set({
    user_id: "alice",
    memory_type: "preference",
    content: "Focus on ethical consulting.",
  });
  await fake.collection("profiles").doc("alice").set({
    skills: ["Product strategy"],
    plan: "pro",
  });
  return { fake, db, mission };
}

test("plan store proposes once, persists review state, and remains owner scoped", async () => {
  const { db, mission } = await setup();
  let calls = 0;
  const generate = async (currentMission: typeof mission, context: Parameters<typeof normalizeMissionPlanProposal>[1], options: { planId: string; now?: string }) => {
    calls += 1;
    return normalizeMissionPlanProposal(
      currentMission,
      context,
      {
        summary: "Research public consulting channels using a bounded search.",
        assumptions: ["Permission-based opportunities only."],
        confidenceScore: 0.8,
        actions: [
          {
            id: "search_channels",
            title: "Search consulting channels",
            rationale: "Find public requests that match the selected skill.",
            capabilityId: "web-research",
            toolName: "searchWeb",
            risk: "read",
            parameters: {
              query: "product strategy consulting opportunities",
              searchType: "general",
              limit: 5,
            },
            expectedOutcome: "A sourced shortlist of public opportunities.",
            verification: "artifact",
            evidenceIds: ["memory_1"],
            estimatedModelCostCents: 1,
            externalSpendCents: 0,
          },
        ],
        nextWakeMinutes: 60,
      },
      { planId: options.planId, now: options.now }
    );
  };

  const first = await createMissionPlanProposal(db, "alice", mission.id, {
    expectedVersion: 1,
    now: "2026-08-24T10:05:00.000Z",
    generate,
  });
  const duplicate = await createMissionPlanProposal(db, "alice", mission.id, {
    expectedVersion: 1,
    now: "2026-08-24T10:06:00.000Z",
    generate,
  });

  assert.equal(first?.plan.status, "awaiting_approval");
  assert.equal(first?.mission.status, "awaiting_plan_approval");
  assert.equal(duplicate?.plan.id, first?.plan.id);
  assert.equal(calls, 1);
  assert.equal(await getCurrentMissionPlan(db, "mallory", mission.id, 1), null);
});

test("plan review activates only the current owner contract and supports rejection", async () => {
  const { db, mission } = await setup();
  const proposal = await createMissionPlanProposal(db, "alice", mission.id, {
    expectedVersion: 1,
    now: "2026-08-24T10:05:00.000Z",
    generate: async (currentMission, context, options) =>
      normalizeMissionPlanProposal(
        currentMission,
        context,
        {
          summary: "Research public consulting channels using a bounded search.",
          assumptions: ["Permission-based opportunities only."],
          confidenceScore: 0.8,
          actions: [
            {
              id: "search_channels",
              title: "Search consulting channels",
              rationale: "Find public requests that match the selected skill.",
              capabilityId: "web-research",
              toolName: "searchWeb",
              risk: "read",
              parameters: { query: "product strategy consulting", searchType: "general", limit: 5 },
              expectedOutcome: "A sourced shortlist of public opportunities.",
              verification: "artifact",
              evidenceIds: ["memory_1"],
              estimatedModelCostCents: 1,
              externalSpendCents: 0,
            },
          ],
          nextWakeMinutes: 60,
        },
        { planId: options.planId, now: options.now }
      ),
  });
  assert.ok(proposal);

  assert.equal(
    await reviewMissionPlan(db, "mallory", mission.id, {
      action: "approve",
      planId: proposal.plan.id,
      expectedVersion: 1,
    }),
    null
  );
  const approved = await reviewMissionPlan(db, "alice", mission.id, {
    action: "approve",
    planId: proposal.plan.id,
    expectedVersion: 1,
    now: "2026-08-24T10:10:00.000Z",
  });
  assert.equal(approved?.mission.status, "active");
  assert.equal(approved?.mission.approved_plan_version, 1);
  assert.equal(approved?.mission.next_wake_at, null);

  const secondSetup = await setup();
  const secondProposal = await createMissionPlanProposal(
    secondSetup.db,
    "alice",
    secondSetup.mission.id,
    {
      expectedVersion: 1,
      generate: async (currentMission, context, options) =>
        normalizeMissionPlanProposal(currentMission, context, {
          summary: "Research public consulting channels using a bounded search.",
          assumptions: ["Permission-based opportunities only."],
          confidenceScore: 0.8,
          actions: [{
            id: "search_channels",
            title: "Search consulting channels",
            rationale: "Find public requests that match the selected skill.",
            capabilityId: "web-research",
            toolName: "searchWeb",
            risk: "read",
            parameters: { query: "product strategy consulting", searchType: "general", limit: 5 },
            expectedOutcome: "A sourced shortlist of public opportunities.",
            verification: "artifact",
            evidenceIds: ["memory_1"],
            estimatedModelCostCents: 1,
            externalSpendCents: 0,
          }],
          nextWakeMinutes: 60,
        }, { planId: options.planId, now: options.now }),
    }
  );
  assert.ok(secondProposal);
  const rejected = await reviewMissionPlan(
    secondSetup.db,
    "alice",
    secondSetup.mission.id,
    {
      action: "reject",
      planId: secondProposal.plan.id,
      expectedVersion: 1,
    }
  );
  assert.equal(rejected?.mission.status, "draft");
  assert.equal((await getWorkMission(secondSetup.db, "alice", secondSetup.mission.id))?.status, "draft");
});
