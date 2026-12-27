import assert from "node:assert/strict";
import test from "node:test";

import { createAssistant, type AssistantRecord } from "../business-accounts/assistants";
import { levelOf } from "./autonomy";
import {
  REVIEW_WINDOW_MS,
  WorkError,
  createAssistantWork,
  type Actor,
  type Proposal,
  type TaskRecord,
  type TaskStore,
} from "./tasks";

const owner: Actor = { memberId: "acme__dana", role: "owner", businessId: "acme" };
const sam: Actor = { memberId: "acme__sam", role: "employee", businessId: "acme" };
const lee: Actor = { memberId: "acme__lee", role: "employee", businessId: "acme" };

function setup(options: { executeOk?: boolean } = {}) {
  let time = new Date("2026-10-13T09:00:00Z").getTime();
  const clock = () => new Date(time);
  const advance = (ms: number) => void (time += ms);

  const tasks = new Map<string, TaskRecord>();
  const taskStore: TaskStore = {
    get: async (id) => tasks.get(id) ?? null,
    save: async (task) => void tasks.set(task.id, task),
    listByBusiness: async (businessId) => [...tasks.values()].filter((t) => t.businessId === businessId),
    listAwaitingReview: async () => [...tasks.values()].filter((t) => t.status === "done-awaiting-review"),
  };

  const assistants = new Map<string, AssistantRecord>();
  assistants.set("a1", createAssistant({ id: "a1", businessId: "acme", assigneeId: "acme__sam", now: clock() }));
  assistants.set("other", createAssistant({ id: "other", businessId: "elsewhere", assigneeId: "x__y", now: clock() }));

  let next: unknown = null;
  const executed: Array<{ proposal: Proposal; level: string }> = [];
  const events: string[] = [];
  let counter = 0;
  const work = createAssistantWork({
    tasks: taskStore,
    assistants: { get: async (id) => assistants.get(id) ?? null, save: async (a) => void assistants.set(a.id, a) },
    plan: async () => next,
    execute: async (proposal, context) => {
      executed.push({ proposal, level: context.level });
      return options.executeOk === false ? { ok: false, message: "carrier down" } : { ok: true, message: "Done." };
    },
    audit: async (event) => void events.push(event.action),
    newId: () => `t${++counter}`,
    now: clock,
  });

  const planFor = (proposal: Proposal | null, confidence = 0.9) => {
    next = { summary: "Do the thing.", assumptions: ["You meant this customer."], confidence_score: confidence, proposal };
  };
  return { work, tasks, assistants, executed, events, advance, planFor, setPlan: (value: unknown) => void (next = value) };
}

const call: Proposal = { ability: "place_call", to: "+919876543210", purpose: "service", objective: "your invoice" };
const text: Proposal = { ability: "send_text", to: "+14155551234", purpose: "service", text: "Your order shipped." };
const payment: Proposal = { ability: "prepare_payment", payee: "Supplier Ltd", amountUsd: 1200, reason: "October invoice" };

test("new work starts at suggest: the proposal waits for the person's approval and nothing runs", async () => {
  const { work, executed, planFor } = setup();
  planFor(call);
  const task = await work.request({ actor: sam, assistantId: "a1", instruction: "Call Rohan about his invoice" });
  assert.equal(task.status, "awaiting-approval");
  assert.equal(task.approver, "user");
  assert.equal(task.levelAtProposal, "suggest");
  assert.deepEqual(task.assumptions, ["You meant this customer."]);
  assert.equal(task.confidenceScore, 0.9);
  assert.equal(executed.length, 0);
});

test("approving runs it, and an approval counts toward trust", async () => {
  const { work, executed, assistants, planFor } = setup();
  planFor(call);
  const task = await work.request({ actor: sam, assistantId: "a1", instruction: "Call Rohan about his invoice" });
  const done = await work.approve({ actor: sam, taskId: task.id });
  assert.equal(done.status, "done");
  assert.equal(done.decidedBy, "acme__sam");
  assert.deepEqual(executed.map((e) => e.level), ["suggest"]);
  assert.deepEqual(assistants.get("a1")?.autonomy?.place_call?.history, ["approved"]);
});

test("an edit before approving is applied, run as edited, and counts as not quite right", async () => {
  const { work, executed, assistants, planFor } = setup();
  planFor(text);
  const task = await work.request({ actor: sam, assistantId: "a1", instruction: "Text Rohan that his order shipped" });
  await work.approve({ actor: sam, taskId: task.id, edits: { text: "Hi Rohan, your order has shipped!" } });
  assert.equal((executed[0].proposal as { text: string }).text, "Hi Rohan, your order has shipped!");
  assert.deepEqual(assistants.get("a1")?.autonomy?.send_text?.history, ["approved-edited"]);
});

