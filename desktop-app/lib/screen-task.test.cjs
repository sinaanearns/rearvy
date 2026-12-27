"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { ScreenTask, parseTask } = require("./screen-task.cjs");

test("screen tasks require a bounded, explicit navigation plan", () => {
  for (const bad of ["click Home in Clock", "screen task click Pay in Mail", "screen task watch Mail then click Home in Clock",
    "screen task click Home in A;B", "screen task " + Array(7).fill("click home in a").join(" then ")]) {
    assert.equal(parseTask(bad), null);
  }
  assert.deepEqual(parseTask("Screen task, wait for Ready in Notes then tap Home in Clock."), [
    { op: "wait", label: "ready", app: "notes" }, { op: "click", label: "home", app: "clock" },
  ]);
});

test("Windows UI Automation watches, cancels and navigates two independent applications", {
  skip: process.platform !== "win32" || process.env.REARVY_SCREEN_E2E !== "1", timeout: 150000,
}, async (t) => {
  const task = new ScreenTask();
  t.after(() => task.stop());
  const until = async (condition) => {
    for (let i = 0; i < 240; i++) {
      if (condition()) return;
      await delay(150);
    }
    assert.fail(task.status);
  };
  const launch = async title => {
    const proc = spawn("powershell.exe", ["-NoProfile", "-File", path.join(__dirname, "../test/fixtures/screen-window.ps1"), title],
      { windowsHide: true });
    t.after(() => proc.kill());
    let output = "";
    proc.stdout.on("data", chunk => { output += chunk; });
    await until(() => output.includes("ready"));
    return () => output.includes("clicked");
  };
  const a = "RearvyAlpha" + process.pid;
  const b = "RearvyBeta" + process.pid;
  const first = await launch(a);
  const second = await launch(b);
  task.handle("screen task watch " + a, "me");
  await until(() => /[1-9]\d* changes/.test(task.status));
  assert.match(task.status, /Detected “(ready|loading)”/);
  assert.equal(task.handle("screen task status", "other"), "No screen task.");
  task.handle("stop screen task", "me");
  assert.equal(task.child, null);
  task.handle("screen task click Home in " + a + " then wait for Next in " + a +
    " then click Home in " + b + " then wait for Next in " + b, "me");
  await until(() => !task.child);
  assert.match(task.status, /completed 4/);
  assert.ok(first() && second());
});
