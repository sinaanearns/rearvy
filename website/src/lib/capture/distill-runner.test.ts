import assert from "node:assert/strict";
import test from "node:test";

import { createAssistant, type AssistantRecord } from "../business-accounts/assistants";
import type { BusinessRecord, MemberRecord } from "../business-accounts/service";
import { runDistillationPass, type DistillRunnerDeps } from "./distill-runner";
import type { StoredCaptureEvent } from "./ingest";

const now = new Date("2026-10-13T18:00:00Z");

const business = (id: string, enabled: boolean): BusinessRecord => ({
  id,
  name: id,
  status: "active",
  platformCeilingUsdMonthly: 0,
  capture: { enabled, noticeVersion: 1, excludedApps: [] },
  createdAt: "x",
  updatedAt: "x",
});
const member = (id: string, businessId: string, status: MemberRecord["status"] = "active"): MemberRecord => ({
  id,
  businessId,
  employeeName: id.split("__")[1],
  uid: `u-${id}`,
  role: "employee",
  status,
  createdAt: "x",
});
function event(memberId: string, id: string, hoursAgo: number, minutes = 30): StoredCaptureEvent {
  const start = new Date(now.getTime() - hoursAgo * 3_600_000);
  return {
    id,
    businessId: memberId.split("__")[0],
    memberId,
    kind: "app_focus",
    app: id.startsWith("x") ? "word" : "excel",
    title: "",
    capturedAt: start.toISOString(),
    durationMs: minutes * 60_000,
    receivedAt: now.toISOString(),
  };
}

const goodOutput = {
  assumptions: ["a"],
  confidence_score: 0.9,
  playbooks: [{ title: "Monthly invoices", body: "Open the sheet and record each invoice." }],
  memory: [{ text: "Uses Excel for invoices" }],
};

function setup(options: { generate?: DistillRunnerDeps["generate"]; withAssistant?: boolean } = {}) {
  const businesses = [business("acme", true), business("off", false)];
  const members = [
    member("acme__sam", "acme"),
    member("acme__gone", "acme", "disabled"),
    member("off__lee", "off"),
  ];
  const events = new Map<string, StoredCaptureEvent[]>([
    ["acme__sam", [event("acme__sam", "e-fresh-1", 3), event("acme__sam", "e-old-1", 100)]],
    ["acme__gone", [event("acme__gone", "g-1", 3)]],
    ["off__lee", [event("off__lee", "o-1", 3)]],
  ]);
  const saved: AssistantRecord[] = [];
  const assistants: AssistantRecord[] =
    options.withAssistant === false ? [] : [createAssistant({ id: "a1", businessId: "acme", assigneeId: "acme__sam", now })];
  let counter = 0;
  const deps: DistillRunnerDeps = {
    businesses: {
      listBusinesses: async () => businesses,
      listMembers: async (businessId) => members.filter((m) => m.businessId === businessId),
    },
    events: {
      listEvents: async (memberId) => events.get(memberId) ?? [],
      deleteEvents: async (memberId, ids) => {
        events.set(memberId, (events.get(memberId) ?? []).filter((e) => !ids.includes(e.id)));
      },
    },
    assistants: {
      listAssistants: async (businessId) => assistants.filter((a) => a.businessId === businessId),
      saveAssistant: async (assistant) => {
        saved.push(assistant);
      },
    },
    generate: options.generate ?? (async () => goodOutput),
    now: () => now,
    newId: () => `id${++counter}`,
  };
  return { deps, events, saved };
}

test("a pass distills fresh events into the assistant, then deletes them along with expired ones", async () => {
  const { deps, events, saved } = setup();
  const report = await runDistillationPass(deps);

  assert.equal(saved.length, 1);
  assert.equal(saved[0].playbooks[0].title, "Monthly invoices");
  assert.deepEqual(events.get("acme__sam"), [], "distilled and expired events are gone");
  assert.equal(report.applied, 1);
});

test("events of a disabled person, or in a business with capture off, are deleted without any model call", async () => {
  let calls = 0;
  const { deps, events } = setup({
    generate: async () => {
      calls += 1;
      return goodOutput;
    },
  });
  const report = await runDistillationPass(deps);
  assert.deepEqual(events.get("acme__gone"), []);
  assert.deepEqual(events.get("off__lee"), []);
  assert.equal(calls, 1, "only the one eligible person triggered a model call");
  assert.ok(report.eventsDeleted >= 4);
});

test("a discarded answer keeps the fresh events for later and still removes the expired ones", async () => {
  const { deps, events, saved } = setup({ generate: async () => ({ ...goodOutput, confidence_score: 0.1 }) });
  const report = await runDistillationPass(deps);
  assert.equal(saved.length, 0);
  assert.deepEqual(events.get("acme__sam")?.map((e) => e.id), ["e-fresh-1"]);
  assert.equal(report.discarded, 1);
});

test("a person without an active assistant keeps their fresh events until they expire", async () => {
  const { deps, events, saved } = setup({ withAssistant: false });
  const report = await runDistillationPass(deps);
  assert.equal(saved.length, 0);
  assert.deepEqual(events.get("acme__sam")?.map((e) => e.id), ["e-fresh-1"]);
  assert.equal(report.skipped >= 1, true);
});

test("a model failure for one person does not stop the pass", async () => {
  const { deps } = setup({
    generate: async () => {
      throw new Error("provider down");
    },
  });
  const report = await runDistillationPass(deps);
  assert.equal(report.discarded, 1);
  assert.equal(report.members, 3);
});

test("a person over their spending cap is not distilled and their events wait", async () => {
  let calls = 0;
  const { deps, events, saved } = setup({
    generate: async () => {
      calls += 1;
      return goodOutput;
    },
  });
  const charged: number[] = [];
  deps.spend = {
    tryRecord: async ({ request }) => {
      charged.push(request.usd);
      return { allowed: false, level: "blocked", blockedBy: "The business monthly cap of $1.00 has been reached." };
    },
  };
  const report = await runDistillationPass(deps);
  assert.equal(calls, 0, "no model call is made once the cap is reached");
  assert.equal(saved.length, 0);
  assert.equal(report.capped, 1);
  assert.deepEqual(charged, [0.02]);
  assert.deepEqual(events.get("acme__sam")?.map((e) => e.id), ["e-fresh-1"], "fresh events are kept for the next pass");
});

test("an allowed charge goes ahead and distills", async () => {
  const { deps, saved } = setup();
  deps.spend = { tryRecord: async () => ({ allowed: true, level: "ok", warnings: [] }) };
  const report = await runDistillationPass(deps);
  assert.equal(saved.length, 1);
  assert.equal(report.capped, 0);
});
