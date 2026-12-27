import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { FlowRunner } from "./runner";
import { computeScheduleState, earliestRun } from "./triggers";
import { createFlow, getFlow, getRunDoc, listRuns, patchFlow, saveFlow, loadOutputs } from "./store";
import { buildDefinition, createFakeServices, manual, type FakeOptions } from "./test-support";
import type { NotifyMessage } from "./services-types";
import type { FlowDefinition, FlowRecord } from "./types";

const USER = "user_1";
const edge = (from: string, to: string, output?: string, input?: number) => ({ from, to, ...(output ? { output } : {}), ...(input !== undefined ? { input } : {}) });

type Harness = ReturnType<typeof harness>;

function harness(options: { fake?: FakeOptions; start?: Date } = {}) {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const clock = { now: options.start ?? new Date("2026-10-02T10:00:00.000Z") };
  const services = createFakeServices(options.fake);
  const notices: NotifyMessage[] = [];
  const runner = new FlowRunner({
    db,
    now: () => clock.now,
    workerId: "test_worker",
    isPro: async () => true,
    createServices: ({ subFlows }) => ({ ...services.services, flows: subFlows, now: () => clock.now }),
    notify: () => ({
      send: async (message) => {
        notices.push(message);
        return { delivered: true, chatId: "chat_1", messageId: `msg_${notices.length}` };
      },
    }),
  });
  const advance = (ms: number) => { clock.now = new Date(clock.now.getTime() + ms); };
  async function flow(definition: FlowDefinition, status: FlowRecord["status"] = "active", name = "Test flow"): Promise<FlowRecord> {
    const created = await createFlow(db, { userId: USER, name, description: "", definition, assumptions: [], confidenceScore: 0.9, tags: [], originChatId: "chat_1" });
    return saveFlow(db, { ...created, status });
  }
  return { fake, db, runner, services, notices, advance, flow, clock };
}

const simple = () =>
  buildDefinition(
    [manual("Start", { n: 2 }), { name: "Double", type: "data.math", parameters: { operation: "multiply", field: "n", operand: 2 } }],
    [edge("Start", "Double")]
  );

test("a manual run executes, persists its steps and reports a preview", async () => {
  const h = harness();
  const flow = await h.flow(simple());
  const outcome = await h.runner.start({ flow, mode: "manual", items: [] });
  assert.equal(outcome.run.status, "success");
  assert.equal(outcome.run.nodes.Double.status, "success");
  assert.deepEqual(outcome.run.result_preview, [{ n: 4 }]);
  assert.deepEqual(outcome.resultItems.map((i) => i.json), [{ n: 4 }]);

  const stored = await getRunDoc(h.db, outcome.run.id);
  assert.equal(stored?.run.status, "success");
  assert.equal(stored?.run.lease_owner, null);
  const outputs = await loadOutputs(h.db, outcome.run.id);
  assert.deepEqual(Object.keys(outputs).sort(), ["Double", "Start"]);

  const updated = await getFlow(h.db, USER, flow.id);
  assert.equal(updated?.run_count, 1);
  assert.equal(updated?.last_run_status, "success");
  assert.equal((await listRuns(h.db, USER, { flowId: flow.id })).length, 1);
});

test("a run belongs to its owner: another user cannot read, decide or cancel it", async () => {
  const h = harness();
  const flow = await h.flow(simple());
  const outcome = await h.runner.start({ flow, mode: "manual" });
  assert.equal(await getFlow(h.db, "someone_else", flow.id), null);
  assert.equal((await listRuns(h.db, "someone_else")).length, 0);
  assert.equal(await h.runner.cancel("someone_else", outcome.run.id), null);
  await assert.rejects(h.runner.decideApproval({ userId: "someone_else", runId: outcome.run.id, node: "x", decision: "approved" }), /no such run/);
});

