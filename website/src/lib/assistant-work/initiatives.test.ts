import assert from "node:assert/strict";
import test from "node:test";

import { createAssistant, type AssistantRecord } from "../business-accounts/assistants";
import type { BusinessRecord } from "../business-accounts/service";
import { notesWithDates, runInitiatives } from "./initiatives";
import type { TaskRecord } from "./tasks";

test("only notes that name a date are considered", () => {
  const notes = [
    { id: "a", text: "Call Rahul on 2026-10-15 about the invoice" },
    { id: "b", text: "Call Rahul about the invoice" },
    { id: "c", text: "Follow up with Meera on Oct 14" },
    { id: "d", text: "Meeting 15th October with the vendor" },
    { id: "e", text: "Prefers short emails" },
  ];
  assert.deepEqual(notesWithDates(notes).map((note) => note.id), ["a", "c", "d"]);
});

function setup(options: { generate: unknown; allowed?: boolean }) {
  const assistant: AssistantRecord = {
    ...createAssistant({ id: "a1", businessId: "acme", assigneeId: "acme__sam", now: new Date("2026-10-13T00:00:00Z") }),
    memory: [
      { id: "n1", text: "Call Rahul on 2026-10-13 about the invoice" },
      { id: "n2", text: "Prefers short emails" },
    ],
  };
  const started: Array<{ instruction: string; sourceNoteId: string }> = [];
  let modelCalls = 0;
  const report = runInitiatives({
    businesses: { listBusinesses: async () => [{ id: "acme", platformCeilingUsdMonthly: 10 } as BusinessRecord] },
    assistants: { listAssistants: async () => [assistant] },
    spend: { tryRecord: async () => (options.allowed === false ? { allowed: false, blockedBy: "cap" } : { allowed: true }) },
    generate: async () => {
      modelCalls += 1;
      return options.generate;
    },
    initiate: async (input) => {
      started.push({ instruction: input.instruction, sourceNoteId: input.sourceNoteId });
      return { id: "t" } as TaskRecord;
    },
    now: () => new Date("2026-10-13T08:00:00Z"),
  });
  return { report, started, calls: () => modelCalls };
}

test("a due note is handed to initiate; notes the model made up are ignored", async () => {
  const { report, started } = setup({
    generate: { followUps: [{ noteId: "n1", instruction: "Call Rahul about the invoice" }, { noteId: "ghost", instruction: "Call someone" }] },
  });
  assert.deepEqual(await report, { assistantsChecked: 1, started: 1, skipped: 0 });
  assert.deepEqual(started, [{ instruction: "Call Rahul about the invoice", sourceNoteId: "n1" }]);
});

test("a spending cap, or a malformed answer, starts nothing", async () => {
  const capped = setup({ generate: { followUps: [] }, allowed: false });
  assert.deepEqual(await capped.report, { assistantsChecked: 1, started: 0, skipped: 1 });
  assert.equal(capped.calls(), 0, "no model call once capped");

  const bad = setup({ generate: { followUps: "nope" } });
  assert.deepEqual(await bad.report, { assistantsChecked: 1, started: 0, skipped: 1 });
});
