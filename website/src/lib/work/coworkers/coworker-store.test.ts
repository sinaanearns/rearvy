import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { renameAgentProfile } from "../agent/agent-profile";
import { COWORKER_LIMIT, CoworkerValidationError } from "./coworker-model";
import {
  createCoworker,
  defaultCoworkerId,
  deleteCoworker,
  duplicateCoworker,
  ensureDefaultCoworker,
  getCoworker,
  listCoworkers,
  setCoworkerFlag,
  updateCoworker,
} from "./coworker-store";

const NOW = "2026-10-02T09:00:00.000Z";

function setup() {
  const fake = new InMemoryFirestore();
  return { fake, db: fake.asFirestore() };
}

test("the default worker is the owner's existing agent, created once", async () => {
  const { fake, db } = setup();
  await renameAgentProfile(db, "owner", { name: "x", expectedVersion: 1 }).catch(() => undefined);
  const first = await ensureDefaultCoworker(db, "owner", { now: NOW });
  assert.equal(first.id, defaultCoworkerId("owner"));
  assert.equal(first.is_default, true);
  assert.equal(first.name, "Rearvy", "named after the personal agent that already exists");
  assert.equal(first.ability_ids, null, "the default worker may use every ability");
  assert.deepEqual(await ensureDefaultCoworker(db, "owner"), first);
  assert.equal(Object.keys(fake.all(COLLECTIONS.WORK_COWORKERS)).length, 1);
});

test("a roster lists the default first and only the owner's workers", async () => {
  const { db } = setup();
  const mine = await createCoworker(
    db,
    "owner",
    { name: "Researcher", title: "Finds things", role: "Cite every source." },
    { now: NOW }
  );
  await createCoworker(db, "someone-else", { name: "Intruder" }, { now: NOW });

  const roster = await listCoworkers(db, "owner");
  assert.deepEqual(
    roster.map((worker) => worker.name),
    ["Rearvy", "Researcher"]
  );
  assert.equal(roster.every((worker) => worker.user_id === "owner"), true);
  assert.equal(await getCoworker(db, "owner", mine.id).then((w) => w?.title), "Finds things");
  assert.equal(
    await getCoworker(db, "someone-else", mine.id),
    null,
    "another account cannot read a worker it does not own"
  );
});

test("a worker validates what it is given", async () => {
  const { db } = setup();
  const bad: Array<Record<string, unknown>> = [
    {},
    { name: "" },
    { name: "x".repeat(61) },
    { name: 42 },
    { name: "Fine", title: "t".repeat(81) },
    { name: "Fine", role: "r".repeat(2_001) },
    { name: "Fine", abilityIds: ["not-an-ability"] },
    { name: "Fine", abilityIds: "web-research" },
    { name: "Fine", computer: "mainframe" },
    { name: "Bad\u0000name" },
  ];
  for (const input of bad) {
    await assert.rejects(
      createCoworker(db, "owner", input),
      CoworkerValidationError,
      JSON.stringify(input)
    );
  }
  const ok = await createCoworker(db, "owner", {
    name: "  Ops   Lead ",
    abilityIds: ["web-research", "documents", "web-research"],
    computer: "cloud",
  });
  assert.equal(ok.name, "Ops Lead");
  assert.deepEqual(ok.ability_ids, ["web-research", "documents"]);
  assert.equal(ok.computer, "cloud");
});

test("a roster has a ceiling", async () => {
  const { db } = setup();
  for (let index = 1; index < COWORKER_LIMIT; index += 1) {
    await createCoworker(db, "owner", { name: `Worker ${index}` });
  }
  await assert.rejects(
    createCoworker(db, "owner", { name: "One too many" }),
    (error) => error instanceof CoworkerValidationError && error.status === 409
  );
});

