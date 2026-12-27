import assert from "node:assert/strict";
import test from "node:test";
import { describeHelpModeResult, helpRequestText, parseHelpModeCommand } from "./help-mode";
import { isScreenQuestion } from "./notch-intents";

test("turning help mode on, with and without an app", () => {
  assert.deepEqual(parseHelpModeCommand("Help me when I'm stuck in Blender"), { type: "on", app: "Blender" });
  assert.deepEqual(parseHelpModeCommand("help me if I get stuck using FL Studio, please"), { type: "on", app: "FL Studio" });
  assert.deepEqual(parseHelpModeCommand("help me when I'm stuck"), { type: "on", app: null });
  assert.deepEqual(parseHelpModeCommand("Help me when I'm stuck in this app"), { type: "on", app: null });
  assert.deepEqual(parseHelpModeCommand("turn on help mode for Figma"), { type: "on", app: "Figma" });
  assert.deepEqual(parseHelpModeCommand("watch Blender and help me if I'm stuck"), { type: "on", app: "Blender" });
});

test("turning it off", () => {
  for (const spoken of ["stop helping me when I'm stuck", "turn off help mode", "don't ask if I need a hand anymore", "no more offering help"]) {
    assert.deepEqual(parseHelpModeCommand(spoken), { type: "off" }, spoken);
  }
});

test("ordinary requests are not help-mode commands", () => {
  for (const spoken of ["help me write an email", "I'm stuck on this error, what does it mean", "what is this", "stop the music", ""]) {
    assert.equal(parseHelpModeCommand(spoken), null, spoken);
  }
});

test("confirmations are plain, state what is and is not collected, and explain failures", () => {
  const on = describeHelpModeResult({ type: "on", app: "Blender" }, { ok: true, enabled: true, app: "Blender" });
  assert.ok(on.includes("Blender"));
  assert.ok(on.includes("never what you type"));
  assert.ok(on.includes("press Help"));
  assert.ok(describeHelpModeResult({ type: "on", app: null }, { ok: false, reason: "screen_permission_required" }).includes("Allow screen context"));
  assert.ok(describeHelpModeResult({ type: "on", app: null }, { ok: false, reason: "no_app" }).includes("Which app"));
  assert.ok(describeHelpModeResult({ type: "on", app: null }, undefined).includes("desktop app"));
  assert.ok(describeHelpModeResult({ type: "off" }, { ok: true, enabled: false }).includes("stopped"));
});

test("pressing Help sends a request that takes the guided screen-answer path", () => {
  const request = helpRequestText("Blender");
  assert.ok(request.includes("Blender"));
  assert.equal(isScreenQuestion(request), true, request);
  assert.equal(helpRequestText("  ").includes("this app"), true);
});
