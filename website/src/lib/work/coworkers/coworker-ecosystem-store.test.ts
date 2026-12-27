import assert from "node:assert/strict";
import test from "node:test";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { seedPaidAccounts } from "../agent/agent-test-support";
import { createCoworker, getCoworker } from "./coworker-store";
import { breedCoworkers, changeCoworkerMembership, getCoworkerEcosystem, retireCoworker, reviewCoworkerWork, saveCoworkerGroup, shareCoworkerQuality } from "./coworker-ecosystem-store";
import { createWorkMission, controlWorkMission } from "../mission-store";
import { buildCoworkerMissionInput } from "./coworker-start";

async function setup() {
  const fake = new InMemoryFirestore(); const db = fake.asFirestore();
  await seedPaidAccounts(db, "owner");
  const left = await createCoworker(db, "owner", { name: "Scout", role: "Check sources.", abilityIds: ["web-research", "documents"] });
  const right = await createCoworker(db, "owner", { name: "Writer", role: "Write clearly.", abilityIds: ["documents"] });
  return { fake, db, left, right };
}
async function completedWork(s: Awaited<ReturnType<typeof setup>>, worker = s.left, index = 1) {
  const mission = await createWorkMission(s.db, "owner", buildCoworkerMissionInput(worker, { instruction: "Research and prepare a detailed report.", mode: "manual", timezone: "UTC", modelCostLimitCents: 500, externalSpendLimitCents: 0 }), { coworkerId: worker.id });
  const cycleId = `cycle${index}`; const receiptId = `receipt${index}`;
  await s.db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc(cycleId).set({ user_id: "owner", tenant_id: "owner", mission_id: mission.id, status: "completed", finished_at: "2026-10-02T09:00:00.000Z", receipt_ids: [receiptId] });
  await s.db.collection(COLLECTIONS.WORK_ACTION_RECEIPTS).doc(receiptId).set({ user_id: "owner", tenant_id: "owner", mission_id: mission.id, cycle_id: cycleId, status: "succeeded", capability_id: "documents", finished_at: "2026-10-02T09:00:00.000Z" });
  return { mission, cycleId, receiptId };
}
test("groups support atomic join, leave, move and stale-edit rejection", async () => {
  const s = await setup();
  const a = await saveCoworkerGroup(s.db, "owner", { name: "Research", memberIds: [s.left.id] });
  const b = await saveCoworkerGroup(s.db, "owner", { name: "Launch", memberIds: [s.right.id] });
  await changeCoworkerMembership(s.db, "owner", { coworkerId: s.left.id, groupId: b.id, action: "join", leaveGroupId: a.id, expectedVersion: b.version });
  const groups = (await getCoworkerEcosystem(s.db, "owner")).groups;
  assert.deepEqual(groups.find((g) => g.id === a.id)?.member_ids, []);
  assert.deepEqual(groups.find((g) => g.id === b.id)?.member_ids, [s.right.id, s.left.id]);
  await assert.rejects(changeCoworkerMembership(s.db, "owner", { coworkerId: s.left.id, groupId: b.id, action: "leave", expectedVersion: b.version }), /changed/);
  await assert.rejects(saveCoworkerGroup(s.db, "stranger", { name: "Stolen", memberIds: [s.left.id] }), /not found/);
});
test("a bred worker inherits proven lessons and roles without expanding abilities", async () => {
  const s = await setup(); const work = await completedWork(s);
  const lesson = await shareCoworkerQuality(s.db, "owner", { coworkerId: s.left.id, cycleId: work.cycleId, abilityId: "documents", lesson: "Verify supplier details before drafting the catalog.", shared: false });
  assert.equal((await shareCoworkerQuality(s.db, "owner", { coworkerId: s.left.id, cycleId: work.cycleId, abilityId: "documents", lesson: lesson.lesson, shared: false })).id, lesson.id);
  const child = await breedCoworkers(s.db, "owner", { parentIds: [s.left.id, s.right.id], name: "Launch" });
  assert.deepEqual(child.ability_ids, ["documents"]); assert.deepEqual(child.quality_ids, [lesson.id]);
  assert.equal(child.generation, 2); assert.match(child.role, /Check sources/); assert.match(child.role, /Write clearly/);
  await assert.rejects(breedCoworkers(s.db, "owner", { parentIds: [s.left.id, s.left.id], name: "Bad" }), /different/);
  await assert.rejects(shareCoworkerQuality(s.db, "owner", { coworkerId: s.right.id, cycleId: work.cycleId, abilityId: "documents", lesson: "Stolen" }), /does not belong/);
  await assert.rejects(shareCoworkerQuality(s.db, "owner", { coworkerId: s.left.id, cycleId: work.cycleId, abilityId: "web-research", lesson: "No receipt" }), /no successful/);
});
test("retirement cancels unfinished work, leaves groups and blocks new or resumed authority", async () => {
  const s = await setup(); const work = await completedWork(s);
  await saveCoworkerGroup(s.db, "owner", { name: "Team", memberIds: [s.left.id, s.right.id] });
  const retired = await retireCoworker(s.db, "owner", s.left.id, { expectedVersion: s.left.version });
  assert.ok(retired.retired_at); assert.equal(s.fake.read(COLLECTIONS.WORK_MISSIONS, work.mission.id)?.status, "canceled");
  assert.deepEqual((await getCoworkerEcosystem(s.db, "owner")).groups[0].member_ids, [s.right.id]);
  assert.equal(s.fake.read(COLLECTIONS.WORK_MISSION_CYCLES, work.cycleId)?.status, "completed", "history is retained");
  await assert.rejects(controlWorkMission(s.db, "owner", work.mission.id, "resume", { expectedVersion: 1 }), /retired/);
  await assert.rejects(createWorkMission(s.db, "owner", buildCoworkerMissionInput(s.left, { instruction: "Prepare another detailed supplier report.", mode: "manual", timezone: "UTC", modelCostLimitCents: 100, externalSpendLimitCents: 0 }), { coworkerId: s.left.id }), /retired/);
  await assert.rejects(breedCoworkers(s.db, "owner", { parentIds: [s.left.id, s.right.id], name: "Bad" }), /retired/);
});
test("only the owner's reviewed completed work can trigger evidence-based retirement", async () => {
  const s = await setup();
  const one = await completedWork(s, s.left, 1);
  for (let i = 0; i < 3; i++) await reviewCoworkerWork(s.db, "owner", { coworkerId: s.left.id, cycleId: one.cycleId, useful: false, retireIfUnhelpful: true });
  assert.equal((await getCoworker(s.db, "owner", s.left.id))?.retired_at, null);
  for (let i = 2; i <= 3; i++) {
    const work = await completedWork(s, s.left, i);
    await reviewCoworkerWork(s.db, "owner", { coworkerId: s.left.id, cycleId: work.cycleId, useful: false, retireIfUnhelpful: true });
  }
  assert.ok((await getCoworker(s.db, "owner", s.left.id))?.retired_at);
  await assert.rejects(reviewCoworkerWork(s.db, "stranger", { coworkerId: s.right.id, cycleId: one.cycleId, useful: false }), /not found/);
});
