import assert from "node:assert/strict";
import test from "node:test";

import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import type { ToolContext } from "../types";
import {
  AUTOMATION_TOOL_NAMES,
  automationRunsTool,
  automationStorageTool,
  getAutomationTools,
  importAutomationTool,
  manageAutomationTool,
  saveAutomationTool,
  testAutomationTool,
} from "./automations";

function context(): ToolContext {
  return { userId: "user_1", adminDb: new InMemoryFirestore().asFirestore(), chatId: "chat_1" };
}

type AnyTool = {
  description?: string;
  inputSchema: { safeParse: (value: unknown) => { success: boolean; error?: { message: string } } };
  needsApproval?: boolean | ((input: unknown) => boolean | Promise<boolean>);
  execute: (input: unknown, options?: unknown) => Promise<unknown>;
};

const asTool = (value: unknown) => value as AnyTool;

async function needsApproval(tool: unknown, input: unknown) {
  const flag = asTool(tool).needsApproval;
  return typeof flag === "function" ? await flag(input) : flag === true;
}

test("the registry exposes exactly the documented tools, each with a real description", () => {
  const tools = getAutomationTools(context());
  assert.deepEqual(Object.keys(tools).sort(), [...AUTOMATION_TOOL_NAMES].sort());
  for (const [name, tool] of Object.entries(tools)) {
    assert.ok((asTool(tool).description ?? "").length > 80, `${name} needs a useful description`);
  }
});

test("a typical model-written definition passes the save schema", () => {
  const schema = asTool(saveAutomationTool(context())).inputSchema;
  const good = schema.safeParse({
    name: "Weekly digest",
    nodes: [
      { name: "Monday", type: "trigger.schedule", parameters: { mode: "weekly", days: ["mon"], time: "09:00" } },
      { name: "Tell me", type: "app.notify", parameters: { message: "hello" } },
    ],
    connections: [{ from: "Monday", to: "Tell me" }],
    settings: { timezone: "Europe/London" },
    assumptions: ["Posted in this chat"],
    confidenceScore: 0.85,
  });
  assert.equal(good.success, true, good.error?.message);
  assert.equal(schema.safeParse({ name: "x", nodes: [], assumptions: [], confidenceScore: 0.5 }).success, false, "needs at least one node");
  assert.equal(schema.safeParse({ name: "x", nodes: [{ name: "a", type: "core.noop" }], confidenceScore: 0.5 }).success, false, "assumptions are required");
  assert.equal(schema.safeParse({ name: "x", nodes: [{ name: "a", type: "core.noop" }], assumptions: [], confidenceScore: 3 }).success, false, "confidence is 0-1");
});

test("gated actions demand the approval card and carry a readable requestedAction", async () => {
  const c = context();
  const manage = manageAutomationTool(c);
  assert.equal(await needsApproval(manage, { id: "f", action: "activate" }), true);
  assert.equal(await needsApproval(manage, { id: "f", action: "archive" }), true);
  assert.equal(await needsApproval(manage, { id: "f", action: "pause" }), false);
  assert.equal(await needsApproval(manage, { id: "f", action: "rotate_webhook" }), false);
  const schema = asTool(manage).inputSchema;
  assert.equal(schema.safeParse({ id: "f", action: "activate" }).success, false, "requestedAction is required");
  assert.equal(schema.safeParse({ id: "f", action: "activate", requestedAction: "ok" }).success, false, "and must say something");
  assert.equal(
    schema.safeParse({ id: "f", action: "activate", requestedAction: "Switch on 'Daily digest': it posts a summary here every weekday at 09:00." }).success,
    true
  );

  const runs = automationRunsTool(c);
  for (const action of ["approve", "retry"]) assert.equal(await needsApproval(runs, { action }), true, action);
  for (const action of ["list", "get", "pending_approvals", "cancel", "reject"]) assert.equal(await needsApproval(runs, { action }), false, action);

  const storage = automationStorageTool(c);
  assert.equal(await needsApproval(storage, { action: "delete_rows" }), true);
  assert.equal(await needsApproval(storage, { action: "secret_delete" }), true);
  assert.equal(await needsApproval(storage, { action: "rows" }), false);
  assert.equal(await needsApproval(storage, { action: "secret_set" }), false);
});

test("read-only and draft-producing tools never ask for approval", async () => {
  const c = context();
  const tools = getAutomationTools(c);
  for (const name of ["automationCatalog", "getAutomation", "testAutomation", "saveAutomation", "editAutomation", "importAutomation"] as const) {
    assert.equal(await needsApproval(tools[name], {}), false, name);
  }
});

test("tool failures come back as readable results, never as thrown errors", async () => {
  const c = context();
  const missing = (await asTool(testAutomationTool(c)).execute({ id: "does_not_exist" })) as { ok: false; error: string };
  assert.equal(missing.ok, false);
  assert.match(missing.error, /no automation with id 'does_not_exist'/);

  const noWorkflow = (await asTool(importAutomationTool(c)).execute({ source: "n8n", save: false })) as { ok: false; error: string };
  assert.match(noWorkflow.error, /needs the workflow JSON/);
  const noTemplate = (await asTool(importAutomationTool(c)).execute({ source: "template" })) as { ok: false; error: string };
  assert.match(noTemplate.error, /needs templateId/);

  const badRunId = (await asTool(automationRunsTool(c)).execute({ action: "get" })) as { ok: false; error: string };
  assert.match(badRunId.error, /needs runId/);
  const noNode = (await asTool(manageAutomationTool(c)).execute({ id: "x", action: "rotate_webhook", requestedAction: "Rotate the webhook URL for this automation." })) as { ok: false; error: string };
  assert.match(noNode.error, /(needs webhookNode|no automation with id)/);
});

test("the catalog tool works without any integrations and teaches the palette", async () => {
  const c = context();
  const overview = (await asTool(getAutomationTools(c).automationCatalog).execute({})) as { guide: string; nodeTypes: Record<string, string[]> };
  assert.match(overview.guide, /HOW AUTOMATIONS WORK/);
  const lines = Object.values(overview.nodeTypes).flat();
  assert.ok(lines.length >= 40);
  assert.ok(lines.some((l) => l.startsWith("core.approval")));
  const templates = (await asTool(getAutomationTools(c).automationCatalog).execute({ topic: "templates" })) as { templates: unknown[] };
  assert.ok(templates.templates.length >= 10);
});
