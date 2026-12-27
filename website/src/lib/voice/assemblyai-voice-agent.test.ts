import assert from "node:assert/strict";
import test from "node:test";

import { AssemblyAiVoiceAgentSession } from "./assemblyai-voice-agent";

test("stopping while microphone permission is pending releases a late audio stream", async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousAudioContext = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  const previousAudioWorkletNode = Object.getOwnPropertyDescriptor(globalThis, "AudioWorkletNode");
  let grantMicrophone!: (stream: MediaStream) => void;
  let microphoneRequested!: () => void;
  const permissionPending = new Promise<void>((resolve) => { microphoneRequested = resolve; });
  let stoppedTracks = 0;
  let endedSessions = 0;

  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: () => new Promise<MediaStream>((resolve) => { grantMicrophone = resolve; microphoneRequested(); }),
      },
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { removeEventListener: () => undefined, clearTimeout: () => undefined },
  });
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: class {} });
  Object.defineProperty(globalThis, "AudioWorkletNode", { configurable: true, value: class {} });

  try {
    const session = new AssemblyAiVoiceAgentSession({
      onState: () => undefined,
      onError: () => undefined,
      onEnded: () => { endedSessions += 1; },
      onRearvyRequest: async () => undefined,
    });
    const starting = session.start(async () => "unused");
    await permissionPending;
    session.stop();
    grantMicrophone({
      getTracks: () => [{ stop: () => { stoppedTracks += 1; } }],
    } as unknown as MediaStream);

    await assert.rejects(starting, /Voice chat stopped/);
    assert.equal(stoppedTracks, 1);
    assert.equal(endedSessions, 1);
  } finally {
    for (const [key, descriptor] of [
      ["navigator", previousNavigator],
      ["window", previousWindow],
      ["AudioContext", previousAudioContext],
      ["AudioWorkletNode", previousAudioWorkletNode],
    ] as const) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("partial user transcripts reach the dock before the final voice turn", () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const received: string[] = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      setTimeout,
      clearTimeout,
      removeEventListener: () => undefined,
    },
  });
  try {
    const session = new AssemblyAiVoiceAgentSession({
      onState: () => undefined,
      onError: () => undefined,
      onEnded: () => undefined,
      onRearvyRequest: async () => undefined,
      onUserTranscript: (text) => received.push(text),
    });
    (session as unknown as { handleMessage: (raw: string) => void }).handleMessage(
      JSON.stringify({ type: "transcript.user.delta", text: "Bye Maria" })
    );
    assert.deepEqual(received, ["Bye Maria"]);
    session.stop();
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("initial silence offers microphone recovery once, while speech and Stop cancel it", () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  let nextId = 0;
  const timers = new Map<number, { callback: () => void; delay: number }>();
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    setTimeout: (callback: () => void, delay: number) => { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
    clearTimeout: (id: number) => timers.delete(id),
    removeEventListener: () => undefined,
  } });
  let notices = 0;
  const create = () => new AssemblyAiVoiceAgentSession({ onState: () => undefined, onError: () => undefined,
    onEnded: () => undefined, onRearvyRequest: async () => undefined, onNoSpeech: () => { notices += 1; } });
  const receive = (session: AssemblyAiVoiceAgentSession, type: string) =>
    (session as unknown as { handleMessage: (raw: string) => void }).handleMessage(JSON.stringify({ type }));
  try {
    const silent = create();
    receive(silent, "session.ready");
    const silenceTimer = [...timers].find(([, timer]) => timer.delay === 15_000);
    assert.ok(silenceTimer);
    timers.delete(silenceTimer[0]);
    silenceTimer[1].callback();
    assert.equal(notices, 1);
    receive(silent, "session.ready");
    assert.equal([...timers.values()].some(timer => timer.delay === 15_000), false);
    silent.stop();

    const speaking = create();
    receive(speaking, "session.ready");
    receive(speaking, "input.speech.started");
    assert.equal([...timers.values()].some(timer => timer.delay === 15_000), false);
    speaking.stop();

    const stopped = create();
    receive(stopped, "session.ready");
    stopped.stop();
    assert.equal(timers.size, 0);
    assert.equal(notices, 1);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("a murmur gets no reply and a lone murmur closes the session; a real request cancels the close", () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  let nextId = 0;
  const timers = new Map<number, { callback: () => void; delay: number }>();
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    setTimeout: (callback: () => void, delay: number) => { const id = ++nextId; timers.set(id, { callback, delay }); return id; },
    clearTimeout: (id: number) => timers.delete(id),
    removeEventListener: () => undefined,
  } });
  const heard: Array<{ text: string; filler: boolean | undefined }> = [];
  const spoken: string[] = [];
  let ended = 0;
  const create = (ignoreFiller = true) => new AssemblyAiVoiceAgentSession({
    onState: () => undefined, onError: () => undefined, onEnded: () => { ended += 1; }, onRearvyRequest: async () => undefined,
    onUserTranscript: (text, details) => heard.push({ text, filler: details?.filler }),
    onAgentTranscript: (text) => spoken.push(text),
    shouldIgnoreFiller: () => ignoreFiller,
  });
  const receive = (session: AssemblyAiVoiceAgentSession, event: Record<string, unknown>) =>
    (session as unknown as { handleMessage: (raw: string) => void }).handleMessage(JSON.stringify(event));
  try {
    const session = create();
    receive(session, { type: "transcript.user", text: "Mm." });
    assert.deepEqual(heard.at(-1), { text: "Mm.", filler: true });
    receive(session, { type: "transcript.agent", text: "Is there anything else?" });
    assert.deepEqual(spoken, [], "her answer to a murmur is not shown");
    const quiet = [...timers.values()].find((timer) => timer.delay === 8_000);
    assert.ok(quiet, "a close timer is armed");
    quiet.callback();
    assert.equal(ended, 1, "the session goes down by itself");

    const second = create();
    receive(second, { type: "transcript.user", text: "hmm" });
    receive(second, { type: "transcript.user", text: "open Excel" });
    assert.deepEqual(heard.at(-1), { text: "open Excel", filler: false });
    receive(second, { type: "transcript.agent", text: "Opening Excel." });
    assert.deepEqual(spoken, ["Opening Excel."], "a real request is answered again");
    second.stop();

    const waiting = create(false);
    receive(waiting, { type: "transcript.user", text: "okay" });
    assert.deepEqual(heard.at(-1), { text: "okay", filler: false }, "an answer to a waiting card is not a murmur");
    waiting.stop();
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("tool result flushes immediately after reply.done even if speech events arrive, and superseded calls do not leak onto a new question", async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { setTimeout: () => 1, clearTimeout: () => undefined, removeEventListener: () => undefined },
  });
  const sent: Array<Record<string, unknown>> = [];
  const resolvers = new Map<string, (value: unknown) => void>();

  const session = new AssemblyAiVoiceAgentSession({
    onState: () => undefined,
    onError: () => undefined,
    onEnded: () => undefined,
    onRearvyRequest: (request) => new Promise((resolve) => {
      resolvers.set(request, resolve);
    }),
  });

  const internal = session as unknown as {
    socket: { readyState: number; send: (raw: string) => void; close: () => void };
    handleMessage: (raw: string) => void;
    toolQueue: Promise<void>;
  };
  internal.socket = {
    readyState: 1,
    send: (raw: string) => { sent.push(JSON.parse(raw) as Record<string, unknown>); },
    close: () => undefined,
  };
  const receive = (event: Record<string, unknown>) => internal.handleMessage(JSON.stringify(event));

  try {
    // Turn 1: tool.call finishes AFTER reply.done AND after a stray input.speech.started / delta.
    receive({ type: "session.ready" });
    receive({ type: "transcript.user", text: "What was yesterday's revenue?" });
    receive({ type: "reply.started", reply_id: "fc-c1" });
    receive({ type: "tool.call", call_id: "c1", name: "ask_rearvy", arguments: { request: "What was yesterday's revenue?" } });
    receive({ type: "reply.done", reply_id: "fc-c1", status: "completed" });
    receive({ type: "input.speech.started" });
    receive({ type: "transcript.user.delta", text: "uh" });

    await new Promise((resolve) => setTimeout(resolve, 0));
    resolvers.get("What was yesterday's revenue?")?.({ status: "answered", message: "Yesterday was $4,200." });
    await internal.toolQueue;
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.call_id, "c1");
    assert.match(String(sent[0]?.result), /4,200/);

    // Turn 2: slow call c2 is superseded by a brand-new question in a newer speech epoch.
    sent.length = 0;
    receive({ type: "input.speech.started" });
    receive({ type: "transcript.user", text: "First slow question" });
    receive({ type: "reply.started", reply_id: "fc-c2" });
    receive({ type: "tool.call", call_id: "c2", name: "ask_rearvy", arguments: { request: "First slow question" } });
    receive({ type: "reply.done", reply_id: "fc-c2", status: "completed" });

    receive({ type: "input.speech.started" });
    receive({ type: "transcript.user", text: "Second question" });
    receive({ type: "reply.started", reply_id: "fc-c3" });
    receive({ type: "tool.call", call_id: "c3", name: "ask_rearvy", arguments: { request: "Second question" } });
    receive({ type: "reply.done", reply_id: "fc-c3", status: "completed" });

    await new Promise((resolve) => setTimeout(resolve, 0));
    resolvers.get("First slow question")?.({ status: "answered", message: "Stale answer 1" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    resolvers.get("Second question")?.({ status: "answered", message: "Fresh answer 2" });
    await internal.toolQueue;

    assert.equal(sent.length, 1, "only the second question's tool result should be sent");
    assert.equal(sent[0]?.call_id, "c3");
    assert.match(String(sent[0]?.result), /Fresh answer 2/);
  } finally {
    session.stop();
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
