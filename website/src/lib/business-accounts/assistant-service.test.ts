import assert from "node:assert/strict";
import test from "node:test";

import { AssistantError, type AssistantRecord, type CombineSnapshot } from "./assistants";
import { createAssistantService, type Actor, type AssistantStore } from "./assistant-service";
import type { MemberRecord } from "./service";

function memoryAssistantStore() {
  const assistants = new Map<string, AssistantRecord>();
  const snapshots = new Map<string, CombineSnapshot>();
  const store: AssistantStore = {
    async getAssistant(id) {
      return assistants.get(id) ?? null;
    },
    async listAssistants(businessId) {
      return [...assistants.values()].filter((assistant) => assistant.businessId === businessId);
    },
    async saveAssistant(assistant) {
      assistants.set(assistant.id, assistant);
    },
    async deleteAssistant(id) {
      assistants.delete(id);
    },
    async saveBatch({ assistants: records, snapshot, deleteSnapshotId }) {
      for (const record of records) assistants.set(record.id, record);
      if (snapshot) snapshots.set(snapshot.id, snapshot);
      if (deleteSnapshotId) snapshots.delete(deleteSnapshotId);
    },
    async getSnapshot(id) {
      return snapshots.get(id) ?? null;
    },
  };
  return { store, assistants, snapshots };
}

const member = (id: string, businessId = "acme", status: MemberRecord["status"] = "active"): MemberRecord => ({
  id,
  businessId,
  employeeName: id.split("__")[1],
  uid: `uid-${id}`,
  role: id.endsWith("dana") ? "owner" : "employee",
  status,
  createdAt: "2026-10-13T00:00:00Z",
});

const owner: Actor = { memberId: "acme__dana", role: "owner", businessId: "acme" };
const sam: Actor = { memberId: "acme__sam", role: "employee", businessId: "acme" };
const lee: Actor = { memberId: "acme__lee", role: "employee", businessId: "acme" };

function setup() {
  const memory = memoryAssistantStore();
  const members = new Map(
    [member("acme__dana"), member("acme__sam"), member("acme__lee"), member("acme__gone", "acme", "disabled"), member("other__zed", "other")].map(
      (record) => [record.id, record]
    )
  );
  const events: string[] = [];
  let counter = 0;
  let current = new Date("2026-10-13T09:00:00Z");
  const service = createAssistantService({
    assistants: memory.store,
    members: { getMember: async (id) => members.get(id) ?? null },
    audit: async (event) => {
      events.push(event.action);
    },
    newId: () => `id${++counter}`,
    now: () => current,
  });
  const setNow = (value: Date) => {
    current = value;
  };
  return { ...memory, service, events, setNow };
}

test("the owner creates an assistant for an active member, who then names it", async () => {
  const { service } = setup();
  const created = await service.create(owner, "acme__sam");
  assert.equal(created.name, "Rearvy");
  assert.deepEqual(created.assigneeIds, ["acme__sam"]);

  const named = await service.name(sam, created.id, "Maya");
  assert.equal(named.name, "Maya");
});

test("assistants can only be created for active members of the same business", async () => {
  const { service } = setup();
  for (const memberId of ["acme__gone", "other__zed", "acme__nobody"]) {
    await assert.rejects(service.create(owner, memberId), /active members of this business/, memberId);
  }
  await assert.rejects(service.create(sam, "acme__sam"), /Only the business owner/);
});

test("an employee sees and changes only their own assistants", async () => {
  const { service } = setup();
  const mine = await service.create(owner, "acme__sam");
  const theirs = await service.create(owner, "acme__lee");

  assert.deepEqual((await service.list(sam)).map((a) => a.id), [mine.id]);
  assert.deepEqual((await service.list(owner)).map((a) => a.id).sort(), [mine.id, theirs.id].sort());
  await assert.rejects(service.name(sam, theirs.id, "Hijack"), /Assistant not found/);
  await assert.rejects(service.archive(sam, mine.id), /Only the business owner/);
  await assert.rejects(service.reassign(sam, mine.id, ["acme__sam"]), /Only the business owner/);
});

