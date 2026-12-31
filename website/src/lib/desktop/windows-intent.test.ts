import test from "node:test";
import assert from "node:assert/strict";
import { localDeviceIntent } from "./windows-intent";
import { transcribeWithLocalVoice } from "../audio/local-transcription";

test("only standalone local device questions bypass chat", () => {
  assert.equal(localDeviceIntent("Hey Maria, what's my battery level?"), "battery");
  assert.equal(localDeviceIntent("What time is it?"), "time");
  assert.equal(localDeviceIntent("What's today's date?"), "date");
  assert.equal(localDeviceIntent("How much disk space is free?"), "storage");
  assert.equal(localDeviceIntent("Available RAM"), "memory");
  assert.equal(localDeviceIntent("Am I plugged in?"), "battery");
  for (const text of ["What time is it in Dubai?", "Explain battery health", "What is time travel?", "date and weather"]) {
    assert.equal(localDeviceIntent(text), undefined);
  }
});

test("offline microphone never falls back to authentication or upload", async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  });
  const system = { transcribeOffline: async () => "local" };
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    electron: { system }, navigator: { onLine: true }, localStorage: { getItem: () => "1" },
  } });
  let network = 0;
  const run = () => transcribeWithLocalVoice(new Blob(["sample"], { type: "audio/wav" }),
    { requestId: "offline", durationMs: 100, audioBytes: 6, mimeType: "audio/wav" },
    { getIdToken: async () => { network++; return null; }, fetcher: async () => { network++; throw Error(); } });
  assert.equal(await run(), "local");
  system.transcribeOffline = async () => { throw Error(); };
  await assert.rejects(run(), { code: "offline_failed" });
  assert.equal(network, 0);
});
