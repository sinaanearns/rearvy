import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AssemblyAiLiveTranscriptBook } from "./assemblyai-live-transcript";

const turn = (order: number, text: string, type = "Turn") => ({
  type,
  turn_order: order,
  transcript: text,
});

describe("AssemblyAiLiveTranscriptBook", () => {
  it("replaces the latest frame of a turn and joins completed turns", () => {
    const book = new AssemblyAiLiveTranscriptBook();

    assert.equal(book.apply(turn(0, "Hello")), true);
    assert.equal(book.text(), "Hello");

    // The next frame for the same order supersedes, never appends.
    assert.equal(book.apply(turn(0, "Hello there")), true);
    assert.equal(book.text(), "Hello there");

    assert.equal(book.apply(turn(1, "How are you")), true);
    assert.equal(book.text(), "Hello there How are you");
  });

  it("ignores non-Turn messages and malformed frames", () => {
    const book = new AssemblyAiLiveTranscriptBook();

    assert.equal(book.apply({ type: "Begin" }), false);
    assert.equal(book.apply({ type: "SpeechStarted" }), false);
    assert.equal(book.apply({ type: "Termination" }), false);
    assert.equal(book.apply(null), false);
    assert.equal(book.apply("nope"), false);
    assert.equal(book.apply({ type: "Turn", turn_order: -1, transcript: "x" }), false);
    assert.equal(book.apply({ type: "Turn", turn_order: 1.5, transcript: "x" }), false);
    assert.equal(book.apply({ type: "Turn", turn_order: 2, transcript: "   " }), false);
    assert.equal(book.apply({ type: "Turn", turn_order: 2 }), false);
    assert.equal(book.text(), "");
  });

  it("keeps text out of order and backfills missing orders", () => {
    const book = new AssemblyAiLiveTranscriptBook();

    assert.equal(book.apply(turn(2, "third")), true);
    assert.equal(book.text(), "third");
    assert.deepEqual(book.turns(), [{ order: 2, text: "third" }]);

    assert.equal(book.apply(turn(0, "first")), true);
    assert.equal(book.text(), "first third");

    // A gap stays a gap until the service sends the missing turn.
    assert.equal(book.apply(turn(5, "sixth")), true);
    assert.deepEqual(book.turns(), [
      { order: 0, text: "first" },
      { order: 2, text: "third" },
      { order: 5, text: "sixth" },
    ]);
  });

  it("trims transcript whitespace", () => {
    const book = new AssemblyAiLiveTranscriptBook();
    assert.equal(book.apply(turn(0, "  spaced  word  ")), true);
    assert.equal(book.text(), "spaced  word");
  });

  it("clears between sessions", () => {
    const book = new AssemblyAiLiveTranscriptBook();
    book.apply(turn(0, "old session"));
    book.clear();
    assert.equal(book.text(), "");
    assert.equal(book.apply(turn(0, "new")), true);
    assert.equal(book.text(), "new");
  });
});
