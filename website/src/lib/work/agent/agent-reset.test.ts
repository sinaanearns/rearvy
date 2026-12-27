import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "./in-memory-firestore";
import { AGENT_RESET_COLLECTIONS, resetAgent } from "./agent-reset";
import { normalizeWorkMissionCreateInput } from "../missions";

const NOW = "2026-09-30T12:00:00.000Z";

function mission(userId: string) {
  return normalizeWorkMissionCreateInput({
    title: "Research project",
    objective: "Find current public research about a project.",
    successMetrics: [{
      id: "sources", label: "Sources", target: 1, unit: "sources", verification: "artifact",
    }],
    capabilityScope: { abilityIds: ["web-research"], toolNames: ["searchWeb"] },
    schedule: { mode: "manual" },
  }, { userId, now: NOW });
}

test("reset stops live work and deletes only the owner's agent data", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await db.collection(COLLECTIONS.WORK_MISSIONS).doc("m1").set({
    ...mission("owner"), lease_owner: "worker", lease_expires_at: "2026-09-30T13:00:00.000Z",
  });
  await db.collection(COLLECTIONS.WORK_MISSIONS).doc("m2").set(mission("owner"));
  await db.collection(COLLECTIONS.WORK_MISSIONS).doc("theirs").set(mission("other"));
  await db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc("c1").set({ user_id: "owner", mission_id: "m1" });
  await db.collection(COLLECTIONS.WORK_AGENTS).doc("owner").set({ user_id: "owner", name: "Ada" });
  await db.collection(COLLECTIONS.WORK_AGENTS).doc("other").set({ user_id: "other", name: "Bo" });
  await db.collection(COLLECTIONS.WORK_BOUNDARIES).doc("owner").set({ user_id: "owner", rules: [] });
  for (const collection of AGENT_RESET_COLLECTIONS) {
    await db.collection(collection).doc("owned").set({ user_id: "owner" });
    await db.collection(collection).doc("foreign").set({ user_id: "other" });
  }
  // Records that must survive: spend must stay countable, and the invite is an entitlement.
  await db.collection(COLLECTIONS.WORK_AGENT_USAGE).doc("owner__2026-09").set({ user_id: "owner" });
  await db.collection(COLLECTIONS.WORK_AGENT_INVITES).doc("owner").set({ active: true });

  const removedFilesFor: string[] = [];
  const result = await resetAgent(db, "owner", {
    now: NOW,
    resetComputer: async () => ({ deleted: true }),
    deleteAttachments: async (userId) => { removedFilesFor.push(userId); },
  });

  assert.deepEqual(result.failures, []);
  assert.equal(result.missionsDeleted, 2);
  assert.equal(result.computerDeleted, true);
  assert.deepEqual(removedFilesFor, ["owner"]);
  assert.equal(fake.read(COLLECTIONS.WORK_MISSIONS, "m1"), undefined);
  assert.equal(fake.read(COLLECTIONS.WORK_MISSIONS, "m2"), undefined);
  assert.equal(fake.read(COLLECTIONS.WORK_MISSION_CYCLES, "c1"), undefined);
  assert.ok(fake.read(COLLECTIONS.WORK_MISSIONS, "theirs"));
  assert.equal(fake.read(COLLECTIONS.WORK_AGENTS, "owner"), undefined);
  assert.equal(fake.read(COLLECTIONS.WORK_BOUNDARIES, "owner"), undefined);
  assert.ok(fake.read(COLLECTIONS.WORK_AGENTS, "other"));
  for (const collection of AGENT_RESET_COLLECTIONS) {
    assert.equal(fake.read(collection, "owned"), undefined, collection);
    assert.ok(fake.read(collection, "foreign"), collection);
  }
  assert.ok(fake.read(COLLECTIONS.WORK_AGENT_USAGE, "owner__2026-09"));
  assert.ok(fake.read(COLLECTIONS.WORK_AGENT_INVITES, "owner"));
});

test("a failing part is reported and the rest still finishes", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await db.collection(COLLECTIONS.WORK_AGENT_MESSAGES).doc("a").set({ user_id: "owner" });
  const result = await resetAgent(db, "owner", {
    now: NOW,
    resetComputer: async () => { throw new Error("provider down"); },
    deleteAttachments: async () => undefined,
  });
  assert.deepEqual(result.failures, ["cloud computer"]);
  assert.equal(fake.read(COLLECTIONS.WORK_AGENT_MESSAGES, "a"), undefined);
});
