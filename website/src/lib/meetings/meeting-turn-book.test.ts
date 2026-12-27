import assert from "node:assert/strict";
import test from "node:test";

import { MeetingTurnBook, floatToPcm16 } from "./meeting-turn-book";

const turn = (order: number, text: string, label?: string, start = 0) => ({
  type: "Turn",
  turn_order: order,
  transcript: text,
  end_of_turn: true,
  ...(label ? { speaker_label: label } : {}),
  words: [{ text: "x", start, end: start + 100 }],
});

test("a partial is replaced by the final turn with the same order", () => {
  const book = new MeetingTurnBook();
  assert.equal(book.apply(turn(0, "Hello wor", "A", 400)), true);
  assert.equal(book.apply(turn(0, "Hello world.", "A", 400)), true);
  assert.deepEqual(book.turns().map((entry) => [entry.order, entry.text, entry.speaker, entry.startMs]), [
    [0, "Hello world.", "Speaker A", 400],
  ]);
});

test("speaker revisions relabel earlier turns", () => {
  const book = new MeetingTurnBook();
  book.apply(turn(0, "One", "A"));
  book.apply(turn(1, "Two", "A"));
  assert.equal(book.apply({ type: "SpeakerRevision", revisions: [{ turn_order: 1, speaker_label: "B" }] }), true);
  assert.deepEqual(book.turns().map((entry) => entry.speaker), ["Speaker A", "Speaker B"]);
  assert.equal(book.apply({ type: "SpeakerRevision", revisions: [{ turn_order: 1, speaker_label: "B" }] }), false);
});

test("a new session continues the order and the clock instead of overwriting", () => {
  const book = new MeetingTurnBook();
  book.apply(turn(0, "First session", "A", 100));
  book.apply(turn(1, "Still first", "A", 4000));
  book.beginSession(60_000);
  book.apply(turn(0, "Second session", "A", 500));
  const turns = book.turns();
  assert.equal(turns.length, 3);
  assert.deepEqual(turns.map((entry) => entry.order), [0, 1, 2]);
  assert.equal(turns[2].startMs, 60_500);
});

test("empty, malformed and unrelated messages change nothing", () => {
  const book = new MeetingTurnBook();
  assert.equal(book.apply(null), false);
  assert.equal(book.apply({ type: "Turn", turn_order: 0, transcript: "  " }), false);
  assert.equal(book.apply({ type: "Turn", turn_order: -1, transcript: "x" }), false);
  assert.equal(book.apply({ type: "Begin" }), false);
  assert.equal(book.size, 0);
});

test("samples convert to clamped 16-bit PCM", () => {
  const pcm = floatToPcm16(new Float32Array([0, 1, -1, 2, -2, 0.5]));
  assert.deepEqual([...pcm], [0, 32767, -32768, 32767, -32768, 16384]);
});
