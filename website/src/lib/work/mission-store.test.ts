import assert from "node:assert/strict";
import test from "node:test";

import type { Firestore } from "firebase-admin/firestore";

import { seedPaidAccounts } from "./agent/agent-test-support";
import {
  controlWorkMission,
  createWorkMission,
  getWorkMission,
  listWorkMissions,
  updateWorkMissionContract,
} from "./mission-store";

type StoredDocument = Record<string, unknown>;

class FakeSnapshot {
  constructor(
    readonly id: string,
    private readonly value: StoredDocument | undefined
  ) {}

  get exists() {
    return Boolean(this.value);
  }

  data() {
    return this.value ? structuredClone(this.value) : undefined;
  }
}

class FakeDocumentReference {
  constructor(
    readonly id: string,
    private readonly documents: Map<string, StoredDocument>
  ) {}

  async get() {
    return new FakeSnapshot(this.id, this.documents.get(this.id));
  }

  async set(value: StoredDocument, options?: { merge?: boolean }) {
    const current = this.documents.get(this.id) ?? {};
    this.documents.set(
      this.id,
      structuredClone(options?.merge ? { ...current, ...value } : value)
    );
  }
}

class FakeQuery {
  private filters: Array<{ field: string; value: unknown }> = [];
  private order: { field: string; direction: "asc" | "desc" } | null = null;
  private resultLimit = 100;

  constructor(protected readonly documents: Map<string, StoredDocument>) {}

  where(field: string, operation: string, value: unknown) {
    assert.equal(operation, "==");
    this.filters.push({ field, value });
    return this;
  }

  orderBy(field: string, direction: "asc" | "desc") {
    this.order = { field, direction };
    return this;
  }

  limit(value: number) {
    this.resultLimit = value;
    return this;
  }

  async get() {
    let rows = Array.from(this.documents.entries()).filter(([, document]) =>
      this.filters.every((filter) => document[filter.field] === filter.value)
    );
    if (this.order) {
      const { field, direction } = this.order;
      rows = rows.sort((left, right) => {
        const comparison = String(left[1][field] ?? "").localeCompare(
          String(right[1][field] ?? "")
        );
        return direction === "desc" ? -comparison : comparison;
      });
    }
    return {
      docs: rows
        .slice(0, this.resultLimit)
        .map(([id, value]) => new FakeSnapshot(id, value)),
    };
  }
}

class FakeCollection extends FakeQuery {
  constructor(
    documents: Map<string, StoredDocument>,
    private readonly nextId: () => string
  ) {
    super(documents);
  }

  doc(id?: string) {
    return new FakeDocumentReference(id ?? this.nextId(), this.documents);
  }
}

class FakeTransaction {
  async get(reference: FakeDocumentReference) {
    return reference.get();
  }

  set(
    reference: FakeDocumentReference,
    value: StoredDocument,
    options?: { merge?: boolean }
  ) {
    return reference.set(value, options);
  }
}

class FakeFirestore {
  private counter = 0;
  private readonly collections = new Map<string, Map<string, StoredDocument>>();

  collection(name: string) {
    let documents = this.collections.get(name);
    if (!documents) {
      documents = new Map();
      this.collections.set(name, documents);
    }
    return new FakeCollection(documents, () => `mission_${++this.counter}`);
  }

  async runTransaction<T>(
    handler: (transaction: FakeTransaction) => Promise<T>
  ): Promise<T> {
    return handler(new FakeTransaction());
  }

  asFirestore() {
    return this as unknown as Firestore;
  }
}

const MISSION_INPUT = {
  title: "Build consulting pipeline",
  objective:
    "Find legitimate consulting opportunities that match my confirmed product engineering skills.",
  successMetrics: [
    {
      id: "qualified-opportunities",
      label: "Qualified opportunities",
      target: 5,
      unit: "opportunities",
      verification: "action_receipt",
    },
  ],
};