test("a rejection is recorded and nothing runs", async () => {
  const { work, executed, assistants, planFor } = setup();
  planFor(call);
  const task = await work.request({ actor: sam, assistantId: "a1", instruction: "Call Rohan" });
  const rejected = await work.reject({ actor: sam, taskId: task.id });
  assert.equal(rejected.status, "rejected");
  assert.equal(executed.length, 0);
  assert.deepEqual(assistants.get("a1")?.autonomy?.place_call?.history, ["rejected"]);
  await assert.rejects(work.approve({ actor: sam, taskId: task.id }), /not waiting for approval/);
});

test("work that fails to run is not counted for or against the assistant", async () => {
  const { work, assistants, planFor } = setup({ executeOk: false });
  planFor(call);
  const task = await work.request({ actor: sam, assistantId: "a1", instruction: "Call Rohan" });
  const result = await work.approve({ actor: sam, taskId: task.id });
  assert.equal(result.status, "failed");
  assert.equal(result.result, "carrier down");
  assert.equal(assistants.get("a1")?.autonomy?.place_call, undefined);
});

test("signing and paying can only be approved by the owner, and are only ever prepared", async () => {
  const { work, executed, planFor } = setup();
  planFor(payment);
  const task = await work.request({ actor: sam, assistantId: "a1", instruction: "Pay Supplier Ltd 1200 for October" });
  assert.equal(task.approver, "owner");
  assert.equal(task.status, "awaiting-approval");

  await assert.rejects(work.approve({ actor: sam, taskId: task.id }), (error: unknown) => error instanceof WorkError && error.status === 403);
  await assert.rejects(work.reject({ actor: sam, taskId: task.id }), /Only the business owner/);
  assert.equal(executed.length, 0);

  const approved = await work.approve({ actor: owner, taskId: task.id });
  assert.equal(approved.status, "done");
  // It is the owner's own decision, and nothing about it can ever run on its own.
  planFor(payment);
  for (let index = 0; index < 30; index += 1) {
    const again = await work.request({ actor: owner, assistantId: "a1", instruction: "Pay Supplier Ltd 1200 again" });
    assert.equal(again.status, "awaiting-approval");
    await work.approve({ actor: owner, taskId: again.id });
  }
  const last = await work.request({ actor: owner, assistantId: "a1", instruction: "Pay Supplier Ltd 1200 once more" });
  assert.equal(last.status, "awaiting-approval", "thirty approvals later it still waits for the owner");
});

test("fifteen clean approvals earn review: the next one runs at once, and flagging it drops trust", async () => {
  const { work, executed, assistants, planFor } = setup();
  planFor(text);
  for (let index = 0; index < 15; index += 1) {
    const task = await work.request({ actor: sam, assistantId: "a1", instruction: `Text customer ${index}` });
    await work.approve({ actor: sam, taskId: task.id });
  }
  assert.equal(levelOf(assistants.get("a1")?.autonomy ?? {}, "send_text"), "review");

  const before = executed.length;
  const reviewed = await work.request({ actor: sam, assistantId: "a1", instruction: "Text customer 16" });
  assert.equal(reviewed.status, "done-awaiting-review");
  assert.equal(executed.length, before + 1, "it ran without waiting");
  assert.ok(reviewed.reviewUntil);

  const flagged = await work.flag({ actor: sam, taskId: reviewed.id });
  assert.match(flagged.result ?? "", /Flagged as a mistake/);
  assert.equal(levelOf(assistants.get("a1")?.autonomy ?? {}, "send_text"), "suggest", "one mistake costs a level");
});

test("work nobody flags within the review window counts as fine", async () => {
  const { work, assistants, advance, planFor, tasks } = setup();
  planFor(text);
  for (let index = 0; index < 15; index += 1) {
    const task = await work.request({ actor: sam, assistantId: "a1", instruction: `Text ${index}` });
    await work.approve({ actor: sam, taskId: task.id });
  }
  const reviewed = await work.request({ actor: sam, assistantId: "a1", instruction: "Text again" });
  assert.equal(await work.settleReviews(), 0, "still inside the window");
  advance(REVIEW_WINDOW_MS + 1_000);
  assert.equal(await work.settleReviews(), 1);
  assert.equal(tasks.get(reviewed.id)?.status, "done");
  assert.deepEqual(assistants.get("a1")?.autonomy?.send_text?.history, ["approved"]);
});

