import assert from "node:assert/strict";
import test from "node:test";

import { parseAgentReport, selectAgentToolNames } from "./agent-task";
import {
  buildInstructionDefinition,
  cleanAppearance,
  cleanSchedule,
  readEditorView,
  runTitle,
  type InstructionSettings,
} from "./editor";
import { validateDefinition } from "./graph";
import { nodeRegistry } from "./nodes";
import { buildDefinition, runDefinition } from "./test-support";
import { FlowError } from "./types";

const hourly: InstructionSettings = {
  instructions: "Find five new manpower companies in the UAE.",
  access: "standard",
  notify: true,
  schedule: { mode: "cron", cron: "0 9-17 * * 1-5" },
};

function validate(settings: InstructionSettings) {
  return validateDefinition(buildInstructionDefinition(settings, "Asia/Dubai"), { registry: nodeRegistry });
}

test("an instruction automation validates and reads back the same settings", () => {
  const report = validate(hourly);
  assert.equal(report.ok, true, report.errors.join(" | "));
  assert.deepEqual(report.sideEffects, [], "standard access drafts only, so it is not a side effect");
  const view = readEditorView(report.definition!);
  assert.equal(view.kind, "instructions");
  if (view.kind !== "instructions") return;
  assert.equal(view.instructions, hourly.instructions);
  assert.equal(view.access, "standard");
  assert.equal(view.notify, true);
  assert.deepEqual(view.schedule, hourly.schedule);
});

test("routine access is a write side effect, so turning it on needs a new activation", () => {
  const report = validate({ ...hourly, access: "routine", notify: false });
  assert.equal(report.ok, true, report.errors.join(" | "));
  assert.deepEqual(report.sideEffects.map((e) => e.risk), ["write"]);
  const view = readEditorView(report.definition!);
  assert.equal(view.kind === "instructions" && view.notify, false);
});

test("no schedule means a manual trigger", () => {
  const report = validate({ ...hourly, schedule: null });
  assert.equal(report.ok, true, report.errors.join(" | "));
  const view = readEditorView(report.definition!);
  assert.equal(view.kind === "instructions" && view.schedule, null);
});

test("a step-built automation reads as a workflow with an editable single schedule", () => {
  const definition = buildDefinition(
    [
      { name: "Every day", type: "trigger.schedule", parameters: { mode: "daily", time: "09:00" } },
      { name: "Summarize", type: "ai.summarize", parameters: { style: "bullets" } },
    ],
    [{ from: "Every day", to: "Summarize" }]
  );
  const view = readEditorView(definition);
  assert.deepEqual(view, { kind: "workflow", schedule: { mode: "daily", time: "09:00" }, scheduleEditable: true });
});

test("cleanSchedule accepts engine schedules and rejects broken ones", () => {
  assert.deepEqual(cleanSchedule({ mode: "weekly", days: ["mon", "fri"], time: "08:30" }), { mode: "weekly", days: ["mon", "fri"], time: "08:30" });
  assert.equal(cleanSchedule(null), null);
  assert.throws(() => cleanSchedule({ mode: "daily" }), FlowError);
  assert.throws(() => cleanSchedule({ mode: "cron", cron: "nope" }), FlowError);
  assert.throws(() => cleanSchedule({ mode: "sometimes" }), FlowError);
});

test("cleanAppearance keeps only known colors and icon-like names", () => {
  assert.deepEqual(cleanAppearance({ icon: "rocket", color: "blue" }), { icon: "rocket", color: "blue" });
  assert.deepEqual(cleanAppearance({ icon: "<script>", color: "#fff" }), { icon: null, color: null });
  assert.equal(cleanAppearance("blue"), undefined);
});

test("runTitle reads the worker's title from the run preview", () => {
  assert.equal(runTitle({ result_preview: [{ title: "12 leads found", summary: "..." }] }), "12 leads found");
  assert.equal(runTitle({ result_preview: [{ other: 1 }] }), null);
  assert.equal(runTitle({ result_preview: null }), null);
});

