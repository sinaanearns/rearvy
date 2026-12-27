import assert from "node:assert/strict";
import test from "node:test";

import {
  AssistantError,
  archive,
  blendStyles,
  combine,
  confirmDelete,
  createAssistant,
  mergeMemory,
  mergePlaybooks,
  nameAssistant,
  reassign,
  removeMemoryNote,
  removePlaybook,
  resolveConflict,
  restore,
  share,
  undoCombine,
  unshare,
  type AssistantRecord,
} from "./assistants";

const t0 = new Date("2026-10-13T09:00:00Z");
const later = (days: number) => new Date(t0.getTime() + days * 86_400_000);

function make(id: string, assignee: string, overrides: Partial<AssistantRecord> = {}): AssistantRecord {
  return { ...createAssistant({ id, businessId: "acme", assigneeId: assignee, now: t0 }), ...overrides };
}

test("a new assistant has no name until a person gives it one", () => {
  const assistant = make("a1", "acme__sam");
  assert.equal(assistant.name, "Rearvy");
  assert.equal(nameAssistant(assistant, "  Maya  ", t0).name, "Maya");
  assert.throws(() => nameAssistant(assistant, "", t0), AssistantError);
  assert.throws(() => nameAssistant(assistant, "x".repeat(41), t0), AssistantError);
  assert.throws(() => nameAssistant(assistant, "<script>", t0), AssistantError);
});

test("reassigning moves the assistant to exactly the chosen people and keeps what it learned", () => {
  const assistant = make("a1", "acme__sam", { memory: [{ id: "m1", text: "Prefers email" }] });
  const moved = reassign(assistant, ["acme__lee", "acme__lee"], t0);
  assert.deepEqual(moved.assigneeIds, ["acme__lee"]);
  assert.deepEqual(moved.memory, assistant.memory);
  assert.throws(() => reassign(assistant, [], t0), /at least one person/);
});

test("sharing adds people, and the last person cannot be removed", () => {
  const assistant = make("a1", "acme__sam");
  const shared = share(assistant, "acme__lee", t0);
  assert.deepEqual(shared.assigneeIds, ["acme__sam", "acme__lee"]);
  assert.equal(share(shared, "acme__lee", t0), shared, "sharing twice changes nothing");
  assert.deepEqual(unshare(shared, "acme__sam", t0).assigneeIds, ["acme__lee"]);
  assert.throws(() => unshare(assistant, "acme__sam", t0), /at least one person/);
});

test("archived assistants are read-only until restored", () => {
  const archived = archive(make("a1", "acme__sam"), t0);
  assert.equal(archived.status, "archived");
  assert.throws(() => nameAssistant(archived, "Maya", t0), /archived/);
  assert.throws(() => share(archived, "acme__lee", t0), /archived/);
  const back = restore(archived, ["acme__lee"], t0);
  assert.equal(back.status, "active");
  assert.deepEqual(back.assigneeIds, ["acme__lee"]);
  assert.throws(() => restore(make("a2", "acme__sam"), ["x"], t0), /not archived/);
});

test("deleting needs the assistant archived and its name typed", () => {
  const named = nameAssistant(make("a1", "acme__sam"), "Maya", t0);
  assert.throws(() => confirmDelete(named, "Maya"), /Archive the assistant/);
  const archived = archive(named, t0);
  assert.throws(() => confirmDelete(archived, "maya!"), /Type "Maya"/);
  assert.doesNotThrow(() => confirmDelete(archived, " maya "));
  assert.doesNotThrow(() => confirmDelete(archive({ ...make("a2", "x"), name: null }, t0), "delete"));
});

test("playbooks merge by title; same title with different content becomes a conflict for the owner", () => {
  const pb = (id: string, title: string, body: string) => ({ id, title, body, updatedAt: "2026-10-13T00:00:00Z" });
  const { playbooks, conflicts } = mergePlaybooks(
    [pb("t1", "Refund request", "Check order, refund up to $50"), pb("t2", "Greeting", "Say hello")],
    [
      pb("s1", "refund  REQUEST", "Escalate every refund"),
      pb("s2", "Greeting", "say  hello"),
      pb("s3", "Invoice chase", "Email on day 7"),
    ]
  );
  assert.deepEqual(playbooks.map((p) => p.id), ["t1", "t2", "s3"]);
  assert.deepEqual(conflicts.map((p) => p.id), ["s1"]);
});

