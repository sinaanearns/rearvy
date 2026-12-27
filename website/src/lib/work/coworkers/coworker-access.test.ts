import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { seedPaidAccounts } from "../agent/agent-test-support";
import { isMissionFullAccessGranted, normalizeWorkMissionDocument } from "../missions";
import { CoworkerValidationError } from "./coworker-model";
import { ensureDefaultCoworker } from "./coworker-store";
import { startCoworkerWork } from "./coworker-work";

const OWNER = "owner";
const JOB = "Keep my listings fresh, answer my leads' questions and tidy my calendar.";

async function setup() {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, OWNER);
  const worker = await ensureDefaultCoworker(db, OWNER);
  return { fake, db, worker };
}

function missions(fake: InMemoryFirestore) {
  return Object.entries(fake.all(COLLECTIONS.WORK_MISSIONS)).map(([id, data]) =>
    normalizeWorkMissionDocument(id, data as Record<string, unknown>)
  );
}

test("asking first is the default when work is handed over", async () => {
  const { db, worker } = await setup();
  const result = await startCoworkerWork(db, OWNER, worker.id, {
    instruction: JOB,
    acknowledgeContinuous: true,
  });
  assert.equal(result.mission.access_level, "ask");
  assert.deepEqual(result.mission.action_policy.auto_allow, ["read", "draft"]);
  assert.equal(isMissionFullAccessGranted(result.mission), false);
});

test("full access needs its own explicit confirmation", async () => {
  const { fake, db, worker } = await setup();
  await assert.rejects(
    startCoworkerWork(db, OWNER, worker.id, {
      instruction: JOB,
      acknowledgeContinuous: true,
      accessLevel: "full",
    }),
    (error) => error instanceof CoworkerValidationError && /Confirm full access/.test(error.message)
  );
  assert.equal(missions(fake).length, 0, "nothing was created without it");
});

test("a worker started with full access just does the routine work and only asks about the critical", async () => {
  const { fake, db, worker } = await setup();
  const result = await startCoworkerWork(db, OWNER, worker.id, {
    instruction: JOB,
    acknowledgeContinuous: true,
    accessLevel: "full",
    acknowledgeFullAccess: true,
  });
  const mission = result.mission;
  assert.equal(result.started, true);
  assert.equal(mission.access_level, "full");
  assert.equal(isMissionFullAccessGranted(mission), true, "the owner's consent is on record");
  assert.deepEqual(mission.action_policy.auto_allow, ["read", "draft", "write"]);
  assert.deepEqual(mission.action_policy.require_approval, ["publish", "financial", "destructive", "admin"]);
  assert.deepEqual(mission.action_policy.deny, ["credential"]);
  assert.equal(mission.budget.external_spend_limit_cents, 0, "it still never spends money on its own");
  assert.equal(mission.schedule.mode, "continuous");

  const note = (Object.values(fake.all(COLLECTIONS.WORK_AGENT_MESSAGES)) as Array<{ role: string; text: string }>)
    .find((message) => message.role === "agent")?.text ?? "";
  assert.match(note, /full access/);
  assert.match(note, /only stops to ask you about the critical things/);
  assert.match(note, /never uses passwords or credentials/);
});

test("full access works with a schedule too, but not with a one-off draft", async () => {
  const { db, worker } = await setup();
  const scheduled = await startCoworkerWork(db, OWNER, worker.id, {
    instruction: `Schedule this work: ${JOB}`,
    mode: "interval",
    intervalMinutes: 30,
    accessLevel: "full",
    acknowledgeFullAccess: true,
  });
  assert.equal(scheduled.mission.access_level, "full");
  assert.equal(scheduled.mission.schedule.mode, "interval");

  await assert.rejects(
    startCoworkerWork(db, OWNER, worker.id, {
      instruction: JOB,
      mode: "manual",
      accessLevel: "full",
      acknowledgeFullAccess: true,
    }),
    (error) => error instanceof CoworkerValidationError && /runs on its own/.test(error.message)
  );
});

test("an unknown access level is refused", async () => {
  const { db, worker } = await setup();
  await assert.rejects(
    startCoworkerWork(db, OWNER, worker.id, {
      instruction: JOB,
      acknowledgeContinuous: true,
      accessLevel: "root",
    }),
    CoworkerValidationError
  );
});
