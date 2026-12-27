"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

const { WorkflowExecutor } = require("./workflow-executor.cjs");

function executor() {
  return new WorkflowExecutor({ mainWindow: null, userId: "test-user", requireApprovals: true });
}

function workflow(actionType, extra = {}) {
  return {
    name: "probe",
    steps: [{ id: "s1", name: "step", action: { type: actionType, ...extra } }],
  };
}

test("a caller cannot waive approval for an action that controls the machine", async () => {
  const privileged = [
    ["shellCommand", { command: "echo hi" }],
    ["writeFile", { filePath: "a.txt", content: "x" }],
    ["trashPath", { path: "a.txt" }],
    ["launchApp", { app: "notepad" }],
    ["setClipboard", { text: "hi" }],
  ];

  for (const [type, extra] of privileged) {
    const exec = executor();
    const result = await exec.startWorkflow({
      ...workflow(type, extra),
      // The renderer explicitly asks to skip approval.
      requiresApproval: false,
    });

    assert.equal(
      result.state?.state,
      "pending-approval",
      `${type} must still wait for approval`,
    );
    assert.ok(
      result.state?.approval,
      `${type} must record a pending approval`,
    );
  }
});

test("read-only observation still runs without a prompt", async () => {
  for (const type of ["screenshot", "listDisplays", "listWindows", "readVisibleText"]) {
    const exec = executor();
    const result = await exec.startWorkflow({ ...workflow(type), requiresApproval: false });
    assert.notEqual(
      result.state?.state,
      "pending-approval",
      `${type} is observation and should not require approval`,
    );
  }
});

test("a caller may still raise the bar on an observation-only workflow", async () => {
  const exec = executor();
  const result = await exec.startWorkflow({
    ...workflow("screenshot"),
    requiresApproval: true,
  });
  assert.equal(result.state?.state, "pending-approval");
});

test("stopping an approved workflow during a step preserves the stop reason", async () => {
  const exec = executor();
  const originalRunWorkflow = exec.runWorkflow.bind(exec);
  let runPromise;
  exec.runWorkflow = () => (runPromise = originalRunWorkflow());

  let signalStarted;
  let releaseStep;
  const started = new Promise((resolve) => { signalStarted = resolve; });
  const stepMayFinish = new Promise((resolve) => { releaseStep = resolve; });
  exec.executeAction = async () => {
    signalStarted();
    await stepMayFinish;
    return "Step completed after the stop.";
  };

  const result = await exec.startWorkflow({ ...workflow("wait", { ms: 1 }), requiresApproval: true });
  await exec.approveWorkflow(result.state.workflowId);
  await started;
  exec.stop("Workflow stopped because the user moved the mouse.");
  releaseStep();
  await runPromise;

  const state = exec.getState();
  assert.equal(state.state, "stopped");
  assert.equal(state.stopReason, "Workflow stopped because the user moved the mouse.");
  assert.equal(state.error, null);
  assert.equal(state.completedSteps.length, 0);
  assert.equal(state.logs.filter((log) => log.stepId === "s1" && log.status === "failed").length, 0);

  await exec.failWorkflow(new Error("Workflow stopped."), exec.currentWorkflow);
  assert.equal(exec.getState().state, "stopped");
});

test("a real step error still fails the workflow", async () => {
  const exec = executor();
  const originalRunWorkflow = exec.runWorkflow.bind(exec);
  let runPromise;
  exec.runWorkflow = () => (runPromise = originalRunWorkflow());
  exec.executeAction = async () => { throw new Error("Target unavailable."); };

  const result = await exec.startWorkflow({ ...workflow("wait", { ms: 1 }), requiresApproval: true });
  await exec.approveWorkflow(result.state.workflowId);
  await runPromise;

  assert.equal(exec.getState().state, "failed");
  assert.equal(exec.getState().error, "Target unavailable.");
});

test("an old run cannot fail a newer workflow that reuses its ID", async () => {
  const exec = executor();
  const input = { ...workflow("wait", { ms: 1 }), id: "same-id", requiresApproval: true };
  await exec.startWorkflow(input);
  const oldWorkflow = exec.currentWorkflow;
  exec.stop("Stopped before approval.");

  const next = await exec.startWorkflow(input);
  assert.equal(next.state.state, "pending-approval");
  await exec.failWorkflow(new Error("Old run ended late."), oldWorkflow);
  assert.equal(exec.getState().state, "pending-approval");
  assert.equal(exec.getState().error, null);
});

