import assert from "node:assert/strict";
import test from "node:test";

import { speakMariaWakeAcknowledgment } from "./maria-speech";

class FakeUtterance {
  lang = "";
  rate = 1;
  pitch = 1;
  voice = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly text: string) {}
}

function installSpeechHarness() {
  const globals = ["window", "navigator", "SpeechSynthesisUtterance"] as const;
  const previous = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const timers = new Map<number, () => void>();
  let nextTimerId = 1;
  let utterance: FakeUtterance | null = null;
  let cancellations = 0;

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      setTimeout: (callback: () => void) => {
        const id = nextTimerId++;
        timers.set(id, callback);
        return id;
      },
      clearTimeout: (id: number) => { timers.delete(id); },
      speechSynthesis: {
        getVoices: () => [],
        cancel: () => { cancellations += 1; },
        speak: (value: FakeUtterance) => { utterance = value; },
      },
    },
  });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { language: "en-US" } });
  Object.defineProperty(globalThis, "SpeechSynthesisUtterance", { configurable: true, value: FakeUtterance });

  return {
    get utterance() { return utterance; },
    get cancellations() { return cancellations; },
    get pendingTimerCount() { return timers.size; },
    fireTimeout() {
      const callback = timers.values().next().value;
      assert.ok(callback, "acknowledgment timeout should be pending");
      callback();
    },
    restore() {
      for (const key of globals) {
        const descriptor = previous.get(key);
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

test("a spoken wake acknowledgment suppresses a second provider greeting", async () => {
  const speech = installSpeechHarness();
  try {
    const acknowledged = speakMariaWakeAcknowledgment();
    assert.equal(speech.utterance?.text, "Yes, I'm here.");
    speech.utterance?.onstart?.();
    speech.utterance?.onend?.();
    assert.equal(await acknowledged, true);
    assert.equal(speech.pendingTimerCount, 0);
  } finally {
    speech.restore();
  }
});

test("an acknowledgment that never starts retains the provider greeting", async () => {
  const speech = installSpeechHarness();
  try {
    const acknowledged = speakMariaWakeAcknowledgment();
    speech.utterance?.onerror?.();
    assert.equal(await acknowledged, false);
    assert.equal(speech.cancellations, 2);
    assert.equal(speech.pendingTimerCount, 0);
  } finally {
    speech.restore();
  }
});

test("local speech error after starting still falls back to the provider greeting", async () => {
  const speech = installSpeechHarness();
  try {
    const acknowledged = speakMariaWakeAcknowledgment();
    speech.utterance?.onstart?.();
    speech.utterance?.onerror?.();
    assert.equal(await acknowledged, false);
    assert.equal(speech.cancellations, 2);
    assert.equal(speech.pendingTimerCount, 0);
  } finally {
    speech.restore();
  }
});

test("a silent acknowledgment times out, cancels queued speech, and retains the provider greeting", async () => {
  const speech = installSpeechHarness();
  try {
    const acknowledged = speakMariaWakeAcknowledgment();
    speech.fireTimeout();
    assert.equal(await acknowledged, false);
    assert.equal(speech.cancellations, 2);
    assert.equal(speech.pendingTimerCount, 0);
  } finally {
    speech.restore();
  }
});

test("a partially spoken acknowledgment remains acknowledged after its timeout", async () => {
  const speech = installSpeechHarness();
  try {
    const acknowledged = speakMariaWakeAcknowledgment();
    speech.utterance?.onstart?.();
    speech.fireTimeout();
    assert.equal(await acknowledged, true);
    assert.equal(speech.cancellations, 2);
  } finally {
    speech.restore();
  }
});
