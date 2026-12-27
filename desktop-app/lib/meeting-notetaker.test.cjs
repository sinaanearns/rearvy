"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { DEFAULT_SETTINGS, normalizeSettings, sanitizeCards } = require("./meeting-notetaker.cjs");

test("the copilot is off unless the owner turns it on", () => {
  assert.equal(DEFAULT_SETTINGS.copilot, false);
  assert.equal(normalizeSettings({}).copilot, false);
  assert.equal(normalizeSettings({ copilot: "yes" }).copilot, false);
  assert.equal(normalizeSettings({ copilot: true }).copilot, true);
});

test("copilot cards are reduced to known kinds and bounded text", () => {
  const cards = sanitizeCards([
    { id: "a", kind: "pricing", title: "Offer\n12% off", body: "x".repeat(900), extra: "dropped" },
    { kind: "gossip", title: "bad", body: "bad" },
    { kind: "answer", title: "", body: "no title" },
    null,
  ]);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].title, "Offer 12% off");
  assert.equal(cards[0].body.length, 360);
  assert.equal("extra" in cards[0], false);
  assert.deepEqual(sanitizeCards("nope"), []);
});

test("silence is a state: it is announced once per change and can be switched on while a recording already runs", () => {
  const { createSilentGate } = require("./meeting-notetaker.cjs");
  const sent = [];
  const gate = createSilentGate((payload) => sent.push(payload));
  assert.equal(gate.set(true), true);
  assert.equal(gate.set(true), false, "already silent: nothing is sent again");
  assert.equal(gate.active, true);
  assert.equal(gate.set(false), true);
  assert.equal(gate.set(false), false);
  assert.deepEqual(sent, [{ active: true }, { active: false }]);
});
