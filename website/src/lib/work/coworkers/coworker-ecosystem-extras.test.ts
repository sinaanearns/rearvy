import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { seedPaidAccounts } from "../agent/agent-test-support";
import { normalizeWorkMissionCreateInput, normalizeWorkMissionDocument } from "../missions";
import { runWithPreferredProviders } from "./coworker-ai";
import { shouldOfferSlaveAssignment } from "./coworker-chat";
import { cullUselessWorkers, handOffWork, HANDOFF_LIVE_LIMIT } from "./coworker-handoff";
import { normalizeCoworkerAiProviders, CoworkerValidationError, type Coworker } from "./coworker-model";
import { assessCull, CULL_AFTER_IDLE_CYCLES, neededAbilities, rankWorkersForWork } from "./coworker-selection";
import { createCoworker, ensureDefaultCoworker, getCoworker, updateCoworker } from "./coworker-store";

const NOW = "2026-10-02T09:00:00.000Z";

function mission(id: string, coworkerId: string, overrides: Partial<WorkMission> = {}): WorkMission {
  return {
    id,
    ...normalizeWorkMissionCreateInput(
      {
        title: `Mission ${id}`,
        objective: "Keep researching and drafting follow-ups for my open leads until told to stop.",
        objectiveMode: "adaptive",
        successMetrics: [],
      },
      { userId: "owner", now: NOW }
    ),
    coworker_id: coworkerId,
    ...overrides,
  };
}

function worker(id: string, fields: Partial<Coworker> = {}): Coworker {
  return {
    id, user_id: "owner", tenant_id: "owner", version: 1, name: id, title: "", role: "",
    avatar_seed: id, ability_ids: null, computer: "auto", is_default: false, pinned_at: null,
    hidden_at: null, created_at: NOW, updated_at: NOW, ...fields,
  };
}

test("work the owner would hand over is recognised, questions and chatter are not", () => {
  for (const text of ["find me clients", "start promoting my products", "Get me investors for my startup", "find leads for my agency"]) {
    assert.equal(shouldOfferSlaveAssignment(text), true, text);
  }
  for (const text of ["what is a good way to find clients", "how do I promote my product?", "thanks", "is my business doing well", "explain how investors think"]) {
    assert.equal(shouldOfferSlaveAssignment(text), false, text);
  }
});

test("the best worker for the work is chosen from fit, abilities and record, and never a retired one", () => {
  const researcher = worker("scout", { title: "Researcher finds leads", role: "Find investors and clients", ability_ids: ["web-research", "documents"] });
  const coder = worker("forge", { title: "Engineer", role: "Build and fix code", ability_ids: ["cloud-computer"] });
  const idle = worker("quill", { title: "Writer", ability_ids: ["documents"] });
  const retired = worker("gone", { title: "Researcher finds leads", ability_ids: ["web-research"], retired_at: NOW });
  const ranked = rankWorkersForWork(
    "find me investors and clients for my startup",
    [researcher, coder, idle, retired].map((entry) => ({ worker: entry, missions: [] }))
  );
  assert.equal(ranked[0].worker.id, "scout");
  assert.ok(ranked[0].reasons.length > 0);
  assert.ok(!ranked.some((entry) => entry.worker.id === "gone"), "a retired worker is never chosen");
  assert.deepEqual(neededAbilities("write a script and test it").sort(), ["cloud-computer", "documents"].sort());

  const proven = rankWorkersForWork("find clients", [
    { worker: worker("a", { created_at: "2026-01-01T00:00:00.000Z" }), missions: [mission("m1", "a", { usage: { ...mission("x", "a").usage, cycles: 10, actions: 9 } })] },
    { worker: worker("b", { created_at: "2026-01-01T00:00:00.000Z" }), missions: [mission("m2", "b", { usage: { ...mission("x", "b").usage, cycles: 10, actions: 0 } })] },
  ]);
  assert.equal(proven[0].worker.id, "a", "a worker with a better record wins a tie on fit");
  const excluded = rankWorkersForWork("find clients", [{ worker: worker("a"), missions: [] }, { worker: worker("b"), missions: [] }], { excludeIds: ["a"] });
  assert.deepEqual(excluded.map((entry) => entry.worker.id), ["b"], "work is not handed straight back");
});

test("only a worker that really ran and achieved nothing is culled", () => {
  const stuck = (cycles: number, idle: number, status: WorkMission["status"] = "sleeping") =>
    mission("m", "w", { status, no_progress_cycles: idle, usage: { ...mission("x", "w").usage, cycles } });
  const w = { id: "w", is_default: false, retired_at: null };

  assert.equal(assessCull(w, [stuck(CULL_AFTER_IDLE_CYCLES, CULL_AFTER_IDLE_CYCLES)]).cull, true);
  const verdict = assessCull(w, [stuck(12, 12)]);
  assert.equal(verdict.cull && /produced nothing/.test(verdict.reason), true);

  assert.equal(assessCull(w, []).cull, false, "a worker with no tasks is not useless, just unused");
  assert.equal(assessCull(w, [stuck(2, 2)]).cull, false, "too little history");
  assert.equal(assessCull(w, [stuck(20, 3)]).cull, false, "it is making progress");
  assert.equal(assessCull(w, [stuck(20, 20), stuck(20, 2)]).cull, false, "one working task outweighs a stuck one");
  assert.equal(assessCull(w, [stuck(20, 20, "awaiting_action_approval")]).cull, false, "waiting on the owner is not uselessness");
  assert.equal(assessCull({ ...w, is_default: true }, [stuck(20, 20)]).cull, false, "the default worker is never culled");
  assert.equal(assessCull({ ...w, retired_at: NOW }, [stuck(20, 20)]).cull, false);
});