test("a person can confirm reviewed work right away", async () => {
  const { work, assistants, planFor } = setup();
  planFor(text);
  for (let index = 0; index < 15; index += 1) {
    const task = await work.request({ actor: sam, assistantId: "a1", instruction: `Text ${index}` });
    await work.approve({ actor: sam, taskId: task.id });
  }
  const reviewed = await work.request({ actor: sam, assistantId: "a1", instruction: "Text again" });
  assert.equal((await work.confirm({ actor: sam, taskId: reviewed.id })).status, "done");
  assert.deepEqual(assistants.get("a1")?.autonomy?.send_text?.history, ["approved"]);
  await assert.rejects(work.flag({ actor: sam, taskId: reviewed.id }), /waiting for review/);
});

test("in shadow mode the assistant only suggests, and the person says whether it was right", async () => {
  const { work, executed, planFor } = setup();
  await work.setTrust({ actor: owner, assistantId: "a1", ability: "place_call", level: "shadow" });
  planFor(call);
  const suggestion = await work.request({ actor: sam, assistantId: "a1", instruction: "Call Rohan" });
  assert.equal(suggestion.status, "suggestion");
  assert.equal(executed.length, 0);
  await assert.rejects(work.approve({ actor: sam, taskId: suggestion.id }), /not waiting for approval/);
  const judged = await work.judgeSuggestion({ actor: sam, taskId: suggestion.id, right: true });
  assert.equal(judged.result, "Judged right.");
});

test("only the owner changes trust, and acting alone needs their explicit yes", async () => {
  const { work, assistants, planFor, executed } = setup();
  await assert.rejects(work.setTrust({ actor: sam, assistantId: "a1", ability: "send_text", level: "autonomous" }), /Only the business owner/);

  planFor(text);
  await work.setTrust({ actor: owner, assistantId: "a1", ability: "send_text", allowAutonomy: true });
  for (let index = 0; index < 35; index += 1) {
    const task = await work.request({ actor: sam, assistantId: "a1", instruction: `Text ${index}` });
    if (task.status === "awaiting-approval") await work.approve({ actor: sam, taskId: task.id });
    else if (task.status === "done-awaiting-review") await work.confirm({ actor: sam, taskId: task.id });
  }
  assert.equal(levelOf(assistants.get("a1")?.autonomy ?? {}, "send_text"), "autonomous");
  const before = executed.length;
  const alone = await work.request({ actor: sam, assistantId: "a1", instruction: "Text once more" });
  assert.equal(alone.status, "done");
  assert.equal(alone.reviewUntil, null);
  assert.equal(executed.length, before + 1);
});

test("bad plans are refused with a clear message, and nothing is saved or run", async () => {
  const { work, tasks, executed, planFor, setPlan } = setup();
  setPlan("not json");
  await assert.rejects(work.request({ actor: sam, assistantId: "a1", instruction: "Do something" }), (e: unknown) => e instanceof WorkError && e.status === 422);
  planFor(null);
  await assert.rejects(work.request({ actor: sam, assistantId: "a1", instruction: "Fly to the moon" }), /not something the assistant can do yet/);
  setPlan({ summary: "x", assumptions: [], confidence_score: 5, proposal: call });
  await assert.rejects(work.request({ actor: sam, assistantId: "a1", instruction: "Call Rohan" }), WorkError);
  await assert.rejects(work.request({ actor: sam, assistantId: "a1", instruction: "x" }), /3 to 1,000 characters/);
  assert.equal(tasks.size, 0);
  assert.equal(executed.length, 0);
});

test("people only reach their own assistants, and tasks stay inside their business", async () => {
  const { work, planFor } = setup();
  planFor(call);
  await assert.rejects(work.request({ actor: lee, assistantId: "a1", instruction: "Call Rohan" }), /Assistant not found/);
  await assert.rejects(work.request({ actor: owner, assistantId: "other", instruction: "Call Rohan" }), /Assistant not found/);

  const task = await work.request({ actor: sam, assistantId: "a1", instruction: "Call Rohan" });
  const stranger: Actor = { memberId: "z__q", role: "owner", businessId: "elsewhere" };
  await assert.rejects(work.approve({ actor: stranger, taskId: task.id }), /Task not found/);
  await assert.rejects(work.approve({ actor: lee, taskId: task.id }), /Assistant not found/);
});

