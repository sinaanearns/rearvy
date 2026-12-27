import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  AgentProfileValidationError,
  ensureAgentProfile,
  renameAgentProfile,
} from "./agent-profile";
import { InMemoryFirestore } from "./in-memory-firestore";

test("agent identity is one owner-scoped profile with versioned edits", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const first = await ensureAgentProfile(db, "owner", { now: "2026-09-30T00:00:00Z" });
  assert.equal(first.name, "Rearvy");
  assert.deepEqual(await ensureAgentProfile(db, "owner"), first);

  const renamed = await renameAgentProfile(db, "owner", {
    name: "  My   Agent  ",
    expectedVersion: 1,
    now: "2026-09-30T01:00:00Z",
  });
  assert.equal(renamed.name, "My Agent");
  assert.equal(renamed.version, 2);
  assert.equal(renamed.created_at, first.created_at);
  assert.equal(fake.read(COLLECTIONS.WORK_AGENTS, "owner")?.name, "My Agent");
  assert.equal(fake.read(COLLECTIONS.WORK_AGENTS, "other"), undefined);

  await assert.rejects(
    renameAgentProfile(db, "owner", { name: "Stale", expectedVersion: 1 }),
    (error) => error instanceof AgentProfileValidationError && error.status === 409
  );
  assert.equal(fake.read(COLLECTIONS.WORK_AGENTS, "owner")?.name, "My Agent");
});

test("agent rename refuses invalid names and missing or foreign profiles", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await assert.rejects(
    renameAgentProfile(db, "owner", { name: "A", expectedVersion: 1 }),
    (error) => error instanceof AgentProfileValidationError && error.status === 404
  );
  await ensureAgentProfile(db, "owner");
  for (const name of ["", "x".repeat(61), 42]) {
    await assert.rejects(
      renameAgentProfile(db, "owner", { name, expectedVersion: 1 }),
      AgentProfileValidationError
    );
  }
  await db.collection(COLLECTIONS.WORK_AGENTS).doc("owner").set({
    user_id: "other",
    tenant_id: "other",
    name: "Other",
    version: 1,
  });
  await assert.rejects(
    renameAgentProfile(db, "owner", { name: "Mine", expectedVersion: 1 }),
    (error) => error instanceof AgentProfileValidationError && error.status === 404
  );
  await assert.rejects(
    ensureAgentProfile(db, "owner"),
    (error) => error instanceof AgentProfileValidationError && error.status === 500
  );
  assert.equal(fake.read(COLLECTIONS.WORK_AGENTS, "owner")?.user_id, "other");
});
