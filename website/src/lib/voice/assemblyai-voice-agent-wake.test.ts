import assert from "node:assert/strict";
import test from "node:test";

import { AssemblyAiVoiceAgentSession } from "./assemblyai-voice-agent";

test("wake-started voice chat fails promptly and releases the microphone if audio cannot resume", async () => {
  const globals = ["navigator", "window", "AudioContext", "AudioWorkletNode"] as const;
  const previous = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const states: string[] = [];
  const errors: string[] = [];
  const ended: string[] = [];
  const timerDelays: number[] = [];
  let stoppedTracks = 0;
  let closedContexts = 0;
  let tokenRequested = false;

  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop: () => { stoppedTracks += 1; } }],
        }),
      },
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      setTimeout: (callback: () => void, delay: number) => {
        timerDelays.push(delay);
        queueMicrotask(callback);
        return timerDelays.length;
      },
      clearTimeout: () => undefined,
      removeEventListener: () => undefined,
    },
  });
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: class {
      sampleRate = 24_000;
      state = "suspended";
      audioWorklet = { addModule: async () => undefined };
      resume = () => new Promise<void>(() => undefined);
      close = async () => { closedContexts += 1; };
    },
  });
  Object.defineProperty(globalThis, "AudioWorkletNode", { configurable: true, value: class {} });

  try {
    const session = new AssemblyAiVoiceAgentSession({
      onState: (state) => states.push(state),
      onError: (message) => errors.push(message),
      onEnded: (reason) => ended.push(reason),
      onRearvyRequest: async () => undefined,
    });

    await assert.rejects(
      session.start(async () => {
        tokenRequested = true;
        return "unused";
      }),
      /Maria could not start audio playback/i
    );

    assert.deepEqual(states, ["connecting"]);
    assert.deepEqual(errors, []);
    assert.deepEqual(ended, ["Voice chat could not start"]);
    assert.equal(tokenRequested, false);
    assert.equal(stoppedTracks, 1);
    assert.equal(closedContexts, 1);
    assert.equal(timerDelays.length, 1);
    assert.ok(timerDelays[0] > 0 && timerDelays[0] <= 15_000);
  } finally {
    for (const key of globals) {
      const descriptor = previous.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("voice chat starts silently, and only a caller-supplied line is spoken first", async () => {
  const globals = ["navigator", "window", "AudioContext", "AudioWorkletNode", "WebSocket"] as const;
  const previous = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const sockets: FakeVoiceSocket[] = [];

  class FakeVoiceSocket {
    static OPEN = 1;
    static CLOSED = 3;
    readyState = FakeVoiceSocket.OPEN;
    sent: string[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;

    constructor(_url: string) {
      sockets.push(this);
      queueMicrotask(() => this.onopen?.());
    }

    send(raw: string) {
      this.sent.push(raw);
      if (JSON.parse(raw).type === "session.update") {
        queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ type: "session.ready" }) }));
      }
    }

    close() {
      this.readyState = FakeVoiceSocket.CLOSED;
      this.onclose?.();
    }
  }

  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [{ stop: () => undefined }] }),
      },
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      setTimeout: (callback: () => void, delay: number) => setTimeout(callback, delay === 1_500 ? 0 : delay),
      clearTimeout,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    },
  });
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: class {
      sampleRate = 24_000;
      state = "running";
      currentTime = 0;
      destination = {};
      audioWorklet = { addModule: async () => undefined };
      resume = async () => undefined;
      close = async () => undefined;
      createMediaStreamSource = () => ({ connect: () => undefined, disconnect: () => undefined });
    },
  });
  Object.defineProperty(globalThis, "AudioWorkletNode", {
    configurable: true,
    value: class {
      port = { onmessage: null };
      connect = () => undefined;
      disconnect = () => undefined;
    },
  });
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: FakeVoiceSocket });

  try {
    const callbacks = {
      onState: () => undefined,
      onError: () => undefined,
      onEnded: () => undefined,
      onRearvyRequest: async () => undefined,
    };
    const manualSession = new AssemblyAiVoiceAgentSession(callbacks);
    await manualSession.start(async () => "manual-token");
    const manualUpdate = JSON.parse(sockets[0].sent[0]);
    assert.equal(manualUpdate.type, "session.update");
    assert.equal(manualUpdate.session.greeting, undefined, "no spoken welcome");
    assert.match(manualUpdate.session.system_prompt, /remaining requests or tokens.*always call ask_rearvy/);
    assert.match(manualUpdate.session.system_prompt, /Never guess these numbers/);
    assert.match(manualUpdate.session.tools[0].description, /remaining daily allowance or tokens, next reset/);
    manualSession.stop();

    const wakeSession = new AssemblyAiVoiceAgentSession(callbacks, { greetOnConnect: false });
    await wakeSession.start(async () => "wake-token");
    const wakeUpdate = JSON.parse(sockets[1].sent[0]);
    assert.equal(wakeUpdate.type, "session.update");
    assert.equal("greeting" in wakeUpdate.session, false);
    wakeSession.stop();
    // stop() closes open sockets on its next timer tick; let that cleanup run
    // before restoring the mocked browser globals.
    await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    for (const key of globals) {
      const descriptor = previous.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
