import assert from "node:assert/strict";
import test from "node:test";

import {
  MeetingValidationError,
  normalizeMeetingStatus,
  normalizeMeetingTitle,
  normalizeTurns,
  parseMeetingSummary,
  turnsToTranscript,
} from "./meeting-model";

test("turns are ordered, de-duplicated by position, and cleaned", () => {
  const turns = normalizeTurns([
    { order: 2, speaker: "B", text: "Second", startMs: 5000 },
    { order: 1, speaker: "A", text: "First (draft)", startMs: 1000 },
    { order: 1, speaker: "A", text: "First", startMs: 1000 },
    { order: 3, speaker: "", text: "   ", startMs: 9000 },
    { order: 4, speaker: "A\u0000", text: "Hi\u0007", startMs: -5 },
  ]);
  assert.deepEqual(turns.map((turn) => [turn.order, turn.text]), [[1, "First"], [2, "Second"], [4, "Hi"]]);
  assert.equal(turns[2].startMs, 0);
  assert.equal(turns[2].speaker, "A");
});

test("malformed or oversized turn lists are rejected", () => {
  assert.throws(() => normalizeTurns("nope"), MeetingValidationError);
  assert.throws(() => normalizeTurns([{ order: "1", text: "x" }]), MeetingValidationError);
  assert.throws(() => normalizeTurns([null]), MeetingValidationError);
  assert.throws(() => normalizeTurns(Array.from({ length: 6_001 }, (_, i) => ({ order: i, text: "x" }))), /too long/);
});

test("the transcript has one stamped line per turn", () => {
  const text = turnsToTranscript([
    { order: 1, speaker: "A", text: "Hello", startMs: 0 },
    { order: 2, speaker: "B", text: "Hi there", startMs: 3_725_000 },
  ]);
  assert.equal(text, "[0:00] A: Hello\n[1:02:05] B: Hi there");
});

test("titles and statuses are validated", () => {
  assert.equal(normalizeMeetingTitle("  Weekly   sync \n"), "Weekly sync");
  assert.equal(normalizeMeetingTitle("", "Meeting"), "Meeting");
  assert.equal(normalizeMeetingStatus("complete"), "complete");
  assert.equal(normalizeMeetingStatus("deleted"), null);
});

test("a summary is read from model text, and unusable output is refused", () => {
  const summary = parseMeetingSummary(
    'Here you go:\n{"overview":"We agreed to ship Friday.","keyPoints":["Ship Friday"],"decisions":[],"actionItems":[{"task":"Send the build","owner":"Sam"},"Update docs",{"owner":"x"}]}',
    "2026-10-02T00:00:00.000Z"
  );
  assert.equal(summary?.overview, "We agreed to ship Friday.");
  assert.deepEqual(summary?.actionItems, [
    { task: "Send the build", owner: "Sam" },
    { task: "Update docs", owner: null },
  ]);
  assert.equal(parseMeetingSummary("no json"), null);
  assert.equal(parseMeetingSummary('{"overview":""}'), null);
  assert.equal(parseMeetingSummary("{broken"), null);

  const wrappedInMarkdown = parseMeetingSummary(
    '```json\n{"overview":"Meeting wrapped in markdown.","keyPoints":["Point 1"],"decisions":[],"actionItems":[]}\n```',
    "2026-10-02T00:00:00.000Z"
  );
  assert.equal(wrappedInMarkdown?.overview, "Meeting wrapped in markdown.");

  const withTrailingCommas = parseMeetingSummary(
    '{"overview":"Handled trailing commas.","keyPoints":["Point A",],"decisions":[],"actionItems":[],}',
    "2026-10-02T00:00:00.000Z"
  );
  assert.equal(withTrailingCommas?.overview, "Handled trailing commas.");
});