test("the owner sees every task, an employee only their own", async () => {
  const { work, assistants, planFor } = setup();
  assistants.set("a2", createAssistant({ id: "a2", businessId: "acme", assigneeId: "acme__lee", now: new Date() }));
  planFor(call);
  await work.request({ actor: sam, assistantId: "a1", instruction: "Call Rohan" });
  await work.request({ actor: lee, assistantId: "a2", instruction: "Call Priya" });
  assert.equal((await work.list(owner)).length, 2);
  assert.deepEqual((await work.list(sam)).map((t) => t.requestedBy), ["acme__sam"]);
});

test("every task and decision is audited", async () => {
  const { work, events, planFor } = setup();
  planFor(call);
  const task = await work.request({ actor: sam, assistantId: "a1", instruction: "Call Rohan" });
  await work.approve({ actor: sam, taskId: task.id });
  assert.deepEqual(events, ["assistant.task", "assistant.task.approved"]);
});

test("trusted work still waits for a person when the request is uncertain or unfamiliar", async () => {
  const { work, executed, planFor, setPlan } = setup();
  planFor(text);
  for (let index = 0; index < 15; index += 1) {
    const task = await work.request({ actor: sam, assistantId: "a1", instruction: `Text customer ${index}` });
    await work.approve({ actor: sam, taskId: task.id });
  }
  const before = executed.length;

  planFor(text, 0.4);
  const unsure = await work.request({ actor: sam, assistantId: "a1", instruction: "Text that guy" });
  assert.equal(unsure.status, "awaiting-approval");
  assert.match(unsure.escalation ?? "", /not sure/);
  assert.equal(executed.length, before, "nothing ran");

  setPlan({ summary: "Do the thing.", assumptions: [], confidence_score: 0.9, matches_known_routine: false, proposal: text });
  const unfamiliar = await work.request({ actor: sam, assistantId: "a1", instruction: "Something new" });
  assert.equal(unfamiliar.status, "awaiting-approval");
  assert.match(unfamiliar.escalation ?? "", /routine/);

  setPlan({ summary: "Do the thing.", assumptions: [], confidence_score: 0.9, matches_known_routine: true, proposal: text });
  const familiar = await work.request({ actor: sam, assistantId: "a1", instruction: "Usual follow-up" });
  assert.equal(familiar.status, "done-awaiting-review");
  assert.equal(familiar.escalation, null);
});

test("self-started work waits for approval, is limited, and never repeats a note", async () => {
  const { work, executed, planFor } = setup();
  planFor(text);

  const first = await work.initiate({ assistantId: "a1", instruction: "Text Sam about the order", sourceNoteId: "n1" });
  assert.equal(first?.origin, "assistant");
  assert.equal(first?.status, "awaiting-approval");
  assert.equal(first?.approver, "user");
  assert.equal(executed.length, 0, "nothing ran unasked");

  assert.equal(await work.initiate({ assistantId: "a1", instruction: "Text Sam again", sourceNoteId: "n1" }), null, "same note, once");
  await work.initiate({ assistantId: "a1", instruction: "two", sourceNoteId: "n2" });
  await work.initiate({ assistantId: "a1", instruction: "three", sourceNoteId: "n3" });
  assert.equal(await work.initiate({ assistantId: "a1", instruction: "four", sourceNoteId: "n4" }), null, "daily cap");
});

test("assistants never start money, signatures or marketing on their own", async () => {
  const { work, planFor } = setup();
  planFor(payment);
  assert.equal(await work.initiate({ assistantId: "a1", instruction: "Pay the supplier", sourceNoteId: "n1" }), null);
  planFor({ ...text, purpose: "marketing" });
  assert.equal(await work.initiate({ assistantId: "a1", instruction: "Promote", sourceNoteId: "n2" }), null);
});

test("self-started work runs alone only after the owner allowed it, and never when unsure", async () => {
  const { work, executed, planFor, assistants } = setup();
  const owner = { memberId: "acme__boss", role: "owner" as const, businessId: "acme" };
  // Earn review-level trust for texts, then let the owner allow acting alone.
  planFor(text);
  for (let index = 0; index < 20; index += 1) {
    const task = await work.request({ actor: sam, assistantId: "a1", instruction: `Text customer ${index}` });
    if (task.status === "awaiting-approval") await work.approve({ actor: sam, taskId: task.id });
    else if (task.status === "done-awaiting-review") await work.confirm({ actor: sam, taskId: task.id });
  }
  await work.setTrust({ actor: owner, assistantId: "a1", ability: "send_text", allowAutonomy: true });
  assert.ok(assistants.get("a1"));
  const before = executed.length;

  planFor(text, 0.4);
  const unsure = await work.initiate({ assistantId: "a1", instruction: "Text that guy", sourceNoteId: "n1" });
  assert.equal(unsure?.status, "awaiting-approval");
  assert.equal(executed.length, before);
});
