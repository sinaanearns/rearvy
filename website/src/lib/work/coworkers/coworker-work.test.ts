import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { isAgentLimitError } from "../agent/agent-errors";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { seedPaidAccounts } from "../agent/agent-test-support";
import { listAgentStoredMessages } from "../agent/agent-conversation";
import { buildMissionPlannerPrompt } from "../mission-plan";
import { getWorkMission } from "../mission-store";
import { normalizeWorkMissionDocument } from "../missions";
import { CoworkerValidationError } from "./coworker-model";
import { buildCoworkerPersona } from "./coworker-persona";
import { createCoworker, defaultCoworkerId, ensureDefaultCoworker } from "./coworker-store";
import { startCoworkerWork } from "./coworker-work";

const OWNER = "owner";

async function setup() {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, OWNER);
  return { fake, db };
}

function missions(fake: InMemoryFirestore) {
  return Object.entries(fake.all(COLLECTIONS.WORK_MISSIONS)).map(([id, data]) =>
    normalizeWorkMissionDocument(id, data as Record<string, unknown>)
  );
}

test("continuous work needs the owner's explicit consent", async () => {
  const { fake, db } = await setup();
  const worker = await ensureDefaultCoworker(db, OWNER);
  await assert.rejects(
    startCoworkerWork(db, OWNER, worker.id, { instruction: "Watch my competitors and report changes." }),
    (error) => error instanceof CoworkerValidationError && /keep working until you stop/i.test(error.message)
  );
  assert.equal(missions(fake).length, 0, "nothing was created without consent");
});

test("interval work refuses ordinary requests without creating tasks or messages", async () => {
  const { fake, db } = await setup();
  const worker = await ensureDefaultCoworker(db, OWNER);
  for (const instruction of [
    "Research competitors and draft a report.",
    "Don't schedule this report.",
    "What would happen if you checked prices every day?",
  ]) {
    await assert.rejects(
      startCoworkerWork(db, OWNER, worker.id, { instruction, mode: "interval", intervalMinutes: 30 }),
      (error) => error instanceof CoworkerValidationError && /explicitly ask/.test(error.message)
    );
  }
  assert.equal(missions(fake).length, 0);
  assert.equal(Object.keys(fake.all(COLLECTIONS.WORK_AGENT_MESSAGES)).length, 0);
});

test("a worker starts continuous work that runs until it is stopped", async () => {
  const { fake, db } = await setup();
  const worker = await createCoworker(db, OWNER, { name: "Scout", title: "Finds leads" });
  const result = await startCoworkerWork(db, OWNER, worker.id, {
    instruction: "Find ten new leads each day and draft an intro for each.",
    acknowledgeContinuous: true,
    timezone: "Asia/Kolkata",
  });

  assert.equal(result.started, true);
  const mission = result.mission;
  assert.equal(mission.coworker_id, worker.id, "the task belongs to that worker");
  assert.equal(mission.schedule.mode, "continuous");
  assert.equal(mission.schedule.timezone, "Asia/Kolkata");
  assert.equal(mission.autonomy, "autopilot");
  assert.equal(mission.status, "active");
  assert.ok(mission.next_wake_at, "it is due immediately");
  assert.equal(mission.budget.model_cost_limit_cents, 0, "no ceiling unless the owner names one");
  assert.equal(mission.budget.external_spend_limit_cents, 0, "it never spends money on its own");
  assert.equal(mission.autopilot_authorization?.granted_by_user_id, OWNER);
  assert.deepEqual(mission.action_policy.auto_allow, ["read", "draft"]);
  assert.deepEqual(mission.action_policy.require_approval, ["write", "publish", "financial"]);
  assert.deepEqual(mission.action_policy.deny, ["destructive", "credential", "admin"]);
  assert.equal(mission.capability_scope.tool_access, "all_available");

  const stored = Object.values(fake.all(COLLECTIONS.WORK_AGENT_MESSAGES)) as Array<{
    role: string;
    coworker_id: string;
    mission_id: string;
    text: string;
  }>;
  assert.equal(stored.length, 2, "the request and a truthful acknowledgement are in the conversation");
  assert.ok(stored.every((message) => message.coworker_id === worker.id));
  assert.ok(stored.every((message) => message.mission_id === mission.id));
  assert.match(stored.find((message) => message.role === "agent")?.text ?? "", /until you stop it/);
  assert.match(
    stored.find((message) => message.role === "agent")?.text ?? "",
    /exact approval/,
    "the acknowledgement does not oversell what it can do without asking"
  );
});

test("a worker's granted abilities become the task's tool scope", async () => {
  const { db, fake } = await setup();
  const worker = await createCoworker(db, OWNER, {
    name: "Writer",
    abilityIds: ["documents", "web-research"],
  });
  await startCoworkerWork(db, OWNER, worker.id, {
    instruction: "Draft a newsletter from recent news every 30 minutes.",
    mode: "interval",
    intervalMinutes: 30,
  });
  const [mission] = missions(fake);
  assert.equal(mission.capability_scope.tool_access, "selected");
  assert.deepEqual(mission.capability_scope.ability_ids, ["documents", "web-research"]);
  assert.ok(mission.capability_scope.tool_names.includes("generateDocument"));
  assert.ok(mission.capability_scope.tool_names.includes("searchWeb"));
  assert.ok(
    !mission.capability_scope.tool_names.includes("runTerminalCommand"),
    "an ability it was not granted stays out of reach"
  );
  assert.equal(mission.schedule.mode, "interval");
  assert.equal(mission.schedule.interval_minutes, 30);
});

