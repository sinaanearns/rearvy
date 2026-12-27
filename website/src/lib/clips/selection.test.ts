import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildTranscriptText,
  clampDuration,
  flattenWords,
  normalizeHashtag,
  overlapsAccepted,
  snapToWordBoundaries,
} from "./selection";
import type { ClipTranscriptSegment, ClipWordToken } from "./types";

function word(text: string, start: number, end: number): ClipWordToken {
  return { word: text, start, end };
}

const WORDS: ClipWordToken[] = [
  word("The", 1.0, 1.2),
  word("biggest", 1.2, 1.7),
  word("bottleneck", 1.7, 2.4),
  word("is", 2.4, 2.6),
  word("context.", 2.6, 3.2),
  word("Everyone", 4.0, 4.6),
  word("gets", 4.6, 4.9),
  word("this", 4.9, 5.2),
  word("wrong.", 5.2, 5.8),
];

describe("snapToWordBoundaries", () => {
  it("expands a cut that lands mid-word out to whole words", () => {
    const snapped = snapToWordBoundaries(WORDS, 1.4, 3.0);

    // 1.4 falls inside "biggest" (1.2-1.7), so the clip must open at that word.
    assert.equal(snapped.start, 1.08);
    assert.equal(snapped.end, 3.48);
    assert.equal(snapped.text, "biggest bottleneck is context.");
  });

  it("keeps the lead-in from going negative at the start of a video", () => {
    const snapped = snapToWordBoundaries(WORDS, 0, 1.5);
    assert.equal(snapped.start, 0.88);
    assert.ok(snapped.start >= 0);
  });

  it("never produces a start before zero for a word at time zero", () => {
    const snapped = snapToWordBoundaries([word("Hi", 0, 0.3)], 0, 0.3);
    assert.equal(snapped.start, 0);
  });

  it("falls back to the requested range when there are no words", () => {
    const snapped = snapToWordBoundaries([], 5, 20);
    assert.deepEqual(snapped, { start: 5, end: 20, text: "" });
  });

  it("does not run past the last word when the range overshoots", () => {
    const snapped = snapToWordBoundaries(WORDS, 4.0, 900);
    assert.equal(snapped.end, 6.08);
  });
});

describe("clampDuration", () => {
  const options = { minDurationSeconds: 15, maxDurationSeconds: 60 };

  it("trims a range that exceeds the maximum", () => {
    const bounded = clampDuration(10, 200, options, 600);
    assert.deepEqual(bounded, { start: 10, end: 70 });
  });

  it("extends a short range forward when there is runtime left", () => {
    const bounded = clampDuration(10, 18, options, 600);
    assert.deepEqual(bounded, { start: 10, end: 25 });
  });

  it("extends backward when the clip is short and sits at the very end", () => {
    const bounded = clampDuration(292, 300, options, 300);
    assert.deepEqual(bounded, { start: 285, end: 300 });
  });

  it("clamps the end to the source duration", () => {
    const bounded = clampDuration(280, 400, options, 300);
    assert.ok(bounded);
    assert.equal(bounded.end, 300);
  });

  it("rejects a range with no runtime", () => {
    assert.equal(clampDuration(10, 10, options, 600), null);
  });

  it("rejects a clip that stays under three seconds even after extending", () => {
    assert.equal(clampDuration(1.5, 2.0, options, 2.0), null);
  });

  it("treats an unknown source duration as unbounded", () => {
    const bounded = clampDuration(10, 12, options, 0);
    assert.deepEqual(bounded, { start: 10, end: 25 });
  });
});

describe("overlapsAccepted", () => {
  const accepted = [{ startTime: 10, endTime: 40 }];

  it("rejects a candidate that mostly repeats an accepted clip", () => {
    assert.equal(overlapsAccepted({ start: 15, end: 45 }, accepted), true);
  });

  it("allows a candidate that only brushes the edge", () => {
    // 5s of overlap on a 30s candidate is under the one-third threshold.
    assert.equal(overlapsAccepted({ start: 35, end: 65 }, accepted), false);
  });

  it("allows a candidate that does not touch anything", () => {
    assert.equal(overlapsAccepted({ start: 50, end: 80 }, accepted), false);
  });

  it("allows anything when nothing has been accepted yet", () => {
    assert.equal(overlapsAccepted({ start: 10, end: 40 }, []), false);
  });
});

describe("buildTranscriptText", () => {
  const segments: ClipTranscriptSegment[] = [
    { id: 1, start: 0, end: 4, text: "First line here", words: [], speaker: "A" },
    { id: 2, start: 4, end: 8, text: "Second line here", words: [] },
  ];

  it("prefixes timestamps and includes the speaker when known", () => {
    const text = buildTranscriptText(segments);
    assert.equal(text, "[0.0-4.0] A: First line here\n[4.0-8.0] Second line here");
  });

  it("samples across the whole transcript rather than truncating the tail", () => {
    const many: ClipTranscriptSegment[] = Array.from({ length: 400 }, (_, index) => ({
      id: index,
      start: index * 10,
      end: index * 10 + 9,
      text: `Segment number ${index} with some filler words to add length`,
      words: [],
    }));

    const text = buildTranscriptText(many, 2000);
    assert.ok(text.length <= 2000);
    // The last segment's neighbourhood must still be represented.
    assert.ok(/Segment number 39\d/.test(text));
  });
});

describe("normalizeHashtag", () => {
  it("adds a leading hash and strips punctuation", () => {
    assert.equal(normalizeHashtag("ai agents!"), "#aiagents");
    assert.equal(normalizeHashtag("#Startup"), "#Startup");
    assert.equal(normalizeHashtag("  founder_life "), "#founder_life");
  });

  it("returns an empty string when nothing usable remains", () => {
    assert.equal(normalizeHashtag("###"), "");
    assert.equal(normalizeHashtag("   "), "");
  });
});

describe("flattenWords", () => {
  it("merges segment words into one sorted timeline and drops bad timings", () => {
    const segments: ClipTranscriptSegment[] = [
      { id: 1, start: 5, end: 6, text: "b", words: [word("second", 5, 6)] },
      { id: 2, start: 1, end: 2, text: "a", words: [word("first", 1, 2)] },
      {
        id: 3,
        start: 9,
        end: 10,
        text: "bad",
        words: [{ word: "nan", start: Number.NaN, end: 10 }],
      },
    ];

    assert.deepEqual(
      flattenWords(segments).map((entry) => entry.word),
      ["first", "second"]
    );
  });
});
