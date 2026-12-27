"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { registerVoicePermissionIPC } = require("./voice-permissions-ipc.cjs");
const { defaultVoicePermissions } = require("./voice-permissions.cjs");

function fixture(platform = "win32", os = {}) {
  const handlers = new Map();
  const state = defaultVoicePermissions();
  const opened = [];
  let changed = 0;
  const store = {
    ready: Promise.resolve(), snapshot: () => structuredClone(state),
    setPermission: async (key, value) => { state.grants[key] = value; },
    setPreferences: async (value) => { state.preferences = { ...state.preferences, ...value }; },
    complete: async () => { state.completed = true; },
  };
  registerVoicePermissionIPC({ ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, store,
    platform, systemPreferences: { askForMediaAccess: async () => false, getMediaAccessStatus: () => "denied", isTrustedAccessibilityClient: () => false, ...os },
    shell: { openExternal: async (url) => opened.push(url) },
    isMainSender: (event) => event.owner === "main", isDockSender: (event) => event.owner === "dock",
    onChange: async () => { changed += 1; }, broadcast: () => {}, openSetup: async () => { opened.push("setup"); },
  });
  const invoke = (name, event, ...args) => handlers.get(`desktop:voice-permissions:${name}`)(event, ...args);
  const main = { owner: "main", sender: { getURL: () => "http://localhost:3000/desktop-setup" } };
  const dock = { owner: "dock", sender: { getURL: () => "http://localhost:3000/dictation-overlay" } };
  return { invoke, main, dock, opened, changed: () => changed };
}

test("only the main setup page can grant permissions; the dock can read and choose a microphone", async () => {
  const { invoke, main, dock, changed } = fixture();
  await assert.rejects(invoke("get", { owner: "other" }), /Untrusted/);
  await assert.rejects(invoke("set", dock, "microphone", true), /Untrusted/);
  await assert.rejects(invoke("set", { ...main, sender: { getURL: () => "http://localhost:3000/chat" } }, "microphone", true), /setup/);
  const granted = await invoke("set", main, "microphone", true);
  assert.equal(granted.grants.microphone, true);
  assert.equal(changed(), 1);
  const selected = await invoke("microphone-device", dock, "usb-mic");
  assert.equal(selected.preferences.microphoneDeviceId, "usb-mic");
  await assert.rejects(invoke("set", main, "microphone", "true"), /Invalid/);
});

test("subframes cannot inherit a trusted window's permission bridge", async () => {
  const { invoke, main } = fixture();
  const mainFrame = {};
  const event = { ...main, sender: { ...main.sender, mainFrame }, senderFrame: { url: "http://localhost:3000/desktop-setup" } };
  await assert.rejects(invoke("set", event, "microphone", true), /Untrusted/);
});

test("an OS denial cannot be reported as an app grant", async () => {
  const { invoke, main } = fixture("darwin");
  for (const permission of ["microphone", "textInsertion", "screenContext"]) {
    const result = await invoke("set", main, permission, true);
    assert.equal(result.grants[permission], false);
  }
});

test("sound settings use fixed native URLs and cannot be used to open arbitrary schemes", async () => {
  const { invoke, dock, opened } = fixture();
  assert.deepEqual(await invoke("audio-settings", dock, "file:///secret"), { ok: false, reason: "unsupported" });
  assert.equal(opened.length, 0);
  assert.equal((await invoke("audio-settings", dock, "audio")).ok, true);
  assert.deepEqual(opened, ["ms-settings:sound"]);
});

test("leaving setup during an OS prompt cannot grant access after the prompt completes", async () => {
  let finishPrompt;
  const { invoke, main } = fixture("darwin", { askForMediaAccess: () => new Promise(resolve => { finishPrompt = resolve; }) });
  const pending = invoke("set", main, "microphone", true);
  main.sender.getURL = () => "http://localhost:3000/chat";
  finishPrompt(true);
  await assert.rejects(pending, /setup/);
  const state = await invoke("get", main);
  assert.equal(state.grants.microphone, false);
});