test("another business's assistant looks like it does not exist", async () => {
  const { service } = setup();
  const created = await service.create(owner, "acme__sam");
  const stranger: Actor = { memberId: "other__zed", role: "owner", businessId: "other" };
  await assert.rejects(service.name(stranger, created.id, "x"), /Assistant not found/);
  await assert.rejects(service.archive(stranger, created.id), /Assistant not found/);
  await assert.rejects(service.archive(owner, "does-not-exist"), /Assistant not found/);
});

test("reassigning, sharing and unsharing keep to active members and are audited", async () => {
  const { service, events } = setup();
  const created = await service.create(owner, "acme__sam");
  const moved = await service.reassign(owner, created.id, ["acme__lee"]);
  assert.deepEqual(moved.assigneeIds, ["acme__lee"]);
  const shared = await service.share(owner, created.id, "acme__sam");
  assert.deepEqual(shared.assigneeIds, ["acme__lee", "acme__sam"]);
  assert.deepEqual((await service.unshare(owner, created.id, "acme__lee")).assigneeIds, ["acme__sam"]);

  await assert.rejects(service.reassign(owner, created.id, ["acme__gone"]), /active members/);
  await assert.rejects(service.share(owner, created.id, "other__zed"), /active members/);
  assert.deepEqual(events, ["assistant.create", "assistant.reassign", "assistant.share", "assistant.unshare"]);
});

test("deleting is owner-only, needs an archived assistant and the typed name", async () => {
  const { service, assistants } = setup();
  const created = await service.create(owner, "acme__sam");
  await service.name(sam, created.id, "Maya");

  await assert.rejects(service.delete(owner, created.id, "Maya"), /Archive the assistant/);
  await service.archive(owner, created.id);
  await assert.rejects(service.delete(owner, created.id, "wrong"), /Type "Maya"/);
  assert.equal(assistants.has(created.id), true);
  await service.delete(owner, created.id, "Maya");
  assert.equal(assistants.has(created.id), false);
});

test("combine writes both assistants and a snapshot together, and undo restores them", async () => {
  const { service, assistants, snapshots } = setup();
  const a = await service.create(owner, "acme__sam");
  const b = await service.create(owner, "acme__lee");

  const { target, snapshotId } = await service.combine(owner, a.id, b.id);
  assert.deepEqual(target.assigneeIds, ["acme__sam", "acme__lee"]);
  assert.equal(assistants.get(b.id)?.status, "archived");
  assert.equal(snapshots.has(snapshotId), true);

  const restored = await service.undoCombine(owner, snapshotId);
  assert.deepEqual(restored.assigneeIds, ["acme__sam"]);
  assert.equal(assistants.get(b.id)?.status, "active");
  assert.equal(snapshots.has(snapshotId), false, "the snapshot is used up");
});

test("undo is refused after the merged assistant changes, and for another business or a non-owner", async () => {
  const { service, setNow } = setup();
  const a = await service.create(owner, "acme__sam");
  const b = await service.create(owner, "acme__lee");
  const { snapshotId } = await service.combine(owner, a.id, b.id);

  const stranger: Actor = { memberId: "other__zed", role: "owner", businessId: "other" };
  await assert.rejects(service.undoCombine(stranger, snapshotId), /Assistant not found/);
  await assert.rejects(service.undoCombine(sam, snapshotId), /Only the business owner/);

  setNow(new Date("2026-10-14T09:00:00Z"));
  await service.name(owner, a.id, "Maya");
  await assert.rejects(service.undoCombine(owner, snapshotId), /changed since the merge/);
});

test("combining needs two different active assistants in the owner's business", async () => {
  const { service } = setup();
  const a = await service.create(owner, "acme__sam");
  await assert.rejects(service.combine(owner, a.id, a.id), AssistantError);
  await assert.rejects(service.combine(owner, a.id, "missing"), /Assistant not found/);
});

