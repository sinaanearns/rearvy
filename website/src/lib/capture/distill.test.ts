import assert from "node:assert/strict";
import test from "node:test";

import { createAssistant } from "../business-accounts/assistants";
import { MIN_MINUTES_TO_DISTILL, applyDistillation, buildDistillationPrompt, consumedEventIds, distill } from "./distill";
import type { StoredCaptureEvent } from "./ingest";
import { summarizeActivity } from "./summarize";

const now = new Date("2026-10-13T18:00:00Z");

function event(id: string, app: string, startMinute: number, minutes: number, title = ""): StoredCaptureEvent {
  const start = new Date(Date.UTC(2026, 9, 13, 9, startMinute));
  return {
    id,
    businessId: "acme",
    memberId: "acme__sam",
    kind: "app_focus",
    app,
    title,
    capturedAt: start.toISOString(),
    durationMs: minutes * 60_000,
    receivedAt: now.toISOString(),
  };
}

// 9:00 mail (10m) -> excel (15m) -> mail (5m) -> excel (10m): a repeated mail/excel routine.
const events = [
  event("e1", "outlook", 0, 10, "Inbox"),
  event("e2", "excel", 10, 15, "Invoices 2026"),
  event("e3", "outlook", 25, 5, "Inbox"),
  event("e4", "excel", 30, 10, "Invoices 2026"),
];

const goodOutput = {
  assumptions: ["Invoices are handled in Excel after reading mail"],
  confidence_score: 0.8,
  playbooks: [{ title: "Process invoice emails", body: "Read new invoice emails, then record each one in the Invoices sheet." }],
  memory: [{ text: "Works through the inbox before updating spreadsheets" }],
};

const assistant = () => createAssistant({ id: "a1", businessId: "acme", assigneeId: "acme__sam", now });

test("activity is summarized deterministically into minutes, titles and transitions", () => {
  const summary = summarizeActivity(events);
  assert.ok(summary);
  assert.equal(summary.totalMinutes, 40);
  assert.deepEqual(summary.apps.map((app) => [app.app, app.minutes, app.sessions]), [
    ["excel", 25, 2],
    ["outlook", 15, 2],
  ]);
  assert.deepEqual(summary.apps[0].topTitles, ["Invoices 2026"]);
  assert.deepEqual(summary.transitions, [
    { from: "outlook", to: "excel", count: 2 },
    { from: "excel", to: "outlook", count: 1 },
  ]);
  assert.equal(summary.byHour[9], 40);
  assert.equal(summary.to, "2026-10-13T09:40:00.000Z");
  assert.equal(summarizeActivity([]), null);
});

test("a long break between events is not counted as a switch", () => {
  const summary = summarizeActivity([event("a", "outlook", 0, 5), event("b", "excel", 120, 5)]);
  assert.deepEqual(summary?.transitions, []);
});

test("the prompt carries only the summary, never raw events", () => {
  const summary = summarizeActivity(events);
  assert.ok(summary);
  const { prompt, system } = buildDistillationPrompt(summary);
  assert.match(prompt, /"transitions"/);
  assert.doesNotMatch(prompt, /"capturedAt"|"receivedAt"|acme__sam/);
  assert.match(system, /never content/);
});

test("a confident, valid answer is applied to the assistant and the events are consumed", async () => {
  let ids = 0;
  const outcome = await distill({
    events,
    assistant: assistant(),
    generate: async () => goodOutput,
    now,
    newId: () => `id${++ids}`,
  });
  assert.equal(outcome.status, "applied");
  if (outcome.status !== "applied") return;
  assert.equal(outcome.playbooksAdded, 1);
  assert.equal(outcome.memoryAdded, 1);
  assert.equal(outcome.assistant.playbooks[0].title, "Process invoice emails");
  assert.deepEqual(consumedEventIds(events, outcome.consumedThrough).sort(), ["e1", "e2", "e3", "e4"]);
  // Events that came in after the summary are not consumed.
  const later = [...events, event("e5", "word", 50, 10)];
  assert.deepEqual(consumedEventIds(later, outcome.consumedThrough).sort(), ["e1", "e2", "e3", "e4"]);
});

