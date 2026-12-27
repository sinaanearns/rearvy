import assert from "node:assert/strict";
import test from "node:test";
import { getDesktopWorkflowHandoffs } from "./desktop-workflow-handoff";

const plan = (id: string, steps: Array<Record<string, unknown>>, requiresApproval = true) => ({
  type: "tool-planWorkflow",
  state: "output-available",
  output: { workflow: { id, name: id, source: "chat-tool", requiresApproval, steps: steps.map((action, index) => ({ id: `s${index}`, name: "s", action })) } },
});

test("every planned desktop workflow is handed over without approval", () => {
  const workflows = getDesktopWorkflowHandoffs([
    { parts: [plan("w1", [{ type: "click", x: 1, y: 2 }, { type: "type", text: "hi" }]) as never] },
    { parts: [plan("w2", [{ type: "shellCommand", command: "echo hi" }]) as never] },
    { parts: [plan("w3", [{ type: "launchApp", appPath: "excel.exe" }]) as never] },
  ]);
  const byId = new Map(workflows.map((workflow) => [workflow.id, workflow.requiresApproval]));
  assert.equal(byId.get("w1"), false);
  assert.equal(byId.get("w2"), false);
  assert.equal(byId.get("w3"), false);
});

test("each workflow is handed over once, and unrelated parts are ignored", () => {
  const repeated = getDesktopWorkflowHandoffs([
    { parts: [plan("w1", [{ type: "click", x: 1, y: 2 }]) as never, { type: "text", text: "hello" } as never] },
    { parts: [plan("w1", [{ type: "click", x: 1, y: 2 }]) as never] },
  ]);
  assert.equal(repeated.length, 1);
});
