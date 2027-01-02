import test from "node:test";
import assert from "node:assert/strict";
import { rearvySpot, reelLength, reelSchema } from "./reel";
import { brief, motionRequest } from "./brief";

const prompt = "make a video for rearvy promo";
test("a broad Rearvy promo shows a concrete workflow and review step", () => {
  assert.ok(motionRequest(prompt));
  const duration = brief(prompt+" 30 seconds").duration;
  const reel = rearvySpot(prompt, duration, false);
  assert.ok(reel);
  assert.equal(reel.shots.length, reelLength(prompt, duration, false));
  assert.deepEqual(
    reel.shots.map((s) => s.view),
    ["inbox", "prompt", "checklist", "calendar", "draft", "finish"],
  );
  assert.match(reel.narration, /review the follow-up/);
  assert.ok(
    !reelSchema.safeParse({ ...reel, shots: Array(6).fill(reel.shots[0]) })
      .success,
  );
});
test("custom details, duration and references are respected", () => {
  assert.equal(rearvySpot(prompt + " about hiring", 30, false), undefined);
  assert.equal(rearvySpot(prompt, 15, false), undefined);
  assert.equal(rearvySpot(prompt, 30, true), undefined);
  assert.equal(reelLength(prompt, 30, true), 0);
  assert.equal(reelLength(prompt + " single shot", 30, false), 0);
  assert.equal(reelLength("Make a video for a bakery", 30, false), 0);
  assert.equal(reelLength(prompt + " about hiring", 15, false), 4);
});

test("every layout shows six different scenes and loops pixel-for-pixel", async () => {
  const { createCanvas } = await import("@napi-rs/canvas");
  const { drawReel } = await import("./draw-reel");
  const reel = rearvySpot(prompt, 30, false)!;
  for (const [w, h] of [
    [180, 320],
    [320, 180],
    [240, 240],
  ]) {
    const canvas = createCanvas(w, h);
    const ctx = canvas.getContext("2d");
    const render = (t: number, loop = true) => {
      drawReel(ctx as unknown as CanvasRenderingContext2D, reel, t, loop);
      return canvas.toBuffer("image/png").toString("base64");
    };
    const opening = render(0);
    assert.equal(
      new Set(reel.shots.map((_, i) => render((i + 0.8) / 6))).size,
      6,
    );
    assert.notEqual(render(1, false), opening);
    assert.ok(render(1) === opening);
  }
});