test("the owner sets an assistant's own limits, never above the business cap, and employees cannot", async () => {
  const { service, assistants } = setup();
  const created = await service.create(owner, "acme__sam");
  const business = { platformCeilingUsdMonthly: 100, caps: { monthlyUsd: 40, resources: {} } };

  const saved = await service.setCaps(owner, created.id, { monthlyUsd: 25, resources: { phone_minutes: 120 } }, business);
  assert.deepEqual(saved.caps, { monthlyUsd: 25, resources: { phone_minutes: 120 } });
  assert.deepEqual(assistants.get(created.id)?.caps, saved.caps);

  await assert.rejects(service.setCaps(owner, created.id, { monthlyUsd: 41 }, business), /business cap of \$40\.00/);
  await assert.rejects(service.setCaps(owner, created.id, { monthlyUsd: -1 }, business), AssistantError);
  await assert.rejects(service.setCaps(sam, created.id, { monthlyUsd: 1 }, business), /Only the business owner/);
  assert.equal(assistants.get(created.id)?.caps?.monthlyUsd, 25, "a refused change saves nothing");
});

test("the person who uses an assistant can read and edit what it learned; others cannot", async () => {
  const { service, assistants } = setup();
  const created = await service.create(owner, "acme__sam");
  assistants.set(created.id, {
    ...assistants.get(created.id)!,
    playbooks: [{ id: "p1", title: "Invoices", body: "Do the thing", updatedAt: "x" }],
    playbookConflicts: [{ id: "c1", title: "Invoices", body: "Do it differently", updatedAt: "x" }],
    memory: [{ id: "m1", text: "Uses Excel" }],
  });

  const knowledge = await service.knowledge(sam, created.id);
  assert.equal(knowledge.playbooks.length, 1);
  assert.equal(knowledge.conflicts.length, 1);

  await service.editKnowledge(sam, created.id, { kind: "resolve-conflict", conflictId: "c1", keep: "new" });
  assert.equal(assistants.get(created.id)?.playbooks[0].body, "Do it differently");
  await service.editKnowledge(sam, created.id, { kind: "remove-memory", noteId: "m1" });
  assert.deepEqual(assistants.get(created.id)?.memory, []);
  await service.editKnowledge(owner, created.id, { kind: "remove-playbook", playbookId: "p1" });
  assert.deepEqual(assistants.get(created.id)?.playbooks, []);

  // Someone else's assistant looks like it does not exist, and an archived one is read-only.
  await assert.rejects(service.knowledge(lee, created.id), /Assistant not found/);
  await assert.rejects(service.editKnowledge(lee, created.id, { kind: "remove-memory", noteId: "m1" }), /Assistant not found/);
  await service.archive(owner, created.id);
  await assert.rejects(service.editKnowledge(owner, created.id, { kind: "remove-memory", noteId: "m1" }), /archived/);
});

test("the owner gives an assistant a job from a template or their own words; employees cannot", async () => {
  const { service, events } = setup();
  const created = await service.create(owner, "acme__sam");

  const sales = await service.setRole(owner, created.id, { template: "sales" });
  assert.equal(sales.role?.title, "Sales");

  const custom = await service.setRole(owner, created.id, { title: "Dispatch", description: "You confirm pickups with drivers and note any delays." });
  assert.equal(custom.role?.title, "Dispatch");

  await assert.rejects(service.setRole(sam, created.id, { template: "sales" }), /Only the business owner/);
  await assert.rejects(service.setRole(owner, created.id, { template: "wizard" }), /Unknown role/);
  await assert.rejects(service.setRole(owner, created.id, { title: "X", description: "short" }), AssistantError);
  assert.ok(events.includes("assistant.role.set"));
});

test("writing samples keep the person's tone, with personal details masked", async () => {
  const { service } = setup();
  const created = await service.create(owner, "acme__sam");

  const first = await service.addStyleSample(sam, created.id, "Hey Priya, quick one - card 4242 4242 4242 4242 is declined, can you retry? Cheers");
  assert.equal(first.style.samples.length, 1);
  assert.equal(first.style.samples[0].includes("4242 4242 4242 4242"), false);

  const again = await service.addStyleSample(sam, created.id, first.style.samples[0]);
  assert.equal(again.style.samples.length, 1, "the same sample is not added twice");

  await assert.rejects(service.addStyleSample(sam, created.id, "too short"), AssistantError);
  await assert.rejects(service.addStyleSample(lee, created.id, "Hello there, this is not my assistant"), /not found/i);
});