test("mission store lists and reads only missions owned by the authenticated user", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const alice = await createWorkMission(db, "alice", MISSION_INPUT, {
    now: "2026-08-24T10:00:00.000Z",
  });
  const bob = await createWorkMission(db, "bob", MISSION_INPUT, {
    now: "2026-08-24T10:01:00.000Z",
  });

  const aliceMissions = await listWorkMissions(db, "alice");

  assert.equal(aliceMissions.length, 1);
  assert.equal(aliceMissions[0]?.id, alice.id);
  assert.equal(aliceMissions[0]?.user_id, "alice");
  assert.equal(await getWorkMission(db, "alice", bob.id), null);
  assert.equal((await getWorkMission(db, "bob", bob.id))?.id, bob.id);
});

test("mission store applies contract updates atomically and rejects stale versions", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const created = await createWorkMission(db, "alice", MISSION_INPUT, {
    now: "2026-08-24T10:00:00.000Z",
  });

  const updated = await updateWorkMissionContract(
    db,
    "alice",
    created.id,
    {
      objective:
        "Find legitimate consulting opportunities using only the selected public research sources.",
    },
    {
      expectedVersion: 1,
      now: "2026-08-24T10:05:00.000Z",
    }
  );

  assert.equal(updated?.version, 2);
  assert.equal(updated?.status, "draft");
  assert.equal(updated?.user_id, "alice");
  await assert.rejects(
    updateWorkMissionContract(
      db,
      "alice",
      created.id,
      { title: "Stale title" },
      { expectedVersion: 1 }
    ),
    /version conflict/i
  );
  assert.equal(
    await updateWorkMissionContract(
      db,
      "mallory",
      created.id,
      { title: "Take ownership" },
      { expectedVersion: 2 }
    ),
    null
  );
});

test("mission controls are owner-scoped, version-aware, and terminal-safe", async () => {
  const fake = new FakeFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "alice", "bob", "mallory");
  const created = await createWorkMission(db, "alice", MISSION_INPUT, {
    now: "2026-08-24T10:00:00.000Z",
  });

  const collection = fake.collection("work_missions");
  await collection.doc(created.id).set(
    {
      status: "running",
      approved_plan_version: 1,
      next_wake_at: null,
      active_cycle_id: "cycle_1",
      lease_owner: "worker_1",
      lease_expires_at: "2026-08-24T10:15:00.000Z",
    },
    { merge: true }
  );
  await fake.collection("work_mission_cycles").doc("cycle_1").set({
    user_id: "alice",
    mission_id: created.id,
    worker_id: "worker_1",
    user_slot_id: "slot_1",
    status: "queued",
  });
  await fake.collection("work_scheduler_leases").doc("slot_1").set({
    owner_id: "worker_1",
    cycle_id: "cycle_1",
    status: "active",
  });

  const paused = await controlWorkMission(db, "alice", created.id, "pause", {
    expectedVersion: 1,
    now: "2026-08-24T10:10:00.000Z",
  });
  const resumed = await controlWorkMission(db, "alice", created.id, "resume", {
    expectedVersion: 1,
    now: "2026-08-24T10:11:00.000Z",
  });
  const canceled = await controlWorkMission(db, "alice", created.id, "cancel", {
    expectedVersion: 1,
    now: "2026-08-24T10:12:00.000Z",
  });

  assert.equal(paused?.status, "paused");
  assert.equal(paused?.next_wake_at, null);
  assert.equal(
    (await fake.collection("work_mission_cycles").doc("cycle_1").get()).data()
      ?.status,
    "skipped"
  );
  assert.equal(
    (await fake.collection("work_scheduler_leases").doc("slot_1").get()).data()
      ?.status,
    "released"
  );
  assert.equal(resumed?.status, "active");
  assert.equal(resumed?.next_wake_at, null);
  assert.equal(canceled?.status, "canceled");
  assert.equal(
    await controlWorkMission(db, "mallory", created.id, "pause", {
      expectedVersion: 1,
    }),
    null
  );
  await assert.rejects(
    controlWorkMission(db, "alice", created.id, "resume", {
      expectedVersion: 1,
    }),
    /cannot transition/i
  );
});
