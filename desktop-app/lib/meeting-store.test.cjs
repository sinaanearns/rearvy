"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const { createMeetingStore } = require("./meeting-store.cjs");

function tempStore() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "meetings-"));
  return { directory, store: createMeetingStore(directory) };
}

test("creates, updates, lists and deletes a meeting on disk", () => {
  const { directory, store } = tempStore();
  const created = store.create("u1", { title: "Standup", sourceApp: "Zoom" });
  assert.equal(created.status, "recording");
  assert.ok(fs.existsSync(path.join(directory, `${created.id}.json`)));

  store.update("u1", created.id, {
    turns: [
      { order: 2, speaker: "B", text: "later", startMs: 5 },
      { order: 1, speaker: "A", text: "hello", startMs: 1 },
    ],
    status: "complete",
  });
  const loaded = store.get("u1", created.id);
  assert.deepEqual(loaded.turns.map((turn) => turn.order), [1, 2]);
  assert.ok(loaded.endedAt);

  const [item] = store.list("u1");
  assert.equal(item.turnCount, 2);
  assert.equal("turns" in item, false);

  assert.equal(store.remove("u1", created.id), true);
  assert.equal(store.get("u1", created.id), null);
});

test("another signed-in user cannot see, change or delete a meeting", () => {
  const { store } = tempStore();
  const created = store.create("u1", { title: "Private" });
  assert.equal(store.get("u2", created.id), null);
  assert.deepEqual(store.list("u2"), []);
  assert.throws(() => store.update("u2", created.id, { title: "x" }), /not found/);
  assert.equal(store.remove("u2", created.id), false);
});

test("rejects ids that could escape the folder and invalid input", () => {
  const { store } = tempStore();
  assert.throws(() => store.get("u1", "../secret"), /Invalid meeting id/);
  assert.throws(() => store.create("", {}), /Sign in/);
  const created = store.create("u1", {});
  assert.throws(() => store.update("u1", created.id, { status: "weird" }), /Status/);
  assert.throws(() => store.update("u1", created.id, { summary: { nope: true } }), /invalid/);
});

test("stores notes and keeps them across a fresh store instance", () => {
  const { directory, store } = tempStore();
  const created = store.create("u1", { title: "Plan" });
  store.update("u1", created.id, {
    summary: { overview: "Went well", keyPoints: ["a"], decisions: [], actionItems: [{ task: "Ship", owner: null }], generatedAt: "now" },
  });
  const reopened = createMeetingStore(directory);
  assert.equal(reopened.get("u1", created.id).summary.overview, "Went well");
});
