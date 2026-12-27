import assert from "node:assert/strict";
import test from "node:test";

import {
  detectUnspecifiedYoutubeLinkIntent,
  extractYoutubeVideoUrl,
  findLatestClipApprovalState,
} from "./clip-intent";

test("extractYoutubeVideoUrl supports watch, short, live, and short-link URLs", () => {
  assert.equal(
    extractYoutubeVideoUrl("https://www.youtube.com/watch?v=video123"),
    "https://www.youtube.com/watch?v=video123"
  );
  assert.equal(
    extractYoutubeVideoUrl("Here: https://www.youtube.com/shorts/short123."),
    "https://www.youtube.com/shorts/short123"
  );
  assert.equal(
    extractYoutubeVideoUrl("https://www.youtube.com/live/live123"),
    "https://www.youtube.com/live/live123"
  );
  assert.equal(
    extractYoutubeVideoUrl("https://youtu.be/abc123"),
    "https://youtu.be/abc123"
  );
});

test("detectUnspecifiedYoutubeLinkIntent only treats neutral links as clip candidates", () => {
  assert.deepEqual(
    detectUnspecifiedYoutubeLinkIntent(
      "here's the video: https://www.youtube.com/watch?v=video123"
    ),
    { sourceUrl: "https://www.youtube.com/watch?v=video123" }
  );
  assert.deepEqual(
    detectUnspecifiedYoutubeLinkIntent("https://youtu.be/abc123"),
    { sourceUrl: "https://youtu.be/abc123" }
  );
  assert.equal(
    detectUnspecifiedYoutubeLinkIntent(
      "https://www.youtube.com/watch?v=video123 — summarize this"
    ),
    null
  );
  assert.equal(
    detectUnspecifiedYoutubeLinkIntent(
      "https://www.youtube.com/watch?v=video123 clip this into shorts"
    ),
    null
  );
});

test("findLatestClipApprovalState reads pending, approved, and rejected askUser output", () => {
  const sourceUrl = "https://www.youtube.com/watch?v=video123";
  const makeMessage = (output?: Record<string, unknown>) => ({
    role: "assistant",
    parts: [
      {
        type: "dynamic-tool",
        toolName: "askUser",
        toolCallId: "askUser-1",
        input: {
          purpose: "clip_video_approval",
          requestedAction: sourceUrl,
        },
        ...(output ? { output } : {}),
      },
    ],
  });

  assert.deepEqual(findLatestClipApprovalState([makeMessage()]), {
    decision: null,
    sourceUrl,
    messageIndex: 0,
    toolCallId: "askUser-1",
  });
  assert.equal(
    findLatestClipApprovalState([
      makeMessage({ status: "answered", choice: "clip" }),
    ])?.decision,
    "approved"
  );
  assert.equal(
    findLatestClipApprovalState([
      makeMessage({ status: "rejected", choice: "not_now" }),
    ])?.decision,
    "rejected"
  );
});
