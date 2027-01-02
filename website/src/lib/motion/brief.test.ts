import assert from "node:assert/strict";
import test from "node:test";
import { brief, motionRequest, rhythm } from "./brief";

test("direct video work opens the studio", () => {
  for (const s of [
    "Edit this video for me",
    "Make this graphic video",
    "Can you make me a YouTube video?",
    "Create a 30-second SaaS Reel",
    "/motion",
    "Please trim this video from 2s to 6s",
  ])
    assert.ok(motionRequest(s), s);
});
test("existing tools and discussion still reach chat", () => {
  for (const s of [
    "Make a video call",
    "How do I make a video?",
    "Edit this video script",
    "Generate captions for my video",
    "Trim video https://youtu.be/example",
    "Edit my video in DaVinci Resolve",
    "Create a video player",
    "Make a video thumbnail",
  ])
    assert.equal(motionRequest(s), false, s);
});
test("interprets a custom portrait graphic", () => {
  assert.deepEqual(
    brief('Create a 30-second SaaS Reel for "Nova" saying "Every task done."'),
    {
      title: "Nova",
      caption: "Every task done.",
      edit: false,
      ratio: "9:16",
      start: 0,
      duration: 30,
      loop: true,
      mute: false,
    },
  );
});
test("edit boundaries use seconds and take precedence", () => {
  const b = brief(
    "Edit this video from 2.5 seconds to 7 seconds, mute, square",
  );
  assert.ok(b.edit && b.mute);
  assert.equal(b.ratio, "1:1");
  assert.equal(b.start, 2.5);
  assert.equal(b.duration, 4.5);
  assert.equal(brief("Trim video starting at 5s").duration, 0);
  assert.equal(brief("Create a horizontal promo no loop").loop, false);
});
test("groups rapid changes, ignores low differences", () => {
  assert.deepEqual(rhythm([4, 50, 70, 5, 49], 0.5).cuts, [1, 2.5]);
  assert.deepEqual(rhythm([], 0.5), { cuts: [], tempo: 1 });
});

test("a one-line SaaS brief needs no storyboard or media", () => {
  const prompt = "Make a SaaS promo for an invoice app";
  assert.ok(motionRequest(prompt));
  const b = brief(prompt);
  assert.equal(b.duration, 15);
  assert.equal(b.ratio, "16:9");
  assert.ok(b.mute && !b.loop);
  assert.equal(brief(prompt + " with voiceover").mute, false);
});