test("memory notes are deduplicated and styles blend shared traits first", () => {
  assert.deepEqual(
    mergeMemory([{ id: "1", text: "Likes Mondays" }], [{ id: "2", text: "likes  mondays" }, { id: "3", text: "Uses Slack" }]).map((n) => n.id),
    ["1", "3"]
  );
  const blended = blendStyles(
    { traits: ["blunt", "brief", "swears"], samples: ["a1", "a2"] },
    { traits: ["warm", "brief"], samples: ["b1"] }
  );
  assert.deepEqual(blended.traits, ["brief", "blunt", "swears", "warm"]);
  assert.deepEqual(blended.samples, ["a1", "b1", "a2"]);
});

test("combining folds one assistant into another and archives the source", () => {
  const target = make("a1", "acme__sam", {
    name: "Maya",
    playbooks: [{ id: "t1", title: "Greeting", body: "Say hello", updatedAt: "x" }],
    memory: [{ id: "m1", text: "Prefers email" }],
    style: { traits: ["brief"], samples: ["hi"] },
  });
  const source = make("a2", "acme__lee", {
    name: "Leo",
    playbooks: [{ id: "s1", title: "Invoice chase", body: "Email on day 7", updatedAt: "x" }],
    style: { traits: ["warm", "brief"], samples: ["hey"] },
  });
  const result = combine({ target, source, snapshotId: "snap1", now: later(1) });

  assert.deepEqual(result.target.assigneeIds, ["acme__sam", "acme__lee"]);
  assert.equal(result.target.name, "Maya");
  assert.deepEqual(result.target.playbooks.map((p) => p.id), ["t1", "s1"]);
  assert.deepEqual(result.target.style.traits, ["brief", "warm"]);
  assert.equal(result.source.status, "archived");
  assert.equal(result.snapshot.expiresAt, later(31).toISOString());
  assert.throws(() => combine({ target, source: target, snapshotId: "x", now: t0 }), /two different/);
  assert.throws(
    () => combine({ target, source: { ...source, businessId: "other" }, snapshotId: "x", now: t0 }),
    /same business/
  );
  assert.throws(() => combine({ target, source: result.source, snapshotId: "x", now: t0 }), /archived/);
});

test("a combine can be undone within 30 days if nothing changed since", () => {
  const target = make("a1", "acme__sam");
  const source = make("a2", "acme__lee");
  const { target: merged, snapshot } = combine({ target, source, snapshotId: "snap1", now: later(1) });

  const undone = undoCombine({ snapshot, currentTarget: merged, now: later(10) });
  assert.deepEqual(undone.target, target);
  assert.deepEqual(undone.source, source);

  const changed = share(merged, "acme__kim", later(5));
  assert.throws(() => undoCombine({ snapshot, currentTarget: changed, now: later(10) }), /changed since/);
  assert.throws(() => undoCombine({ snapshot, currentTarget: merged, now: later(32) }), /30-day window/);
});

test("a playbook conflict can keep the current version or replace it with the new one", () => {
  const pb = (id: string, title: string, body: string) => ({ id, title, body, updatedAt: "x" });
  const base = make("a1", "acme__sam", {
    playbooks: [pb("p1", "Refund request", "Refund up to $50")],
    playbookConflicts: [pb("c1", "refund  REQUEST", "Escalate every refund"), pb("c2", "Other", "Something")],
  });

  const keptCurrent = resolveConflict(base, "c1", "current", t0);
  assert.equal(keptCurrent.playbooks[0].body, "Refund up to $50");
  assert.deepEqual(keptCurrent.playbookConflicts.map((c) => c.id), ["c2"]);

  const replaced = resolveConflict(base, "c1", "new", t0);
  assert.equal(replaced.playbooks[0].body, "Escalate every refund");
  assert.equal(replaced.playbooks[0].id, "p1", "the playbook keeps its identity");
  assert.deepEqual(replaced.playbookConflicts.map((c) => c.id), ["c2"]);

  assert.throws(() => resolveConflict(base, "missing", "current", t0), /not found/);
});

test("a playbook or memory note can be forgotten", () => {
  const base = make("a1", "acme__sam", {
    playbooks: [{ id: "p1", title: "A", body: "body", updatedAt: "x" }],
    memory: [{ id: "m1", text: "Likes Mondays" }, { id: "m2", text: "Uses Slack" }],
  });
  assert.deepEqual(removePlaybook(base, "p1", t0).playbooks, []);
  assert.deepEqual(removeMemoryNote(base, "m1", t0).memory.map((n) => n.id), ["m2"]);
  assert.throws(() => removePlaybook(base, "nope", t0), /not found/);
  assert.throws(() => removeMemoryNote(base, "nope", t0), /not found/);
});