test("test runs record history but do not touch the flow's statistics or notify", async () => {
  const h = harness();
  const flow = await h.flow(simple(), "draft");
  const outcome = await h.runner.start({ flow, mode: "test", notify: true });
  assert.equal(outcome.run.status, "success");
  assert.equal((await getFlow(h.db, USER, flow.id))?.run_count, 0);
  assert.equal(h.notices.length, 0);
  assert.equal((await getRunDoc(h.db, outcome.run.id))?.extras.dryRun, true);
});

test("wait parks the run, and the scheduler resumes it once the time has passed", async () => {
  const h = harness();
  const def = buildDefinition(
    [manual("Start"), { name: "Pause", type: "core.wait", parameters: { mode: "duration", amount: 2, unit: "hours" } }, { name: "Done", type: "data.set", parameters: { fields: [{ name: "after", value: true }] } }],
    [edge("Start", "Pause"), edge("Pause", "Done")]
  );
  const flow = await h.flow(def);
  const first = await h.runner.start({ flow, mode: "manual" });
  assert.equal(first.run.status, "waiting");
  assert.equal(first.run.resume_at, "2026-10-02T12:00:00.000Z");

  assert.deepEqual(await h.runner.sweep(), { resumed: 0, recovered: 0 }, "not yet due");
  h.advance(2 * 3_600_000 + 1000);
  assert.equal((await h.runner.sweep()).resumed, 1);
  const done = await getRunDoc(h.db, first.run.id);
  assert.equal(done?.run.status, "success");
  assert.deepEqual(done?.run.result_preview, [{ after: true }]);
});

const approvalFlow = () =>
  buildDefinition(
    [
      manual("Start", { to: "a@b.com" }),
      { name: "Ask", type: "core.approval", parameters: { message: "Send to {{ $json.to }}?" } },
      { name: "Yes", type: "app.notify", parameters: { message: "sent" } },
      { name: "No", type: "app.notify", parameters: { message: "not sent" } },
    ],
    [edge("Start", "Ask"), edge("Ask", "Yes", "approved"), edge("Ask", "No", "rejected")]
  );

test("approval: the owner is told in chat, and approving continues the run exactly once", async () => {
  const h = harness();
  const flow = await h.flow(approvalFlow());
  const first = await h.runner.start({ flow, mode: "webhook", triggerNode: "Start", items: [{ json: { to: "a@b.com" } }] });
  assert.equal(first.run.status, "waiting");
  assert.equal(h.notices.length, 1);
  assert.match(h.notices[0].title, /Approval needed/);
  assert.match(h.notices[0].message, /Send to a@b\.com\?/);
  assert.match(h.notices[0].message, new RegExp(first.run.id));

  const done = await h.runner.decideApproval({ userId: USER, runId: first.run.id, node: "Ask", decision: "approved", note: "ok" });
  assert.equal(done.run.status, "success");
  assert.equal(done.run.nodes.Yes.status, "success");
  assert.equal(done.run.nodes.No.status, "skipped");
  assert.deepEqual(h.services.calls.notifications.map((n) => n.message), ["sent"]);

  await assert.rejects(h.runner.decideApproval({ userId: USER, runId: first.run.id, node: "Ask", decision: "approved" }), /not waiting for a decision/);
});

test("rejecting takes the other branch, and an unanswered approval expires as rejected", async () => {
  const h = harness();
  const flow = await h.flow(approvalFlow());
  const a = await h.runner.start({ flow, mode: "manual" });
  const rejected = await h.runner.decideApproval({ userId: USER, runId: a.run.id, node: "Ask", decision: "rejected" });
  assert.equal(rejected.run.nodes.No.status, "success");
  assert.equal(rejected.run.nodes.Yes.status, "skipped");

  const b = await h.runner.start({ flow, mode: "manual" });
  h.advance(25 * 3_600_000);
  await h.runner.sweep();
  const expired = await getRunDoc(h.db, b.run.id);
  assert.equal(expired?.run.status, "success");
  assert.equal(expired?.run.nodes.No.status, "success");
  assert.match(expired?.run.nodes.Ask.note ?? "", /expired/i);
});

