import assert from "node:assert/strict";
import test from "node:test";

import {
  collectYtDlpTracks,
  describeYtDlpFailure,
  extractPlayerResponse,
  formatTimestamp,
  formatTranscript,
  parseJson3Cues,
  parseVideoTarget,
  pickCaptionTrack,
  type CaptionCandidate,
} from "./youtube.ts";

test("parseVideoTarget accepts every common YouTube link shape and bare ids", () => {
  const id = "dQw4w9WgXcQ";
  for (const target of [
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}`,
    `https://m.youtube.com/watch?v=${id}&t=30s`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}`,
    `https://www.youtube.com/live/${id}`,
    id,
  ]) {
    assert.equal(parseVideoTarget(target), id, target);
  }
});

test("parseVideoTarget rejects other sites and plain words", () => {
  assert.equal(parseVideoTarget("https://vimeo.com/123456789"), null);
  assert.equal(parseVideoTarget("how to cook rice"), null);
  assert.equal(parseVideoTarget("https://www.youtube.com/"), null);
});

test("parseJson3Cues keeps timed text and drops empty window events", () => {
  const cues = parseJson3Cues(
    JSON.stringify({
      events: [
        { tStartMs: 0 },
        { tStartMs: 500, segs: [{ utf8: "Hello" }, { utf8: " world" }] },
        { tStartMs: 2000, segs: [{ utf8: "\n" }] },
        { tStartMs: 3000, segs: [{ utf8: "second\nline" }] },
      ],
    })
  );
  assert.deepEqual(cues, [
    { startMs: 500, text: "Hello world" },
    { startMs: 3000, text: "second line" },
  ]);
});

test("parseJson3Cues reports malformed caption data as a backend error", () => {
  assert.throws(() => parseJson3Cues("<html>blocked</html>"), /not valid JSON/);
});

test("formatTimestamp formats minutes and hours", () => {
  assert.equal(formatTimestamp(0), "00:00");
  assert.equal(formatTimestamp(65_000), "01:05");
  assert.equal(formatTimestamp(3_725_000), "1:02:05");
});

test("formatTranscript groups cues into 30 second timestamped lines", () => {
  const transcript = formatTranscript([
    { startMs: 0, text: "one" },
    { startMs: 10_000, text: "two" },
    { startMs: 31_000, text: "three" },
    { startMs: 95_000, text: "four" },
  ]);
  assert.equal(transcript, "[00:00] one two\n[00:31] three\n[01:35] four");
});

test("pickCaptionTrack prefers the requested language, then human over auto", () => {
  const tracks: CaptionCandidate[] = [
    { language: "en", auto: true, original: true, url: "auto-en" },
    { language: "es", auto: false, original: false, url: "manual-es" },
    { language: "en", auto: false, original: false, url: "manual-en" },
    { language: "fr", auto: true, original: false, url: "auto-fr" },
  ];
  assert.equal(pickCaptionTrack(tracks, "es")?.url, "manual-es");
  assert.equal(pickCaptionTrack(tracks, "en")?.url, "manual-en");
  assert.equal(pickCaptionTrack(tracks)?.url, "manual-en");
  assert.equal(pickCaptionTrack(tracks, "fr")?.url, "auto-fr");
  assert.equal(pickCaptionTrack([], "en"), null);
});

test("pickCaptionTrack uses the video's own language when none is requested", () => {
  const tracks: CaptionCandidate[] = [
    { language: "en", auto: true, original: false, url: "translated-en" },
    { language: "de", auto: true, original: true, url: "spoken-de" },
  ];
  assert.equal(pickCaptionTrack(tracks, undefined, "de")?.url, "spoken-de");
});

test("collectYtDlpTracks keeps json3 tracks and marks the untranslated auto track", () => {
  const tracks = collectYtDlpTracks({
    subtitles: { en: [{ ext: "vtt", url: "x" }, { ext: "json3", url: "manual" }] },
    automatic_captions: {
      "de-orig": [{ ext: "json3", url: "orig" }],
      fr: [{ ext: "json3", url: "translated" }],
      xx: [{ ext: "vtt", url: "skipped" }],
    },
  });
  assert.deepEqual(
    tracks.map((track) => [track.language, track.auto, track.original, track.url]),
    [
      ["en", false, false, "manual"],
      ["de", true, true, "orig"],
      ["fr", true, false, "translated"],
    ]
  );
});

test("extractPlayerResponse reads the embedded JSON even when strings contain braces", () => {
  const html = `<script>var x = 1;var ytInitialPlayerResponse = {"a":{"b":"has } and { and \\" quote"},"c":[1,2]};var meta = {};</script>`;
  assert.deepEqual(extractPlayerResponse(html), {
    a: { b: 'has } and { and " quote' },
    c: [1, 2],
  });
  assert.equal(extractPlayerResponse("<html>nothing</html>"), null);
  assert.equal(extractPlayerResponse('ytInitialPlayerResponse = {"unterminated": '), null);
});

test("describeYtDlpFailure treats a removed or private video as permanent, not as a stale yt-dlp", () => {
  for (const stderr of [
    "ERROR: [youtube] AAAAAAAAAAA: This video is unavailable",
    "ERROR: [youtube] x: Private video. Sign in if you've been granted access",
    "ERROR: [youtube] x: Video unavailable. This video has been removed by the uploader",
  ]) {
    const error = describeYtDlpFailure(stderr);
    assert.equal(error.code, "not_found", stderr);
    assert.equal(error.fatal, true, stderr);
    assert.equal(error.fix, undefined, stderr);
  }

  const bot = describeYtDlpFailure("ERROR: Sign in to confirm you're not a bot");
  assert.equal(bot.code, "blocked");
  assert.equal(bot.fatal, false);
  assert.match(bot.fix ?? "", /YTDLP_COOKIES_FILE/);

  const unknown = describeYtDlpFailure("ERROR: something odd\nERROR: really odd");
  assert.equal(unknown.code, "failed");
  assert.match(unknown.fix ?? "", /pip install -U yt-dlp/);
});