async function seeded() {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await seedPaidAccounts(db, "owner");
  const base = await ensureDefaultCoworker(db, "owner");
  return { fake, db, base };
}

test("handing work over picks the best worker and starts it as that worker's own task", async () => {
  const { fake, db, base } = await seeded();
  const scout = await createCoworker(db, "owner", { name: "Scout", title: "Researcher", role: "Find investors and clients", abilityIds: ["web-research", "documents"] });
  const forge = await createCoworker(db, "owner", { name: "Forge", title: "Engineer", role: "Build code", abilityIds: ["cloud-computer"] });
  const result = await handOffWork(db, "owner", { instruction: "find investors and clients for my startup", fromCoworkerId: forge.id });
  assert.equal(result.worker.id, scout.id);
  assert.equal(result.mission.coworker_id, scout.id);
  assert.match(result.mission.title, /^Handed over from Forge/);
  assert.equal(result.mission.schedule.mode, "continuous");
  assert.equal(result.mission.access_level, "ask", "a hand-over never carries full access");
  assert.ok(result.ranking.length >= 2 && result.ranking[0].id === scout.id);
  assert.ok(Object.keys(fake.all(COLLECTIONS.WORK_MISSIONS)).length === 1);
  assert.notEqual(base.id, forge.id);

  await assert.rejects(
    handOffWork(db, "owner", { instruction: "find investors", fromCoworkerId: null, toCoworkerId: "nope" }),
    (error) => error instanceof CoworkerValidationError && error.status === 409
  );
  await assert.rejects(handOffWork(db, "owner", { instruction: "hi" }), CoworkerValidationError);
});

test("workers cannot pass work in circles", async () => {
  const { fake, db } = await seeded();
  await createCoworker(db, "owner", { name: "Scout" });
  for (let index = 0; index < HANDOFF_LIVE_LIMIT; index += 1) {
    await fake.collection(COLLECTIONS.WORK_MISSIONS).doc(`h${index}`).set({
      ...(() => { const { id: _id, ...doc } = mission(`h${index}`, "x", { title: "Handed over: something", status: "sleeping" }); return doc; })(),
    });
  }
  await assert.rejects(
    handOffWork(db, "owner", { instruction: "find clients for my business" }),
    (error) => error instanceof CoworkerValidationError && /already in progress/.test(error.message)
  );
});

test("a useless worker is retired automatically, keeping the default and the useful", async () => {
  const { fake, db } = await seeded();
  const dud = await createCoworker(db, "owner", { name: "Dud" });
  const good = await createCoworker(db, "owner", { name: "Good" });
  const put = async (id: string, coworkerId: string, cycles: number, idle: number) => {
    const { id: _id, ...doc } = mission(id, coworkerId, { status: "sleeping", no_progress_cycles: idle, usage: { ...mission("x", "x").usage, cycles, actions: idle === 0 ? cycles : 0 } });
    await fake.collection(COLLECTIONS.WORK_MISSIONS).doc(id).set(doc);
  };
  await put("m_dud", dud.id, 10, 10);
  await put("m_good", good.id, 10, 0);

  const culled = await cullUselessWorkers(db, "owner");
  assert.deepEqual(culled.map((entry) => entry.name), ["Dud"]);
  const after = await getCoworker(db, "owner", dud.id);
  assert.ok(after?.retired_at);
  assert.match(after?.retirement_reason ?? "", /Retired automatically/);
  assert.equal((await getCoworker(db, "owner", good.id))?.retired_at ?? null, null);
  const mine = normalizeWorkMissionDocument("m_dud", fake.read(COLLECTIONS.WORK_MISSIONS, "m_dud") as Record<string, unknown>);
  assert.equal(mine.status, "canceled", "its tasks are stopped with it");
});

test("a worker can pin the AI it uses, in order, with automatic routing as the safety net", async () => {
  assert.deepEqual(normalizeCoworkerAiProviders(undefined), []);
  assert.deepEqual(normalizeCoworkerAiProviders(["groq", "nvidia", "groq"]), ["groq", "nvidia"]);
  assert.throws(() => normalizeCoworkerAiProviders(["skynet"]), CoworkerValidationError);
  assert.throws(() => normalizeCoworkerAiProviders(["groq", "nvidia", "mistral", "openrouter"]), CoworkerValidationError);

  const { db } = await seeded();
  const made = await createCoworker(db, "owner", { name: "Multi", aiProviders: ["groq", "mistral"] });
  assert.deepEqual(made.ai_providers, ["groq", "mistral"]);
  const edited = await updateCoworker(db, "owner", made.id, { expectedVersion: made.version, patch: { aiProviders: [] } });
  assert.deepEqual(edited.ai_providers, [], "clearing the choice returns it to automatic");
});

test("preferred providers are tried in order and automatic routing catches the rest", async () => {
  const calls: Array<string | null> = [];
  const ok = await runWithPreferredProviders(["groq", "nvidia"], async (provider) => {
    calls.push(provider);
    if (provider !== null) throw new Error(`${provider} is down`);
    return "answer";
  });
  assert.equal(ok, "answer");
  assert.deepEqual(calls, ["groq", "nvidia", null]);

  const second: Array<string | null> = [];
  assert.equal(
    await runWithPreferredProviders(["groq", "nvidia"], async (provider) => {
      second.push(provider);
      if (provider === "groq") throw new Error("down");
      return provider;
    }),
    "nvidia"
  );
  assert.deepEqual(second, ["groq", "nvidia"], "the first success stops the search");

  const none: Array<string | null> = [];
  await runWithPreferredProviders(undefined, async (provider) => { none.push(provider); return 1; });
  assert.deepEqual(none, [null], "no preference means plain automatic routing");

  await assert.rejects(
    runWithPreferredProviders(["groq"], async () => { throw new Error("all down"); }),
    /all down/
  );
});
