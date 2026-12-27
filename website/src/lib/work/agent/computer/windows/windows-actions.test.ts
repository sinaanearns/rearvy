import assert from "node:assert/strict";
import test from "node:test";

import { MAX_ACTIONS_PER_STEP, parseWindowsStep, stepActions } from "./windows-actions";

test("a fenced reply with a sentence around it still parses", () => {
  const step = parseWindowsStep('Sure.\n```json\n{"status":"continue","say":"Opening Start","action":{"type":"press","key":"win"}}\n```');
  assert.equal(step.status, "continue");
  assert.deepEqual(step.action, { type: "press", key: "win" });
});

test("done needs no action, continue does", () => {
  assert.equal(parseWindowsStep('{"status":"done","say":"VS Code is open."}').action, undefined);
  assert.throws(() => parseWindowsStep('{"status":"continue","say":"Hmm"}'), /without an action/);
});

test("unsafe or malformed actions are refused", () => {
  assert.throws(() => parseWindowsStep('{"status":"continue","say":"x","action":{"type":"press","key":"ctrl+c;rm -rf"}}'), /not valid/);
  assert.throws(() => parseWindowsStep('{"status":"continue","say":"x","action":{"type":"format"}}'), /not valid/);
  assert.throws(() => parseWindowsStep("no json here"), /did not answer/);
});

test("several chained actions parse, in order, and the single action still works", () => {
  const chained = parseWindowsStep(
    '{"status":"continue","say":"Opening Edge","actions":[{"type":"press","key":"win"},{"type":"type","text":"edge"},{"type":"press","key":"enter"}]}'
  );
  assert.deepEqual(stepActions(chained), [{ type: "press", key: "win" }, { type: "type", text: "edge" }, { type: "press", key: "enter" }]);
  assert.deepEqual(stepActions(parseWindowsStep('{"status":"continue","say":"x","action":{"type":"press","key":"win"}}')), [{ type: "press", key: "win" }]);
});

test("an empty chain cannot continue, and an unknown action is refused", () => {
  assert.throws(() => parseWindowsStep('{"status":"continue","say":"x","actions":[]}'), /without an action/);
  assert.throws(() => parseWindowsStep('{"status":"continue","say":"x","actions":[{"type":"format_disk"}]}'), /not valid/);
});

test("fractional coordinates and loose action names are accepted", () => {
  const step = parseWindowsStep('{"status":"continue","say":"Clicking Edge","action":{"type":"left_click","x":412.6,"y":"183.2"}}');
  assert.deepEqual(step.action, { type: "click", x: 413, y: 183 });
});

test("a key given as a name list or with a different name is understood", () => {
  assert.deepEqual(parseWindowsStep('{"status":"continue","say":"x","action":{"type":"key","key":"Return"}}').action, { type: "press", key: "enter" });
  assert.deepEqual(parseWindowsStep('{"status":"continue","say":"x","action":{"type":"hotkey","keys":["Ctrl","L"]}}').action, { type: "press", key: "ctrl+l" });
  assert.deepEqual(parseWindowsStep('{"status":"continue","say":"x","action":{"action":"text","text":"insta"}}').action, { type: "type", text: "insta" });
});

test("a status of complete means done, an over-long sentence is trimmed, extra chained actions are dropped", () => {
  assert.equal(parseWindowsStep('{"status":"complete","say":"All set."}').status, "done");
  assert.equal(parseWindowsStep(`{"status":"done","say":"${"a".repeat(600)}"}`).say.length, 400);
  const six = Array.from({ length: 6 }, () => '{"type":"press","key":"tab"}').join(",");
  assert.equal(stepActions(parseWindowsStep(`{"status":"continue","say":"x","actions":[${six}]}`)).length, MAX_ACTIONS_PER_STEP);
});

test("a rejected reply says what was wrong", () => {
  assert.throws(() => parseWindowsStep('{"status":"continue","say":"x","action":{"type":"teleport","x":1,"y":2}}'), /not valid \(action/);
});