test("edits are versioned so a stale window cannot overwrite a newer one", async () => {
  const { db } = setup();
  const worker = await createCoworker(db, "owner", { name: "Analyst" }, { now: NOW });
  const edited = await updateCoworker(db, "owner", worker.id, {
    expectedVersion: 1,
    patch: { title: "Reads the numbers" },
    now: "2026-10-02T10:00:00.000Z",
  });
  assert.equal(edited.version, 2);
  assert.equal(edited.title, "Reads the numbers");
  assert.equal(edited.name, "Analyst", "fields not sent are left alone");

  await assert.rejects(
    updateCoworker(db, "owner", worker.id, { expectedVersion: 1, patch: { title: "Stale" } }),
    (error) => error instanceof CoworkerValidationError && error.status === 409
  );
  await assert.rejects(
    updateCoworker(db, "intruder", worker.id, { expectedVersion: 2, patch: { title: "Mine now" } }),
    (error) => error instanceof CoworkerValidationError && error.status === 404
  );
  assert.equal((await getCoworker(db, "owner", worker.id))?.title, "Reads the numbers");
});

test("renaming the default worker renames the personal agent too", async () => {
  const { fake, db } = setup();
  const base = await ensureDefaultCoworker(db, "owner", { now: NOW });
  await updateCoworker(db, "owner", base.id, {
    expectedVersion: 1,
    patch: { name: "Jarvis" },
  });
  assert.equal(fake.read(COLLECTIONS.WORK_AGENTS, "owner")?.name, "Jarvis");
  assert.equal(fake.read(COLLECTIONS.WORK_AGENTS, "owner")?.version, 2);
});

test("pinning and hiding are independent personal toggles", async () => {
  const { db } = setup();
  const worker = await createCoworker(db, "owner", { name: "Scout" }, { now: NOW });
  const hidden = await setCoworkerFlag(db, "owner", worker.id, "hide", { now: NOW });
  assert.ok(hidden.hidden_at);
  const pinnedWhileHidden = await setCoworkerFlag(db, "owner", worker.id, "pin", { now: NOW });
  assert.ok(pinnedWhileHidden.pinned_at && pinnedWhileHidden.hidden_at, "pinning keeps it hidden");
  const unhidden = await setCoworkerFlag(db, "owner", worker.id, "unhide", { now: NOW });
  assert.equal(unhidden.hidden_at, null);
  assert.ok(unhidden.pinned_at, "unhiding keeps it pinned");
  assert.equal(unhidden.version, worker.version, "a toggle does not bump the edit version");

  await assert.rejects(
    setCoworkerFlag(db, "owner", defaultCoworkerId("owner"), "hide"),
    (error) => error instanceof CoworkerValidationError && error.status === 409
  );
});

test("duplicating copies the role, not the identity", async () => {
  const { db } = setup();
  const original = await createCoworker(db, "owner", {
    name: "Support",
    title: "Answers customers",
    role: "Be brief.",
    abilityIds: ["web-research"],
    computer: "pc",
  });
  await setCoworkerFlag(db, "owner", original.id, "pin");
  const copy = await duplicateCoworker(db, "owner", original.id);
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.name, "Support (copy)");
  assert.equal(copy.role, "Be brief.");
  assert.deepEqual(copy.ability_ids, ["web-research"]);
  assert.equal(copy.pinned_at, null, "a copy is not pinned");
  assert.equal(copy.is_default, false);
  assert.notEqual(copy.avatar_seed, original.avatar_seed);
});

test("a worker is deleted even with unfinished tasks, which are canceled", async () => {
  const { fake, db } = setup();
  const worker = await createCoworker(db, "owner", { name: "Closer" });
  await fake.collection(COLLECTIONS.WORK_MISSIONS).doc("m1").set({
    user_id: "owner",
    coworker_id: worker.id,
    status: "sleeping",
  });
  await deleteCoworker(db, "owner", worker.id);
  assert.equal(await getCoworker(db, "owner", worker.id), null);
  const mission = await fake.collection(COLLECTIONS.WORK_MISSIONS).doc("m1").get();
  assert.equal(mission.data()?.status, "canceled");
});

test("the default worker can be deleted and stays gone from the roster", async () => {
  const { db } = setup();
  const first = await ensureDefaultCoworker(db, "owner");
  await deleteCoworker(db, "owner", defaultCoworkerId("owner"));
  assert.equal(await getCoworker(db, "owner", first.id), null);
  assert.deepEqual(await listCoworkers(db, "owner"), []);
  const other = await createCoworker(db, "owner", { name: "Closer" });
  assert.deepEqual((await listCoworkers(db, "owner")).map((c) => c.id), [other.id]);
  const again = await ensureDefaultCoworker(db, "owner");
  assert.equal(again.id, first.id, "asking for it explicitly brings it back");
});