test("a decision for the wrong node or a finished run is refused", async () => {
  const h = harness();
  const flow = await h.flow(approvalFlow());
  const a = await h.runner.start({ flow, mode: "manual" });
  await assert.rejects(h.runner.decideApproval({ userId: USER, runId: a.run.id, node: "Yes", decision: "approved" }), /not waiting for a decision at 'Yes'/);
});

test("schedules fire once per slot even when two scanners overlap, then advance", async () => {
  const h = harness();
  const def = buildDefinition(
    [{ name: "Tick", type: "trigger.schedule", parameters: { mode: "interval", everyMinutes: 30 } }, { name: "Tell", type: "app.notify", parameters: { message: "tick {{ $json.scheduledFor }}" } }],
    [edge("Tick", "Tell")]
  );
  const flow = await h.flow(def, "draft");
  const state = computeScheduleState(def, h.clock.now);
  await patchFlow(h.db, flow.id, (f) => ({ ...f, status: "active", schedule_state: state, next_run_at: earliestRun(state) }));
  assert.equal((await h.runner.scanSchedules()).due, 0);

  h.advance(31 * 60_000);
  const [a, b] = await Promise.all([h.runner.scanSchedules(), h.runner.scanSchedules()]);
  assert.equal(a.started + b.started, 1, "exactly one run for the slot");
  const after = await getFlow(h.db, USER, flow.id);
  assert.ok((after?.next_run_at ?? "") > h.clock.now.toISOString(), "the next slot is in the future");
  assert.equal((await listRuns(h.db, USER, { flowId: flow.id })).length, 1);

  await h.runner.sweep();
  assert.match(h.services.calls.notifications.at(-1)?.message ?? "", /tick 2026-10-02T10:30:00\.000Z/);
  assert.equal((await getFlow(h.db, USER, flow.id))?.run_count, 1);
});

test("a long outage runs the schedule once, not once per missed slot", async () => {
  const h = harness();
  const def = buildDefinition([{ name: "Tick", type: "trigger.schedule", parameters: { mode: "interval", everyMinutes: 10 } }, { name: "N", type: "core.noop", parameters: {} }], [edge("Tick", "N")]);
  const flow = await h.flow(def, "draft");
  const state = computeScheduleState(def, h.clock.now);
  await patchFlow(h.db, flow.id, (f) => ({ ...f, status: "active", schedule_state: state, next_run_at: earliestRun(state) }));
  h.advance(5 * 3_600_000);
  await h.runner.scanSchedules();
  await h.runner.scanSchedules();
  assert.equal((await listRuns(h.db, USER, { flowId: flow.id })).length, 1);
});

test("paused flows do not fire and the daily quota is enforced", async () => {
  const h = harness();
  const def = buildDefinition([{ name: "Tick", type: "trigger.schedule", parameters: { mode: "interval", everyMinutes: 15 } }, { name: "N", type: "core.noop", parameters: {} }], [edge("Tick", "N")]);
  const flow = await h.flow(def, "draft");
  const state = computeScheduleState(def, h.clock.now);
  await patchFlow(h.db, flow.id, (f) => ({ ...f, status: "paused", schedule_state: state, next_run_at: earliestRun(state) }));
  h.advance(20 * 60_000);
  assert.equal((await h.runner.scanSchedules()).due, 0);

  const limited = new FlowRunner({ db: h.db, now: () => h.clock.now, isPro: async () => false, createServices: ({ subFlows }) => ({ ...h.services.services, flows: subFlows }) });
  const fresh = await createFlow(h.db, { userId: USER, name: "Q", description: "", definition: simple(), assumptions: [], confidenceScore: 1, tags: [], originChatId: null });
  for (let i = 0; i < 100; i += 1) await limited.start({ flow: fresh, mode: "manual", deferred: true });
  await assert.rejects(limited.start({ flow: fresh, mode: "manual", deferred: true }), /used all 100 automation runs/);
});

