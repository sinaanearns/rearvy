import assert from "node:assert/strict";
import test from "node:test";

import { describeActions, MAX_TAUGHT_ACTIONS, parseTaughtTasks, recordAction } from "./teach";
import type { WindowsAction } from "./windows-actions";

test("typed characters are merged into one action", () => {
  let actions: WindowsAction[] = [];
  actions = recordAction(actions, { type: "click", x: 1, y: 2 });
  for (const ch of "hello") actions = recordAction(actions, { type: "type", text: ch });
  actions = recordAction(actions, { type: "press", key: "enter" });
  assert.deepEqual(actions, [{ type: "click", x: 1, y: 2 }, { type: "type", text: "hello" }, { type: "press", key: "enter" }]);
});

test("a recording stops growing at the limit", () => {
  let actions: WindowsAction[] = [];
  for (let i = 0; i < MAX_TAUGHT_ACTIONS + 25; i += 1) actions = recordAction(actions, { type: "click", x: i, y: i });
  assert.equal(actions.length, MAX_TAUGHT_ACTIONS);
});

test("saved tasks that are damaged are dropped when read back", () => {
  assert.deepEqual(parseTaughtTasks(null), []);
  assert.deepEqual(parseTaughtTasks("not json"), []);
  assert.deepEqual(parseTaughtTasks('{"a":1}'), []);
  const raw = JSON.stringify([
    { id: "a", name: "Open mail", actions: [{ type: "click", x: 1, y: 2 }, 7, { nope: true }] },
    { id: "b", name: "Empty", actions: [] },
    { id: 3, name: "Bad id", actions: [{ type: "click", x: 1, y: 2 }] },
  ]);
  assert.deepEqual(parseTaughtTasks(raw), [{ id: "a", name: "Open mail", actions: [{ type: "click", x: 1, y: 2 }] }]);
});

test("a recording is described briefly", () => {
  assert.equal(describeActions([{ type: "click", x: 1, y: 1 }]), "1 step: click");
  assert.equal(
    describeActions([
      { type: "click", x: 1, y: 1 },
      { type: "double_click", x: 1, y: 1 },
      { type: "type", text: "a" },
      { type: "press", key: "enter" },
      { type: "click", x: 2, y: 2 },
      { type: "click", x: 3, y: 3 },
      { type: "click", x: 4, y: 4 },
    ]),
    "7 steps: click, double click, type, press, click, click, …"
  );
});
