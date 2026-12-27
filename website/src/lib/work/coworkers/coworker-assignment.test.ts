import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { seedBetaInvites, seedPaidAccounts } from "../agent/agent-test-support";
import { createCoworker } from "./coworker-store";
import { assignCoworkerWork } from "./coworker-assignment";
import { retireCoworker } from "./coworker-ecosystem-store";
const request = () => ({ clientId: randomUUID(), instruction: "Build a dropshipping platform with a supplier catalog.", modelCostLimitCents: 500 });

test("concurrent retries create one worker and one mission, and reject changed payloads", async () => {
  const fake = new InMemoryFirestore(); const db = fake.asFirestore(); await seedPaidAccounts(db, "owner");
  const body = { ...request(), newWorker: { name: "Builder", role: "Build and test the storefront." } };
  const results = await Promise.all([assignCoworkerWork(db, "owner", body), assignCoworkerWork(db, "owner", body)]);
  assert.equal(results[0].assignment.id, results[1].assignment.id);
  assert.equal(Object.keys(fake.all(COLLECTIONS.WORK_MISSIONS)).length, 1);
  assert.equal(Object.keys(fake.all(COLLECTIONS.WORK_COWORKERS)).length, 2);
  assert.deepEqual(results.map((r) => r.created).sort(), [false, true]);
  await assert.rejects(assignCoworkerWork(db, "owner", { ...body, instruction: "Build something completely different instead." }), /different work/);
});
test("a team handoff splits the total budget, preserves roles and creates a shared group", async () => {
  const fake = new InMemoryFirestore(); const db = fake.asFirestore(); await seedPaidAccounts(db, "owner");
  const a = await createCoworker(db, "owner", { name: "Researcher" }); const b = await createCoworker(db, "owner", { name: "Developer" });
  const result = await assignCoworkerWork(db, "owner", { ...request(), modelCostLimitCents: 501, workItems: [{ coworkerId: a.id, instruction: "Research suppliers" }, { coworkerId: b.id, instruction: "Build the catalog" }], mode: "continuous", acknowledgeContinuous: true });
  const missions = result.assignment.mission_ids.map((id) => fake.read(COLLECTIONS.WORK_MISSIONS, id)!);
  assert.equal(missions.reduce((sum, m) => sum + (m.budget as { model_cost_limit_cents: number }).model_cost_limit_cents, 0), 501);
  assert.equal(missions.every((m) => m.status === "active"), true);
  assert.match(String(missions[0].objective), /Research suppliers/); assert.match(String(missions[1].objective), /Build the catalog/);
  assert.deepEqual(fake.read(COLLECTIONS.WORK_COWORKER_GROUPS, result.assignment.group_id!)?.member_ids, [a.id, b.id]);
});
test("consent, ownership and retirement failures leave no partial work", async () => {
  const fake = new InMemoryFirestore(); const db = fake.asFirestore(); await seedBetaInvites(db, "owner");
  const a = await createCoworker(db, "owner", { name: "A" }); const b = await createCoworker(db, "owner", { name: "B" });
  const extra = await Promise.all(["C", "D", "E", "F"].map((name) => createCoworker(db, "owner", { name })));
  const body = { ...request(), workItems: [a, b, ...extra].map((w) => ({ coworkerId: w.id, instruction: "Research and build" })), mode: "continuous" };
  await assert.rejects(assignCoworkerWork(db, "owner", body), /Confirm/);
  assert.equal(Object.keys(fake.all(COLLECTIONS.WORK_MISSIONS)).length, 0);
  assert.equal(Object.keys(fake.all(COLLECTIONS.WORK_COWORKER_GROUPS)).length, 0);
  await retireCoworker(db, "owner", a.id, { expectedVersion: 1 });
  await assert.rejects(assignCoworkerWork(db, "owner", { ...request(), workItems: [{ coworkerId: a.id, instruction: "Research" }] }), /retired/);
  const other = await createCoworker(db, "other", { name: "Foreign" });
  await assert.rejects(assignCoworkerWork(db, "owner", { ...request(), workItems: [{ coworkerId: other.id, instruction: "Research" }] }), /not found/);
});