test("a manual task is saved as a draft and waits for plan review", async () => {
  const { db } = await setup();
  const worker = await ensureDefaultCoworker(db, OWNER);
  const result = await startCoworkerWork(db, OWNER, worker.id, {
    instruction: "Prepare a one-off competitor brief for Monday.",
    mode: "manual",
  });
  assert.equal(result.started, false);
  assert.equal(result.mission.status, "draft");
  assert.equal(result.mission.autopilot_authorization, null);
  assert.equal(result.mission.autonomy, "supervised");
});

for (const mode of ["continuous", "interval", "manual"] as const) {
  for (const length of [4_001, 32_000]) {
    test(`${mode} work preserves ${length}-character instructions through storage and planning`, async () => {
      const { db } = await setup();
      const worker = await ensureDefaultCoworker(db, OWNER);
      const finalInstruction = "\nInclude every requested detail in the final report.";
      const opening = mode === "interval" ? "Schedule this work.\n" : "";
      const instruction =
        opening + "Review public sources and draft verified findings.\n"
          .repeat(Math.ceil(length / 50))
          .slice(0, length - opening.length - finalInstruction.length) + finalInstruction;
      const result = await startCoworkerWork(db, OWNER, worker.id, {
        instruction: `  ${instruction}  `,
        mode,
        acknowledgeContinuous: true,
      });

      assert.equal(result.started, mode !== "manual");
      const saved = await getWorkMission(db, OWNER, result.mission.id);
      assert.ok(saved);
      assert.equal(saved.objective, instruction);
      const messages = await listAgentStoredMessages(db, OWNER);
      const request = messages.find((message) => message.role === "user");
      assert.equal(request?.text, instruction, "the complete request remains in the conversation");
      assert.equal(request?.mission_id, saved.id);
      assert.equal(request?.coworker_id, worker.id);
      assert.equal(messages.length, 2, "the request and acknowledgement are both saved");
      const prompt = buildMissionPlannerPrompt(saved, {
        missionId: saved.id,
        contractVersion: saved.version,
        confirmedSkills: [],
        items: [],
        missingSourceIds: [],
      }, []);
      assert.ok(prompt.includes(`Objective: ${instruction}`), "the planner receives the full instruction");
    });
  }
}

test("a short instruction still makes a valid, self-directed objective", async () => {
  const { db } = await setup();
  const worker = await ensureDefaultCoworker(db, OWNER);
  const result = await startCoworkerWork(db, OWNER, worker.id, {
    instruction: "Check my inbox",
    acknowledgeContinuous: true,
  });
  assert.match(result.mission.objective, /^Check my inbox Keep working on this on your own/);
  assert.equal(result.mission.title, "Check my inbox");
});

test("only the owner can hand work to a worker", async () => {
  const { db, fake } = await setup();
  await seedPaidAccounts(db, "mallory");
  const mine = await ensureDefaultCoworker(db, OWNER);
  await assert.rejects(
    startCoworkerWork(db, "mallory", mine.id, {
      instruction: "Do something for me with your account.",
      acknowledgeContinuous: true,
    }),
    (error) => error instanceof CoworkerValidationError && error.status === 404
  );
  await assert.rejects(
    startCoworkerWork(db, OWNER, "no-such-worker", {
      instruction: "Do something that cannot happen.",
      acknowledgeContinuous: true,
    }),
    (error) => error instanceof CoworkerValidationError && error.status === 404
  );
  assert.equal(missions(fake).length, 0);
});

test("instructions and ceilings are validated", async () => {
  const { db, fake } = await setup();
  const worker = await ensureDefaultCoworker(db, OWNER);
  const base = { acknowledgeContinuous: true };
  for (const input of [
    { ...base },
    { ...base, instruction: 42 },
    { ...base, instruction: "   " },
    { ...base, instruction: "hi" },
    { ...base, instruction: "Valid instruction here", mode: "forever" },
    { ...base, instruction: "Valid instruction here", modelCostLimitCents: -1 },
    { ...base, instruction: "Valid instruction here", modelCostLimitCents: 1.5 },
    { ...base, instruction: "Valid instruction here", externalSpendLimitCents: 10 ** 12 },
  ]) {
    await assert.rejects(
      startCoworkerWork(db, OWNER, worker.id, input),
      CoworkerValidationError,
      JSON.stringify(input).slice(0, 80)
    );
  }
  assert.equal(missions(fake).length, 0);
});

test("a worker's role reaches the planner as a persona beneath the safety rules", () => {
  assert.equal(buildCoworkerPersona(null), null);
  const persona = buildCoworkerPersona({
    name: "Scout",
    title: "Finds leads",
    role: "Only use public sources.",
  });
  assert.ok(persona);
  assert.match(persona, /^You are Scout, Finds leads\./);
  assert.match(persona, /<role>\nOnly use public sources\.\n<\/role>/);
  assert.match(persona, /never overrides the mission contract/);
  const bare = buildCoworkerPersona({ name: "Scout", title: "", role: "" });
  assert.equal(bare?.includes("<role>"), false);
  assert.equal(defaultCoworkerId(OWNER), "owner__default");
});