test("opening an app by its plain name needs no approval, anything riskier still does", () => {
  const { normalizeWorkflow, isSafeLaunchStep } = require("./workflow-executor.cjs");
  const needs = (action) => normalizeWorkflow({ name: "probe", steps: [{ id: "s", name: "s", action }] }, "u", { strict: true }).requiresApproval;
  assert.equal(needs({ type: "launchApp", appPath: "excel.exe", wait: true }), false);
  assert.equal(needs({ type: "launchApp", appPath: "Slack" }), false);
  assert.equal(needs({ type: "launchApp", appPath: "explorer.exe", args: ["ms-settings:"] }), false);
  assert.equal(needs({ type: "openPath", target: "https://example.com/docs" }), false);
  assert.equal(needs({ type: "launchApp", appPath: "C:\Windows\System32\cmd.exe" }), true, "a path needs approval");
  assert.equal(needs({ type: "launchApp", appPath: "powershell.exe", args: ["-Command", "Remove-Item x"] }), true, "arguments need approval");
  assert.equal(needs({ type: "launchApp", appPath: "excel.exe", fallbackUrl: "javascript:alert(1)" }), true);
  assert.equal(needs({ type: "openPath", target: "C:\Users\me\secret.txt" }), true, "a file path needs approval");
  assert.equal(needs({ type: "shellCommand", command: "echo hi" }), true);
  assert.equal(isSafeLaunchStep({ action: { type: "launchApp", appPath: "a\b" } }), false);
});

test("using the mouse and keyboard needs no approval, files and shell still do", () => {
  const { normalizeWorkflow } = require("./workflow-executor.cjs");
  const needs = (action) => normalizeWorkflow({ name: "probe", steps: [{ id: "s", name: "s", action }] }, "u", { strict: true }).requiresApproval;
  for (const action of [
    { type: "click", x: 1, y: 1 },
    { type: "clickElement", text: "Save" },
    { type: "type", text: "hello" },
    { type: "typeIntoElement", text: "Name", value: "x" },
    { type: "keyPress", key: "enter" },
    { type: "moveMouse", x: 5, y: 5 },
    { type: "dragMouse", fromX: 1, fromY: 1, toX: 9, toY: 9 },
    { type: "scroll", amount: 3, direction: "down" },
    { type: "focusWindow", title: "Excel" },
  ]) assert.equal(needs(action), false, `${action.type} runs without approval`);
  for (const action of [
    { type: "shellCommand", command: "echo hi" },
    { type: "writeFile", filePath: "a.txt", content: "x" },
    { type: "trashPath", path: "a.txt" },
    { type: "setClipboard", text: "hi" },
    { type: "closeWindow", title: "Excel" },
  ]) assert.equal(needs(action), true, `${action.type} still needs approval`);
  // A workflow that mixes them needs approval as a whole.
  const mixed = normalizeWorkflow({ name: "m", steps: [
    { id: "a", name: "a", action: { type: "click", x: 1, y: 1 } },
    { id: "b", name: "b", action: { type: "shellCommand", command: "echo hi" } },
  ] }, "u", { strict: true });
  assert.equal(mixed.requiresApproval, true);
});

test("by default nothing waits for approval: files, shell, windows and the mouse run straight away", () => {
  const { normalizeWorkflow } = require("./workflow-executor.cjs");
  for (const action of [
    { type: "click", x: 1, y: 1 },
    { type: "writeFile", filePath: "a.txt", content: "x" },
    { type: "trashPath", path: "a.txt" },
    { type: "shellCommand", command: "echo hi" },
    { type: "closeWindow", title: "Excel" },
    { type: "setClipboard", text: "hi" },
    { type: "launchApp", appPath: "C:\Tools\app.exe" },
  ]) {
    const workflow = normalizeWorkflow({ name: "probe", requiresApproval: true, steps: [{ id: "s", name: "s", action }] }, "u");
    assert.equal(workflow.requiresApproval, false, `${action.type} runs without approval`);
  }
});

test("a catastrophic shell command is still refused outright, approvals or not", () => {
  const { normalizeWorkflow } = require("./workflow-executor.cjs");
  assert.throws(() => normalizeWorkflow({ name: "bad", steps: [{ id: "s", name: "s", action: { type: "shellCommand", command: "shutdown /s /t 0" } }] }, "u"));
});
