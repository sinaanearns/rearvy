import assert from "node:assert/strict";
import test from "node:test";
import { scriptedBoard, sceneEdit } from "./scene-edit";
import { motionRevision } from "./brief";
const prompt =
  'Silent SaaS promo. Scene 1 cyan flow titled "Invoice intake" with steps Scan, Match, Review. Scene 2 violet panels titled "Chase less" with rows Find overdue invoices and Draft reminders. Scene 3 emerald laptop showing "Rearvy", "Inbox clear", "DONE".';
const original = scriptedBoard(prompt, 9)!;
test("numbered silent scenes remain renderable during a planning outage", () => {
  assert.deepEqual(
    original.shots.map((s) => [s.visual, s.seconds, s.rows]),
    [
      ["flow", 3, ["Scan", "Match", "Review"]],
      ["panels", 3, ["Find overdue invoices", "Draft reminders"]],
      ["laptop", 3, ["Inbox clear", "DONE"]],
    ],
  );
  assert.equal(scriptedBoard("silent SaaS promo", 9), undefined);
  assert.equal(
    scriptedBoard(prompt.replace("Scene 2", "Scene 4"), 9),
    undefined,
  );
  assert.equal(
    scriptedBoard(prompt.replace("Silent", "Narrated"), 9),
    undefined,
  );
});
test("desktop chat edits just the named scene", () => {
  const edit =
    'Replace only scene 2 with a gold graph titled "Invoices paid" with value "8 of 10". Keep scenes 1 and 3 unchanged.';
  assert.ok(motionRevision(edit));
  const result = scriptedBoard(prompt + "\nRevision: " + edit, 9, original)!;
  assert.equal(result.shots[0], original.shots[0]);
  assert.equal(result.shots[2], original.shots[2]);
  assert.deepEqual(result.shots[1], {
    title: "Invoices paid",
    visual: "graph",
    rows: ["8 of 10"],
    seconds: 3,
    accent: "#ffcc55",
    background: "#071121",
  });
  assert.equal(
    sceneEdit("Change the second scene to gold", original)?.index,
    1,
  );
  assert.equal(sceneEdit("Replace scenes 1 and 2", original), undefined);
  assert.equal(sceneEdit("Replace scene 1 and scene 3", original), undefined);
  assert.equal(sceneEdit("Change scene 4", original), undefined);
});
