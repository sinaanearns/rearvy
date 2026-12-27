import assert from "node:assert/strict";
import test from "node:test";
import { MARIA_WAKE_SOUND_URL, playMariaWakeSound, resetMariaWakeSound } from "./wake-sound";

test("the wake sound plays from the start at a gentle volume and reuses one element", () => {
  resetMariaWakeSound();
  const made: string[] = [];
  let plays = 0;
  const audio = { volume: 1, currentTime: 9, play: () => { plays += 1; return Promise.resolve(); } };
  const factory = (url: string) => { made.push(url); return audio; };
  assert.equal(playMariaWakeSound(factory), true);
  assert.equal(playMariaWakeSound(factory), true);
  assert.deepEqual(made, [MARIA_WAKE_SOUND_URL], "created once");
  assert.equal(plays, 2);
  assert.equal(audio.currentTime, 0);
  assert.ok(audio.volume > 0 && audio.volume < 1);
});

test("a blocked or broken sound never throws", () => {
  resetMariaWakeSound();
  assert.equal(playMariaWakeSound(() => ({ volume: 1, currentTime: 0, play: () => Promise.reject(new Error("blocked")) })), true);
  resetMariaWakeSound();
  assert.equal(playMariaWakeSound(() => { throw new Error("no audio"); }), false);
  resetMariaWakeSound();
  assert.equal(playMariaWakeSound(undefined), false, "no audio support here");
});
