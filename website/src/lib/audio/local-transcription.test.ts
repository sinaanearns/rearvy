import assert from "node:assert/strict";
import test from "node:test";
import {
  LocalVoiceTranscriptionError,
  getLocalVoiceFailureMessage,
  hasLocalVoiceCapturePrimitives,
  transcribeWithLocalVoice,
} from "./local-transcription";

const metadata = {
  requestId: "voice-test-1",
  audioBytes: 12,
  mimeType: "audio/wav",
  durationMs: 800,
};

test("hosted web recording is available without Electron or browser speech recognition", (t) => {
  const globals = ["window", "navigator", "MediaRecorder"] as const;
  const descriptors = globals.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => {
    globals.forEach((name, index) => {
      const descriptor = descriptors[index];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  });

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { protocol: "https:", hostname: "rearvy.com" } },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { mediaDevices: { getUserMedia: async () => ({}) } },
  });
  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: class {} });
  assert.equal(hasLocalVoiceCapturePrimitives(), true);

  // The same detection must disable recording on browsers without capture APIs.
  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: undefined });
  assert.equal(hasLocalVoiceCapturePrimitives(), false);
  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: class {} });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
  assert.equal(hasLocalVoiceCapturePrimitives(), false);
});

test("voice transcription posts authenticated multipart audio to the shared endpoint", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;

  const transcript = await transcribeWithLocalVoice(
    new Blob(["audio"], { type: "audio/wav" }),
    metadata,
    {
      getIdToken: async () => "firebase-test-token",
      fetcher: async (input, init) => {
        requestUrl = String(input);
        requestInit = init;
        return new Response(JSON.stringify({ text: "Dictated text" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    }
  );

  assert.equal(transcript, "Dictated text");
  assert.equal(requestUrl, "/api/audio/transcribe");
  assert.equal(requestInit?.method, "POST");
  assert.equal(
    new Headers(requestInit?.headers).get("authorization"),
    "Bearer firebase-test-token"
  );
  assert.ok(requestInit?.body instanceof FormData);
  const file = (requestInit?.body as FormData).get("file");
  assert.ok(file instanceof Blob);
  assert.equal(file.type, "audio/wav");
});

test("voice transcription refuses to upload without an authenticated token", async () => {
  let didFetch = false;

  await assert.rejects(
    transcribeWithLocalVoice(new Blob(["audio"], { type: "audio/wav" }), metadata, {
      getIdToken: async () => null,
      fetcher: async () => {
        didFetch = true;
        return new Response("{}", { status: 200 });
      },
    }),
    (error: unknown) =>
      error instanceof LocalVoiceTranscriptionError && error.code === "auth_required"
  );

  assert.equal(didFetch, false);
  assert.equal(getLocalVoiceFailureMessage("auth_required"), "Sign in to use Rearvy voice input.");
});

test("browser-default MP4 recordings retain their format when WAV conversion is unavailable", async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "window", descriptor);
    else Reflect.deleteProperty(globalThis, "window");
  });
  await transcribeWithLocalVoice(new Blob(["audio"], { type: "audio/mp4" }), {
    ...metadata, mimeType: "audio/mp4",
  }, {
    getIdToken: async () => "firebase-test-token",
    fetcher: async (input, init) => {
      assert.equal(input, "/api/audio/transcribe");
      const file = (init?.body as FormData).get("file") as File;
      assert.equal(file.type, "audio/mp4");
      assert.match(file.name, /\.m4a$/);
      return new Response(JSON.stringify({ text: "Dictated text" }), { status: 200 });
    },
  });
});

test("voice transcription maps rejected API responses to a stable error", async () => {
  await assert.rejects(
    transcribeWithLocalVoice(new Blob(["audio"], { type: "audio/wav" }), metadata, {
      getIdToken: async () => "firebase-test-token",
      fetcher: async () =>
        new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    }),
    (error: unknown) =>
      error instanceof LocalVoiceTranscriptionError && error.code === "auth_required"
  );
});