test("a failing background run notifies the owner and eventually pauses the automation", async () => {
  const h = harness();
  const def = buildDefinition(
    [manual("Start"), { name: "Boom", type: "core.stop_error", parameters: { message: "kaput" } }],
    [edge("Start", "Boom")]
  );
  const flow = await h.flow(def);
  for (let i = 0; i < 5; i += 1) await h.runner.start({ flow, mode: "webhook", triggerNode: "Start" });
  const after = await getFlow(h.db, USER, flow.id);
  assert.equal(after?.status, "paused");
  assert.equal(after?.consecutive_failures, 5);
  const failures = h.notices.filter((n) => /Automation failed/.test(n.title));
  assert.equal(failures.length, 5);
  assert.match(failures[0].message, /Step "Boom" failed: kaput/);
  assert.match(failures[4].message, /paused it/);
});

test("a success resets the failure streak, and chat-driven failures do not post notices", async () => {
  const h = harness();
  const def = buildDefinition(
    [manual("Start", { n: 1 }), { name: "Gate", type: "core.if", parameters: { conditions: [{ left: "{{ $json.n }}", operator: "equals", right: 1 }] } }, { name: "Boom", type: "core.stop_error", parameters: { message: "x" } }, { name: "Ok", type: "core.noop", parameters: {} }],
    [edge("Start", "Gate"), edge("Gate", "Boom", "false"), edge("Gate", "Ok", "true")]
  );
  const flow = await h.flow(def);
  await patchFlow(h.db, flow.id, (f) => ({ ...f, consecutive_failures: 3 }));
  await h.runner.start({ flow, mode: "manual" });
  assert.equal((await getFlow(h.db, USER, flow.id))?.consecutive_failures, 0);
  const failing = buildDefinition([manual("Start"), { name: "Boom", type: "core.stop_error", parameters: { message: "x" } }], [edge("Start", "Boom")]);
  const bad = await h.flow(failing, "active", "Bad");
  const out = await h.runner.start({ flow: bad, mode: "manual" });
  assert.equal(out.run.status, "failed");
  assert.equal(h.notices.length, 0, "the chat turn reports it directly");
});

test("an error automation is started when another one fails", async () => {
  const h = harness();
  const handler = buildDefinition(
    [{ name: "Failed", type: "trigger.error", parameters: {} }, { name: "Log", type: "app.notify", parameters: { message: "{{ $json.automation.name }} broke at {{ $json.node }}: {{ $json.message }}" } }],
    [edge("Failed", "Log")]
  );
  const handlerFlow = await h.flow(handler, "active", "Handler");
  const main = buildDefinition(
    [manual("Start"), { name: "Boom", type: "core.stop_error", parameters: { message: "kaput" } }],
    [edge("Start", "Boom")],
    { settings: { errorFlowId: handlerFlow.id, notifyOnFailure: false } }
  );
  const mainFlow = await h.flow(main, "active", "Main");
  await h.runner.start({ flow: mainFlow, mode: "schedule", triggerNode: "Start" });
  assert.deepEqual(h.services.calls.notifications.map((n) => n.message), ["Main broke at Boom: kaput"]);
});

test("cancel stops a waiting run and sticks", async () => {
  const h = harness();
  const flow = await h.flow(approvalFlow());
  const a = await h.runner.start({ flow, mode: "manual" });
  const canceled = await h.runner.cancel(USER, a.run.id);
  assert.equal(canceled?.status, "canceled");
  h.advance(30 * 3_600_000);
  await h.runner.sweep();
  assert.equal((await getRunDoc(h.db, a.run.id))?.run.status, "canceled");
});

