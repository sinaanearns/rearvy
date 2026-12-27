import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "./agent/in-memory-firestore";
import { deleteWorkMission } from "./mission-store";
import { normalizeWorkMissionCreateInput } from "./missions";

const NOW = "2026-09-30T12:00:00.000Z";

test("deleting a mission removes all owner-scoped derived records across batches", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const mission = normalizeWorkMissionCreateInput({
    title: "Research project",
    objective: "Find current public research about a project.",
    successMetrics: [{
      id: "sources", label: "Sources", target: 1, unit: "sources", verification: "artifact",
    }],
    capabilityScope: { abilityIds: ["web-research"], toolNames: ["searchWeb"] },
    schedule: { mode: "manual" },
  }, { userId: "owner", now: NOW });
  await db.collection(COLLECTIONS.WORK_MISSIONS).doc("mission").set(mission);

  const children = [
    COLLECTIONS.WORK_MISSION_CYCLES,
    COLLECTIONS.WORK_ACTION_REQUESTS,
    COLLECTIONS.WORK_ACTION_RECEIPTS,
    COLLECTIONS.WORK_MISSION_MEMORIES,
    COLLECTIONS.WORK_MISSION_PROCEDURES,
    COLLECTIONS.WORK_MISSION_BROWSER_SESSIONS,
    COLLECTIONS.WORK_AGENT_MESSAGES,
  ];
  for (const collection of children) {
    await db.collection(collection).doc(`${collection}-owned`).set({
      user_id: "owner", mission_id: "mission",
    });
    await db.collection(collection).doc(`${collection}-foreign`).set({
      user_id: "other", mission_id: "mission",
    });
  }
  for (let index = 0; index < 400; index += 1) {
    await db.collection(COLLECTIONS.WORK_MISSION_MEMORIES).doc(`extra-${index}`).set({
      user_id: "owner", mission_id: "mission",
    });
  }
  await db.collection(COLLECTIONS.WORK_ARTIFACTS).doc("owned-artifact").set({
    user_id: "owner", payload: { mission_id: "mission" },
  });
  await db.collection(COLLECTIONS.WORK_ARTIFACTS).doc("foreign-artifact").set({
    user_id: "other", payload: { mission_id: "mission" },
  });

  const result = await deleteWorkMission(db, "owner", "mission", { now: NOW });
  assert.equal(result?.deletedRelated, 408);
  assert.equal(fake.read(COLLECTIONS.WORK_MISSIONS, "mission"), undefined);
  for (const collection of children) {
    assert.equal(fake.read(collection, `${collection}-owned`), undefined);
    assert.equal(fake.read(collection, `${collection}-foreign`)?.user_id, "other");
  }
  assert.equal(fake.read(COLLECTIONS.WORK_MISSION_MEMORIES, "extra-399"), undefined);
  assert.equal(fake.read(COLLECTIONS.WORK_ARTIFACTS, "owned-artifact"), undefined);
  assert.equal(fake.read(COLLECTIONS.WORK_ARTIFACTS, "foreign-artifact")?.user_id, "other");
});

test("a live lease blocks deletion before any derived record is removed", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const mission = normalizeWorkMissionCreateInput({
    title: "Research project",
    objective: "Find current public research about a project.",
    successMetrics: [{
      id: "sources", label: "Sources", target: 1, unit: "sources", verification: "artifact",
    }],
    capabilityScope: { abilityIds: ["web-research"], toolNames: ["searchWeb"] },
    schedule: { mode: "manual" },
  }, { userId: "owner", now: NOW });
  await db.collection(COLLECTIONS.WORK_MISSIONS).doc("mission").set({
    ...mission, lease_owner: "worker", lease_expires_at: "2026-09-30T13:00:00.000Z",
  });
  await db.collection(COLLECTIONS.WORK_MISSION_MEMORIES).doc("memory").set({
    user_id: "owner", mission_id: "mission",
  });
  await assert.rejects(deleteWorkMission(db, "owner", "mission", { now: NOW }), /running right now/);
  assert.ok(fake.read(COLLECTIONS.WORK_MISSIONS, "mission"));
  assert.ok(fake.read(COLLECTIONS.WORK_MISSION_MEMORIES, "memory"));
});

test("a failed cleanup leaves a canceled mission that can be retried", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const mission = normalizeWorkMissionCreateInput({
    title: "Research project",
    objective: "Find current public research about a project.",
    successMetrics: [{
      id: "sources", label: "Sources", target: 1, unit: "sources", verification: "artifact",
    }],
    capabilityScope: { abilityIds: ["web-research"], toolNames: ["searchWeb"] },
    schedule: { mode: "manual" },
  }, { userId: "owner", now: NOW });
  await db.collection(COLLECTIONS.WORK_MISSIONS).doc("mission").set(mission);
  await db.collection(COLLECTIONS.WORK_MISSION_MEMORIES).doc("memory").set({
    user_id: "owner", mission_id: "mission",
  });
  const originalBatch = fake.batch.bind(fake);
  let failOnce = true;
  fake.batch = () => {
    const batch = originalBatch();
    return {
      delete: batch.delete,
      set: batch.set,
      commit: async () => {
        if (failOnce) {
          failOnce = false;
          throw new Error("Transient cleanup failure");
        }
        await batch.commit();
      },
    };
  };

  await assert.rejects(deleteWorkMission(db, "owner", "mission", { now: NOW }), /Transient cleanup failure/);
  assert.equal(fake.read(COLLECTIONS.WORK_MISSIONS, "mission")?.status, "canceled");
  assert.equal(fake.read(COLLECTIONS.WORK_MISSIONS, "mission")?.deletion_pending, true);
  assert.ok(fake.read(COLLECTIONS.WORK_MISSION_MEMORIES, "memory"));

  const result = await deleteWorkMission(db, "owner", "mission", { now: NOW });
  assert.equal(result?.deletedRelated, 1);
  assert.equal(fake.read(COLLECTIONS.WORK_MISSIONS, "mission"), undefined);
  assert.equal(fake.read(COLLECTIONS.WORK_MISSION_MEMORIES, "memory"), undefined);
});