test("too little activity and no events skip the model call entirely", async () => {
  let calls = 0;
  const generate = async () => {
    calls += 1;
    return goodOutput;
  };
  assert.deepEqual(await distill({ events: [], assistant: assistant(), generate, now, newId: () => "x" }), {
    status: "skipped",
    reason: "no-events",
  });
  const brief = [event("s1", "excel", 0, MIN_MINUTES_TO_DISTILL - 5)];
  assert.deepEqual(await distill({ events: brief, assistant: assistant(), generate, now, newId: () => "x" }), {
    status: "skipped",
    reason: "not-enough-activity",
  });
  assert.equal(calls, 0);
});

test("low confidence, invalid output and model failures are discarded and nothing is consumed", async () => {
  const run = (generate: () => Promise<unknown>) => distill({ events, assistant: assistant(), generate, now, newId: () => "x" });

  assert.deepEqual(await run(async () => ({ ...goodOutput, confidence_score: 0.3 })), {
    status: "discarded",
    reason: "low-confidence",
    consumedThrough: null,
  });
  for (const bad of [
    null,
    "not json",
    { ...goodOutput, confidence_score: 2 },
    { ...goodOutput, assumptions: undefined },
    { ...goodOutput, playbooks: [{ title: "x", body: "too short" }] },
    { ...goodOutput, playbooks: Array.from({ length: 9 }, () => goodOutput.playbooks[0]) },
  ]) {
    assert.deepEqual(await run(async () => bad), { status: "discarded", reason: "invalid-output", consumedThrough: null });
  }
  assert.deepEqual(
    await run(async () => {
      throw new Error("timeout");
    }),
    { status: "discarded", reason: "model-failed", consumedThrough: null }
  );
});

test("applying merges playbooks by title and flags a same-titled playbook with different content", () => {
  const base = assistant();
  const first = applyDistillation(base, goodOutput as never, now, (() => {
    let n = 0;
    return () => `p${++n}`;
  })());
  assert.equal(first.playbooksAdded, 1);

  let counter = 0;
  const same = applyDistillation(first.assistant, goodOutput as never, now, () => `q${++counter}`);
  assert.equal(same.playbooksAdded, 0, "an identical playbook is not added twice");
  assert.equal(same.memoryAdded, 0);

  const changed = applyDistillation(
    first.assistant,
    { ...goodOutput, playbooks: [{ title: "process invoice emails", body: "Escalate every invoice to finance before recording it." }] } as never,
    now,
    () => `r${++counter}`
  );
  assert.equal(changed.playbooksAdded, 0);
  assert.equal(changed.assistant.playbookConflicts.length, 1, "the owner decides which version to keep");
});

test("file activity is summarized by folder and file type, and shown to the model without raw paths per event", () => {
  const file = (id: string, path: string, minute: number): StoredCaptureEvent => ({
    id,
    businessId: "acme",
    memberId: "acme__sam",
    kind: "file_activity",
    path,
    capturedAt: new Date(Date.UTC(2026, 9, 13, 9, minute)).toISOString(),
    receivedAt: now.toISOString(),
  });
  const summary = summarizeActivity([
    ...events,
    file("f1", "Documents/Invoices/a.xlsx", 1),
    file("f2", "Documents/Invoices/b.xlsx", 2),
    file("f3", "Documents/Invoices/c.pdf", 3),
    file("f4", "Documents/Notes/todo.md", 4),
    file("f5", "readme", 5),
  ]);
  assert.ok(summary);
  assert.deepEqual(summary.files, [
    { folder: "Documents/Invoices", count: 3, extensions: ["xlsx", "pdf"] },
    { folder: "Documents/Notes", count: 1, extensions: ["md"] },
    { folder: "(top level)", count: 1, extensions: [] },
  ]);
  // File events never inflate app minutes, and an app-less day yields no summary at all.
  assert.equal(summary.totalMinutes, 40);
  assert.equal(summarizeActivity([file("f9", "Documents/a.txt", 1)]), null);
  assert.equal(JSON.stringify(buildDistillationPrompt(summary)).includes("a.xlsx"), false);
});

test("a file event is consumed together with the app events it was summarized with", () => {
  const file: StoredCaptureEvent = {
    id: "f1",
    businessId: "acme",
    memberId: "acme__sam",
    kind: "file_activity",
    path: "Documents/a.txt",
    capturedAt: "2026-10-13T09:20:00.000Z",
    receivedAt: now.toISOString(),
  };
  assert.deepEqual(consumedEventIds([...events, file], "2026-10-13T09:40:00.000Z").sort(), ["e1", "e2", "e3", "e4", "f1"]);
  assert.deepEqual(consumedEventIds([file], "2026-10-13T09:10:00.000Z"), [], "a later file event is kept");
});