test("retry resumes a failed run from the failed step without repeating finished ones", async () => {
  let fail = true;
  const h = harness({ fake: { http: () => (fail ? { status: 500, ok: false, body: "boom" } : { body: { ok: 1 } }) } });
  const def = buildDefinition(
    [manual("Start", { n: 1 }), { name: "Step A", type: "data.math", parameters: { operation: "add", field: "n", operand: 1 } }, { name: "Fetch", type: "app.http", parameters: { url: "https://api.example.com/x" } }],
    [edge("Start", "Step A"), edge("Step A", "Fetch")]
  );
  const flow = await h.flow(def);
  const first = await h.runner.start({ flow, mode: "manual" });
  assert.equal(first.run.status, "failed");
  await assert.rejects(h.runner.retry({ userId: USER, runId: "nope" }), /no such run/);
  fail = false;
  const retry = await h.runner.retry({ userId: USER, runId: first.run.id });
  assert.equal(retry.run.status, "success");
  assert.equal(retry.run.mode, "retry");
  assert.equal(retry.run.parent_run_id, first.run.id);
  assert.equal(h.services.calls.http.length, 2);
  await assert.rejects(h.runner.retry({ userId: USER, runId: retry.run.id }), /Only a failed run can be retried/);
});

test("a run that exhausts its time budget is queued and finished by the scheduler", async () => {
  const h = harness();
  const flow = await h.flow(simple());
  const outcome = await h.runner.start({ flow, mode: "manual", budgetMs: -1 });
  assert.equal(outcome.run.status, "queued");
  assert.equal((await h.runner.sweep()).resumed, 1);
  assert.equal((await getRunDoc(h.db, outcome.run.id))?.run.status, "success");
});

test("a run whose worker died is recovered once its lease expires", async () => {
  const h = harness();
  const flow = await h.flow(simple());
  const outcome = await h.runner.start({ flow, mode: "manual", deferred: true });
  const crashed = new FlowRunner({ db: h.db, now: () => h.clock.now, workerId: "dead", createServices: () => { throw new Error("worker died"); } });
  await crashed.execute(outcome.run.id).catch(() => undefined);
  // The crashed worker recorded a failure; simulate a hard kill instead by leaving a stale lease.
  await patchFlow(h.db, flow.id, (f) => f);
  const stuck = await h.runner.start({ flow, mode: "manual", deferred: true });
  const { claimRun } = await import("./store");
  await claimRun(h.db, stuck.run.id, "dead_worker", h.clock.now);
  assert.equal((await getRunDoc(h.db, stuck.run.id))?.run.status, "running");
  assert.equal((await h.runner.sweep()).recovered, 0, "lease still valid");
  h.advance(10 * 60_000);
  const swept = await h.runner.sweep();
  assert.equal(swept.recovered, 1);
  assert.equal((await getRunDoc(h.db, stuck.run.id))?.run.status, "success");
});

test("only one worker can hold a run at a time", async () => {
  const h = harness();
  const flow = await h.flow(simple());
  const outcome = await h.runner.start({ flow, mode: "manual", deferred: true });
  const other = new FlowRunner({ db: h.db, now: () => h.clock.now, workerId: "other", isPro: async () => true, createServices: ({ subFlows }) => ({ ...h.services.services, flows: subFlows }) });
  const [a, b] = await Promise.all([h.runner.execute(outcome.run.id), other.execute(outcome.run.id)]);
  const executed = [a, b].filter((r) => r.resultItems.length > 0);
  assert.equal(executed.length, 1, "the run was executed by exactly one worker");
  assert.equal(h.services.calls.tools.length, 0);
});

test("idempotent starts return the existing run instead of running twice", async () => {
  const h = harness();
  const flow = await h.flow(simple());
  const first = await h.runner.start({ flow, mode: "webhook", triggerNode: "Start", runId: "hook_abc" });
  const second = await h.runner.start({ flow, mode: "webhook", triggerNode: "Start", runId: "hook_abc" });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.run.id, first.run.id);
  assert.equal((await listRuns(h.db, USER, { flowId: flow.id })).length, 1);
});

