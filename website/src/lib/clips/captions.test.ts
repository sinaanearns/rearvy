import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildAssSubtitleFile,
  collectClipWords,
  escapeAssText,
  formatAssTime,
  groupWordsIntoLines,
} from "./captions";
import type { ClipWordToken } from "./types";

function word(text: string, start: number, end: number): ClipWordToken {
  return { word: text, start, end };
}

describe("formatAssTime", () => {
  it("formats seconds as H:MM:SS.cc", () => {
    assert.equal(formatAssTime(0), "0:00:00.00");
    assert.equal(formatAssTime(5.25), "0:00:05.25");
    assert.equal(formatAssTime(75.5), "0:01:15.50");
    assert.equal(formatAssTime(3725.1), "1:02:05.10");
  });

  it("clamps negative input to zero", () => {
    assert.equal(formatAssTime(-4), "0:00:00.00");
  });
});

describe("escapeAssText", () => {
  it("neutralises ASS override syntax so transcripts cannot inject tags", () => {
    assert.equal(escapeAssText("{\\b1}bold"), "(∖b1)bold");
    assert.equal(escapeAssText("a\nb"), "a b");
  });

  it("leaves ordinary text untouched", () => {
    assert.equal(escapeAssText("Hello, world!"), "Hello, world!");
  });
});

describe("collectClipWords", () => {
  const words = [
    word("before", 1, 2),
    word("inside", 11, 12),
    word("also", 12, 13),
    word("after", 40, 41),
  ];

  it("keeps only words overlapping the clip and rebases them to zero", () => {
    const collected = collectClipWords(words, 10, 20);

    assert.deepEqual(collected, [
      { word: "inside", start: 1, end: 2 },
      { word: "also", start: 2, end: 3 },
    ]);
  });

  it("never emits a negative start for a word straddling the cut", () => {
    const collected = collectClipWords([word("straddle", 9.5, 10.5)], 10, 20);
    assert.equal(collected[0].start, 0);
  });
});

describe("groupWordsIntoLines", () => {
  it("breaks a line once the character budget is spent", () => {
    const lines = groupWordsIntoLines(
      [
        word("alpha", 0, 0.4),
        word("bravo", 0.4, 0.8),
        word("charlie", 0.8, 1.2),
        word("delta", 1.2, 1.6),
        word("echo", 1.6, 2.0),
      ],
      12
    );

    assert.ok(lines.length > 1);
    for (const line of lines) {
      const chars = line.reduce((sum, entry) => sum + entry.word.length + 1, 0);
      // A single over-long word can still exceed the budget on its own line.
      assert.ok(chars <= 12 || line.length === 1);
    }
  });

  it("ends a line on sentence punctuation", () => {
    const lines = groupWordsIntoLines([
      word("Stop.", 0, 0.4),
      word("Next", 0.4, 0.8),
    ]);

    assert.equal(lines.length, 2);
    assert.deepEqual(lines[0].map((entry) => entry.word), ["Stop."]);
  });

  it("starts a new card after a long pause", () => {
    const lines = groupWordsIntoLines([
      word("one", 0, 0.3),
      word("two", 3.0, 3.3),
    ]);

    assert.equal(lines.length, 2);
  });

  it("caps a line at the word limit even when words are short", () => {
    const lines = groupWordsIntoLines(
      Array.from({ length: 12 }, (_, index) => word("a", index * 0.2, index * 0.2 + 0.1)),
      500,
      5
    );

    assert.ok(lines.every((line) => line.length <= 5));
  });

  it("returns nothing for an empty transcript", () => {
    assert.deepEqual(groupWordsIntoLines([]), []);
  });
});

describe("buildAssSubtitleFile", () => {
  const words = [
    word("The", 0, 0.3),
    word("biggest", 0.3, 0.8),
    word("bottleneck.", 0.8, 1.5),
    word("Everyone", 2.0, 2.6),
    word("misses", 2.6, 3.0),
    word("it.", 3.0, 3.4),
  ];

  it("emits a playable ASS file with a karaoke sweep per word", () => {
    const ass = buildAssSubtitleFile({
      words,
      style: "karaoke_yellow",
      width: 1080,
      height: 1920,
      clipDuration: 10,
    });

    assert.ok(ass.includes("[Script Info]"));
    assert.ok(ass.includes("PlayResX: 1080"));
    assert.ok(ass.includes("PlayResY: 1920"));
    assert.ok(ass.includes("[V4+ Styles]"));
    assert.ok(ass.includes("[Events]"));
    assert.ok(ass.includes("{\\kf30}The"));
    assert.match(ass, /Dialogue: 0,0:00:00\.00,/);
  });

  it("scales type down for a square frame", () => {
    const vertical = buildAssSubtitleFile({
      words,
      style: "karaoke_yellow",
      width: 1080,
      height: 1920,
      clipDuration: 10,
    });
    const square = buildAssSubtitleFile({
      words,
      style: "karaoke_yellow",
      width: 1080,
      height: 1080,
      clipDuration: 10,
    });

    const fontSize = (ass: string) => Number(ass.match(/Style: Caption,[^,]+,(\d+)/)![1]);
    assert.equal(fontSize(vertical), 76);
    assert.ok(fontSize(square) < fontSize(vertical));
  });

  it("uses a different sweep colour per style", () => {
    const yellow = buildAssSubtitleFile({
      words,
      style: "karaoke_yellow",
      width: 1080,
      height: 1920,
      clipDuration: 10,
    });
    const emerald = buildAssSubtitleFile({
      words,
      style: "neon_emerald",
      width: 1080,
      height: 1920,
      clipDuration: 10,
    });

    assert.ok(yellow.includes("&H0000E5FF&"));
    assert.ok(emerald.includes("&H0080FF3C&"));
  });

  it("never lets a caption run past the end of the clip", () => {
    const ass = buildAssSubtitleFile({
      words,
      style: "karaoke_yellow",
      width: 1080,
      height: 1920,
      clipDuration: 3.2,
    });

    const ends = [...ass.matchAll(/Dialogue: 0,[^,]+,(\d):(\d{2}):(\d{2})\.(\d{2})/g)].map(
      (match) =>
        Number(match[1]) * 3600 +
        Number(match[2]) * 60 +
        Number(match[3]) +
        Number(match[4]) / 100
    );

    assert.ok(ends.length > 0);
    assert.ok(ends.every((end) => end <= 3.2));
  });

  it("produces a header-only file when there are no words", () => {
    const ass = buildAssSubtitleFile({
      words: [],
      style: "minimal_white",
      width: 1080,
      height: 1920,
      clipDuration: 10,
    });

    assert.ok(ass.includes("[Events]"));
    assert.equal(ass.includes("Dialogue:"), false);
  });

  it("falls back to a real palette when captions are disabled but a file is still built", () => {
    const ass = buildAssSubtitleFile({
      words,
      style: "none",
      width: 1080,
      height: 1920,
      clipDuration: 10,
    });

    assert.ok(ass.includes("Style: Caption,"));
  });

  it("honours a custom font name", () => {
    const ass = buildAssSubtitleFile({
      words,
      style: "bold_punch",
      width: 1080,
      height: 1920,
      clipDuration: 10,
      fontName: "Impact",
    });

    assert.ok(ass.includes("Style: Caption,Impact,"));
  });
});
