import assert from "node:assert/strict";
import test from "node:test";
import { createChatCompletionSound } from "./chat-completion-sound.ts";

function audioHarness(state: AudioContextState = "running") {
  const starts: number[] = [];
  const stops: number[] = [];
  const frequencies: number[] = [];
  const peaks: number[] = [];
  const endings: (() => void)[] = [];
  let disconnects = 0;
  let creations = 0;
  let resumes = 0;
  let closes = 0;
  const context = {
    state, currentTime: 4, destination: {},
    async resume() { resumes++; context.state = "running"; },
    async close() { closes++; context.state = "closed"; },
    createOscillator() {
      const oscillator = {
        type: "sine", onended: null as (() => void) | null,
        frequency: { setValueAtTime: (value: number) => frequencies.push(value) },
        connect() {}, disconnect() { disconnects++; },
        start(at: number) { starts.push(at); },
        stop(at: number) { stops.push(at); endings.push(() => oscillator.onended?.()); },
      };
      return oscillator;
    },
    createGain() {
      return {
        gain: {
          setValueAtTime() {}, exponentialRampToValueAtTime() {},
          linearRampToValueAtTime(value: number) { peaks.push(value); },
        },
        connect() {}, disconnect() { disconnects++; },
      };
    },
  };
  const sound = createChatCompletionSound(() => {
    creations++;
    return context as unknown as AudioContext;
  });
  return { sound, context, starts, stops, frequencies, peaks, endings,
    counts: () => ({ creations, resumes, closes, disconnects }) };
}

test("audio is lazy and playback never creates or unlocks a context", () => {
  const harness = audioHarness("suspended");
  harness.sound.play();
  assert.equal(harness.counts().creations, 0);
  harness.sound.prepare();
  assert.equal(harness.counts().resumes, 1, "resume starts synchronously during the gesture");
});

test("a prepared context plays a quiet short chime and disconnects finished nodes", () => {
  const harness = audioHarness();
  harness.sound.prepare();
  harness.sound.prepare();
  harness.sound.play();
  assert.equal(harness.counts().creations, 1);
  assert.equal(harness.starts.length, 2);
  assert.ok(harness.stops.at(-1)! - harness.starts[0] < 0.35);
  assert.ok(harness.peaks.every(peak => peak > 0 && peak < 0.1));
  harness.endings.forEach(end => end());
  assert.equal(harness.counts().disconnects, 4);
});

test("suspended completion stays silent with no deferred playback after unlock", async () => {
  const harness = audioHarness("suspended");
  let unlock!: () => void;
  harness.context.resume = () => new Promise<void>(resolve => {
    unlock = () => { harness.context.state = "running"; resolve(); };
  });
  harness.sound.prepare();
  harness.sound.play();
  unlock();
  await Promise.resolve();
  assert.equal(harness.starts.length, 0);
  harness.sound.play();
  assert.equal(harness.starts.length, 2);
});

test("page teardown releases the context and later completion stays silent", () => {
  const harness = audioHarness();
  harness.sound.prepare();
  harness.sound.dispose();
  harness.sound.dispose();
  harness.sound.play();
  assert.equal(harness.counts().closes, 1);
  assert.equal(harness.starts.length, 0);
});

test("unsupported audio and output failures do not throw into chat", async () => {
  const unavailable = createChatCompletionSound(() => null);
  unavailable.prepare(); unavailable.play(); unavailable.dispose();
  const broken = createChatCompletionSound(() => { throw new Error("No audio device"); });
  assert.doesNotThrow(() => broken.prepare());
  const harness = audioHarness();
  harness.context.createOscillator = () => { throw new Error("Device disconnected"); };
  harness.sound.prepare();
  assert.doesNotThrow(() => harness.sound.play());
  const rejected = audioHarness("suspended");
  rejected.context.resume = async () => { throw new Error("Autoplay blocked"); };
  rejected.sound.prepare();
  await new Promise(resolve => setImmediate(resolve));
  rejected.sound.play();
  assert.equal(rejected.starts.length, 0);
});