test("concurrency=skip refuses to overlap with a run that is still in progress", async () => {
  const h = harness();
  const def = buildDefinition(
    [manual("Start"), { name: "Pause", type: "core.wait", parameters: { mode: "duration", amount: 1, unit: "days" } }],
    [edge("Start", "Pause")],
    { settings: { concurrency: "skip" } }
  );
  const flow = await h.flow(def);
  await h.runner.start({ flow, mode: "webhook", triggerNode: "Start", deferred: true });
  await assert.rejects(h.runner.start({ flow, mode: "webhook", triggerNode: "Start" }), /already in progress/);
});

test("sub-flows run through the runner and cannot pause", async () => {
  const h = harness();
  const child = buildDefinition(
    [{ name: "In", type: "trigger.sub_flow", parameters: {} }, { name: "Triple", type: "data.math", parameters: { operation: "multiply", field: "n", operand: 3 } }],
    [edge("In", "Triple")]
  );
  const childFlow = await h.flow(child, "active", "Triple it");
  const parent = buildDefinition(
    [manual("Start", { n: 5 }), { name: "Call", type: "core.sub_flow", parameters: { flowId: childFlow.id } }],
    [edge("Start", "Call")]
  );
  const parentFlow = await h.flow(parent);
  const outcome = await h.runner.start({ flow: parentFlow, mode: "manual" });
  assert.equal(outcome.run.status, "success", outcome.run.error?.message);
  assert.deepEqual(outcome.resultItems.map((i) => i.json), [{ n: 15 }]);
  const runs = await listRuns(h.db, USER, { flowId: childFlow.id });
  assert.equal(runs[0].mode, "sub_flow");
  assert.equal(runs[0].parent_run_id, outcome.run.id);

  const pausing = buildDefinition(
    [{ name: "In", type: "trigger.sub_flow", parameters: {} }, { name: "Ask", type: "core.approval", parameters: { message: "ok?" } }],
    [edge("In", "Ask")]
  );
  const pausingFlow = await h.flow(pausing, "active", "Pauses");
  const caller = buildDefinition([manual("Start"), { name: "Call", type: "core.sub_flow", parameters: { flowId: pausingFlow.id } }], [edge("Start", "Call")]);
  const callerFlow = await h.flow(caller, "active", "Caller");
  const failed = await h.runner.start({ flow: callerFlow, mode: "manual" });
  assert.equal(failed.run.status, "failed");
  assert.match(failed.run.error?.message ?? "", /pause/);
  const children = await listRuns(h.db, USER, { flowId: pausingFlow.id });
  assert.equal(children[0].status, "canceled", "the orphaned child is cancelled");
});

test("the stored run keeps the definition it started with, even if the automation is edited", async () => {
  const h = harness();
  const def = buildDefinition(
    [manual("Start"), { name: "Pause", type: "core.wait", parameters: { mode: "duration", amount: 1, unit: "hours" } }, { name: "Mark", type: "data.set", parameters: { fields: [{ name: "v", value: "old" }] } }],
    [edge("Start", "Pause"), edge("Pause", "Mark")]
  );
  const flow = await h.flow(def);
  const waiting = await h.runner.start({ flow, mode: "manual" });
  const edited = buildDefinition([manual("Start"), { name: "Pause", type: "core.wait", parameters: { mode: "duration", amount: 1, unit: "hours" } }, { name: "Mark", type: "data.set", parameters: { fields: [{ name: "v", value: "new" }] } }], [edge("Start", "Pause"), edge("Pause", "Mark")]);
  const current = await getFlow(h.db, USER, flow.id);
  await saveFlow(h.db, { ...(current as FlowRecord), definition: edited, version: 2 });
  h.advance(2 * 3_600_000);
  await h.runner.sweep();
  assert.deepEqual((await getRunDoc(h.db, waiting.run.id))?.run.result_preview, [{ v: "old" }]);
});

test("collections for run data are the documented ones", () => {
  assert.equal(COLLECTIONS.FLOW_RUNS, "flow_runs");
  assert.equal(COLLECTIONS.FLOW_RUN_STEPS, "flow_run_steps");
});