test("the AI worker step runs the gateway and outputs title and summary", async () => {
  const definition = buildInstructionDefinition({ ...hourly, schedule: null }, "UTC");
  const result = await runDefinition(buildDefinition(definition.nodes, definition.connections), {
    fake: { agent: () => ({ title: "5 companies found", summary: "Listed five.", toolsUsed: ["webSearch"] }) },
  });
  assert.equal(result.status, "success", result.error?.message);
  assert.equal(result.fake.calls.agent.length, 1);
  assert.deepEqual(result.fake.calls.agent[0], { instructions: hourly.instructions, access: "standard", readOnly: false });
  assert.equal(result.fake.calls.notifications.length, 1);
  assert.equal(result.fake.calls.notifications[0].title, "5 companies found");
  assert.equal(result.resultItems[0].json.title, "5 companies found");
});

test("a test run hands the worker read-only mode and sends nothing", async () => {
  const definition = buildInstructionDefinition({ ...hourly, schedule: null }, "UTC");
  const result = await runDefinition(buildDefinition(definition.nodes, definition.connections), { dryRun: true });
  assert.equal(result.status, "success", result.error?.message);
  assert.equal(result.fake.calls.agent[0].readOnly, true);
  assert.equal(result.fake.calls.notifications.length, 0);
});

test("parseAgentReport splits a TITLE line from the report", () => {
  assert.deepEqual(parseAgentReport("TITLE: 12 manpower emails drafted\n\nDrafted 12 emails."), {
    title: "12 manpower emails drafted",
    summary: "Drafted 12 emails.",
  });
  assert.deepEqual(parseAgentReport("**TITLE:** Done\n\nBody"), { title: "Done", summary: "Body" });
  assert.equal(parseAgentReport("No title here. More text.").title, "No title here.");
});

test("selectAgentToolNames drops automation controls and keeps reads only in tests", () => {
  const risk = (name: string) => ({ webSearch: "read", createDraft: "draft", createCalendarEvent: "write" })[name] ?? null;
  const names = ["webSearch", "createDraft", "createCalendarEvent", "saveAutomation", "runAutomation", "mcp_composio_gmail"];
  assert.deepEqual(selectAgentToolNames(names, { readOnly: false, riskOf: risk }), ["webSearch", "createDraft", "createCalendarEvent", "mcp_composio_gmail"]);
  assert.deepEqual(selectAgentToolNames(names, { readOnly: true, riskOf: risk }), ["webSearch", "mcp_composio_gmail"]);
});

test("full access is a publish side effect that needs no separate approval step", () => {
  const report = validate({ ...hourly, access: "full" });
  assert.equal(report.ok, true, report.errors.join(" | "));
  assert.deepEqual(report.sideEffects.map((e) => e.risk), ["publish"]);
  const view = readEditorView(report.definition!);
  assert.equal(view.kind === "instructions" && view.access, "full");
});

test("a full-access worker hands full access to the gateway", async () => {
  const definition = buildInstructionDefinition({ ...hourly, access: "full", schedule: null, notify: false }, "UTC");
  const result = await runDefinition(buildDefinition(definition.nodes, definition.connections));
  assert.equal(result.status, "success", result.error?.message);
  assert.equal(result.fake.calls.agent[0].access, "full");
});

test("automations never get delete, payment or credential tools from MCP connections", () => {
  const names = ["mcp_zapier_gmail_send_email", "mcp_zapier_gmail_delete_email", "mcp_n8n_stripe_create_refund", "mcp_your_composio_composio_multi_execute_tool"];
  assert.deepEqual(selectAgentToolNames(names, { readOnly: false, riskOf: () => null }), ["mcp_zapier_gmail_send_email", "mcp_your_composio_composio_multi_execute_tool"]);
});
