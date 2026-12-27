"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { LocalJobRunner, firstHttpUrl, loadInstallId, setupLocalJobIPC, toLines } = require("./local-job-runner.cjs");

const echo = (text) => (process.platform === "win32" ? `Write-Output '${text}'` : `echo '${text}'`);

test("a mission command runs once and reports its output", async () => {
  const outcome = await new LocalJobRunner().run({
    id: "job-1",
    job_type: "terminal",
    payload: { tool_name: "runTerminalCommand", parameters: { command: echo("hello from the pc") } },
  });
  assert.equal(outcome.status, "completed", outcome.error);
  assert.deepEqual(outcome.result.stdout, ["hello from the pc"]);
  assert.equal(outcome.result.exitCode, 0);
});

test("a failing command is reported failed with its exit code", async () => {
  const outcome = await new LocalJobRunner().run({
    id: "job-2",
    job_type: "terminal",
    payload: { tool_name: "runTerminalCommand", parameters: { command: "exit 3" } },
  });
  assert.equal(outcome.status, "failed");
  assert.equal(outcome.result.exitCode, 3);
});

test("destructive, masked, and unknown work is refused without running", async () => {
  const runner = new LocalJobRunner();
  const refused = [
    { job_type: "terminal", payload: { tool_name: "runTerminalCommand", parameters: { command: "rm -rf /" } } },
    { job_type: "terminal", payload: { tool_name: "runTerminalCommand", parameters: { command: "curl -H 'x: [redacted]'" } } },
    { job_type: "desktop_workflow", payload: { tool_name: "writeFile", parameters: { filePath: "a.txt", content: "x" } } },
    { job_type: "desktop_workflow", payload: { tool_name: "executeWorkflow", parameters: { templateId: "t", config: {} } } },
    { job_type: "mystery", payload: {} },
  ];
  for (const job of refused) {
    const outcome = await runner.run({ id: "job-x", ...job });
    assert.equal(outcome.status, "failed", JSON.stringify(job));
    assert.ok(outcome.error);
  }
});

test("a missing working folder fails instead of running somewhere else", async () => {
  const outcome = await new LocalJobRunner().run({
    id: "job-3",
    job_type: "terminal",
    payload: { tool_name: "runTerminalCommand", parameters: { command: echo("x"), cwd: path.join(os.tmpdir(), "no-such-rearvy-dir") } },
  });
  assert.equal(outcome.status, "failed");
  assert.match(outcome.error, /does not exist/);
});

test("a Work process takes input and reports canceled when stopped", async () => {
  const runner = new LocalJobRunner();
  // Reads one line, echoes it, then waits until it is stopped.
  const command =
    process.platform === "win32"
      ? "$line = [Console]::In.ReadLine(); Write-Output \"got $line\"; Start-Sleep -Seconds 60"
      : "read line; echo \"got $line\"; sleep 60";
  const started = runner.run({ id: "start-1", job_type: "terminal", payload: { action: "start", command } });
  assert.equal(runner.processes.size, 1);

  const input = await runner.run({ id: "in-1", job_type: "terminal", payload: { action: "input", localJobId: "start-1", text: "ping" } });
  assert.equal(input.status, "completed", input.error);

  const entry = runner.processes.get("start-1");
  const deadline = Date.now() + 15_000;
  while (!entry.stdout.includes("got ping") && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));

  const stop = await runner.run({ id: "stop-1", job_type: "terminal", payload: { action: "stop", localJobId: "start-1" } });
  assert.equal(stop.status, "completed");

  const outcome = await started;
  assert.equal(outcome.status, "canceled");
  assert.ok(outcome.result.stdout.includes("got ping"), JSON.stringify(outcome.result));
  assert.equal(runner.processes.size, 0);
});

test("input to a process that is not running fails, stopping one is a no-op", async () => {
  const runner = new LocalJobRunner();
  assert.equal((await runner.run({ id: "a", job_type: "terminal", payload: { action: "input", localJobId: "gone", text: "x" } })).status, "failed");
  assert.equal((await runner.run({ id: "b", job_type: "terminal", payload: { action: "stop", localJobId: "gone" } })).status, "completed");
});

test("file reads go through the executor's approved-folder guard", async () => {
  const calls = [];
  const executor = {
    readFile: async (action) => {
      calls.push(action);
      return "one\ntwo\nthree";
    },
    listDirectory: async () => {
      throw new Error("Path is outside the approved workspace.");
    },
  };
  const runner = new LocalJobRunner({ getExecutor: () => executor });

  const read = await runner.run({ id: "r", job_type: "desktop_workflow", payload: { tool_name: "readFile", parameters: { filePath: "C:/w/a.txt", lines: { start: 2, end: 3 } } } });
  assert.equal(read.status, "completed", read.error);
  assert.equal(read.result.content, "two\nthree");
  assert.deepEqual(calls, [{ filePath: "C:/w/a.txt" }]);

  const list = await runner.run({ id: "l", job_type: "desktop_workflow", payload: { tool_name: "listDirectory", parameters: { path: "C:/elsewhere" } } });
  assert.equal(list.status, "failed");
  assert.match(list.error, /outside the approved workspace/);
});

test("a full workflow runs on the executor and reports its final state", async () => {
  let state = null;
  const executor = {
    startWorkflow: async (workflow) => {
      state = { workflowId: workflow.id, state: "completed", error: null, completedSteps: ["s1"] };
      return { success: true };
    },
    getHistory: (id) => (state && state.workflowId === id ? [state] : []),
    getState: () => state,
  };
  const outcome = await new LocalJobRunner({ getExecutor: () => executor }).run({
    id: "wf",
    job_type: "desktop_workflow",
    payload: { tool_name: "executeWorkflow", parameters: { workflow: { name: "W", steps: [{ action: { type: "screenshot" } }] } } },
  });
  assert.equal(outcome.status, "completed", outcome.error);
  assert.equal(outcome.result.workflowId, "job_wf");
});

test("a browser task opens its page and says the rest was not automated", async () => {
  const opened = [];
  const runner = new LocalJobRunner({ openExternal: async (url) => opened.push(url) });
  const outcome = await runner.run({ id: "b", job_type: "browser_session", payload: { task: "Check prices on https://example.com/pricing today" } });
  assert.equal(outcome.status, "completed");
  assert.deepEqual(opened, ["https://example.com/pricing"]);
  assert.match(outcome.result.summary, /not automated/);
  assert.equal((await runner.run({ id: "c", job_type: "browser_session", payload: { task: "no address" } })).status, "failed");
});

test("the install id is stable across launches", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-jobs-"));
  const first = loadInstallId(dir);
  assert.equal(loadInstallId(dir), first);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("helpers bound output and only accept web addresses", () => {
  assert.deepEqual(toLines("a\r\nb\n"), ["a", "b"]);
  assert.equal(toLines(Array.from({ length: 500 }, (_, i) => i).join("\n")).length, 200);
  assert.equal(firstHttpUrl("open file:///etc/passwd"), null);
  assert.equal(firstHttpUrl("go to http://a.test/x."), "http://a.test/x.");
});

test("IPC refuses untrusted renderers", async () => {
  const handlers = new Map();
  setupLocalJobIPC({ handle: (channel, fn) => handlers.set(channel, fn) }, {
    isTrustedSender: () => false,
    getUserDataDir: () => os.tmpdir(),
    runner: new LocalJobRunner(),
  });
  await assert.rejects(handlers.get("desktop:local-jobs:run")({}, { id: "x", job_type: "healthcheck" }), /untrusted/);
  await assert.rejects(handlers.get("desktop:local-jobs:identity")({}), /untrusted/);
});
