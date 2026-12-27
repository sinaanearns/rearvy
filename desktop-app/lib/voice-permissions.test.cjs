"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createVoicePermissionStore, defaultVoicePermissions, desktopSetupLaunchUrl, normalizeSavedState, DEFAULT_ON } = require("./voice-permissions.cjs");

const sensitive = (grants) => Object.entries(grants).filter(([key]) => !DEFAULT_ON.includes(key));

function memoryFiles(saved) {
  const files = new Map(saved ? [["/device/voice.json", JSON.stringify(saved)]] : []);
  return {
    readFile: async (name) => { if (!files.has(name)) throw Object.assign(new Error("Missing"), { code: "ENOENT" }); return files.get(name); },
    mkdir: async () => {},
    writeFile: async (name, value) => { files.set(name, value); },
    rename: async (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    unlink: async (name) => { files.delete(name); },
  };
}

test("first run and malformed saved grants deny all sensitive access", () => {
  assert.ok(sensitive(defaultVoicePermissions().grants).every(([, value]) => value === false));
  const state = normalizeSavedState({ version: 1, grants: { microphone: "true", wakeListening: true, screenContext: 1 } });
  assert.equal(state.grants.microphone, false);
  assert.equal(state.grants.wakeListening, false);
  assert.equal(state.grants.screenContext, false);
});

test("grants survive restart, writes are serialized, and retired wake listening cannot be enabled", async () => {
  const fileSystem = memoryFiles();
  const options = { filePath: "/device/voice.json", fileSystem };
  const store = createVoicePermissionStore(options);
  await store.ready;
  await Promise.all([store.setPermission("microphone", true), store.setPermission("screenContext", true)]);
  await assert.rejects(store.setPermission("wakeListening", true), /Wake phrase detection is disabled/);
  const restarted = createVoicePermissionStore(options);
  await restarted.ready;
  assert.equal(restarted.allows("microphone"), true);
  assert.equal(restarted.allows("screenContext"), true);
  await restarted.setPermission("microphone", false);
  assert.equal(restarted.allows("wakeListening"), false);
  assert.equal(restarted.allows("screenContext"), true);
  await assert.rejects(restarted.setPermission("wakeListening", true), /Wake phrase detection is disabled/);
});

test("old saved wake grants are ignored while microphone and other grants survive", () => {
  const state = normalizeSavedState({ version: 1, grants: { microphone: true, wakeListening: true, screenContext: true } });
  assert.equal(state.grants.microphone, true);
  assert.equal(state.grants.screenContext, true);
  assert.equal(state.grants.wakeListening, false);
});

test("a failed persistence write never grants in-memory access", async () => {
  const fileSystem = memoryFiles();
  fileSystem.writeFile = async () => { throw new Error("Disk unavailable"); };
  const store = createVoicePermissionStore({ filePath: "/device/voice.json", fileSystem });
  await store.ready;
  await assert.rejects(store.setPermission("microphone", true), /Disk unavailable/);
  assert.equal(store.allows("microphone"), false);
  assert.throws(() => store.setPermission("microphone", "true"), /Invalid voice permission/);
  assert.throws(() => store.setPreferences({ displayName: "person\n<script>" }), /Invalid/);
  assert.throws(() => store.setPreferences({ grants: { microphone: true } }), /Unknown/);
});

test("snapshots cannot mutate permission state and completing setup allows declining every permission", async () => {
  const store = createVoicePermissionStore({ filePath: "/device/voice.json", fileSystem: memoryFiles() });
  await store.ready;
  const copy = store.snapshot();
  copy.grants.microphone = true;
  assert.equal(store.allows("microphone"), false);
  const result = await store.complete();
  assert.equal(result.completed, true);
  assert.ok(sensitive(result.grants).every(([, value]) => value === false));
});

test("now playing and battery status start on, and only the sensitive grants start off", () => {
  const grants = defaultVoicePermissions().grants;
  assert.deepEqual(DEFAULT_ON, ["mediaPlayback", "powerStatus"]);
  assert.equal(grants.mediaPlayback, true);
  assert.equal(grants.powerStatus, true);
  for (const key of ["microphone", "textInsertion", "screenContext", "wakeListening", "notifications"]) assert.equal(grants[key], false);
});

test("a saved file written before the user ever chose is upgraded, so existing installs get the notch status", () => {
  // Older versions stored the unset default (false) for both keys, or omitted them.
  const state = normalizeSavedState({ version: 1, completed: true, grants: { microphone: true, mediaPlayback: false, powerStatus: false } });
  assert.equal(state.grants.mediaPlayback, true);
  assert.equal(state.grants.powerStatus, true);
  assert.equal(state.grants.microphone, true);
  assert.equal(normalizeSavedState({ version: 1, completed: true, grants: { microphone: true } }).grants.mediaPlayback, true);
});

test("turning now playing off is a choice that survives restart and does not affect battery status", async () => {
  const fileSystem = memoryFiles();
  const options = { filePath: "/device/voice.json", fileSystem };
  const store = createVoicePermissionStore(options);
  await store.ready;
  assert.equal(store.allows("mediaPlayback"), true);
  await store.setPermission("mediaPlayback", false);
  assert.equal(store.allows("mediaPlayback"), false);
  assert.equal(store.allows("powerStatus"), true);
  const restarted = createVoicePermissionStore(options);
  await restarted.ready;
  assert.equal(restarted.allows("mediaPlayback"), false);
  assert.equal(restarted.allows("powerStatus"), true);
  await restarted.setPermission("mediaPlayback", true);
  const again = createVoicePermissionStore(options);
  await again.ready;
  assert.equal(again.allows("mediaPlayback"), true);
});

test("unknown or malformed chosen entries are ignored", () => {
  const state = normalizeSavedState({ version: 1, chosen: ["mediaPlayback", "nope", 4], grants: { mediaPlayback: false } });
  assert.deepEqual(state.chosen, ["mediaPlayback"]);
  assert.equal(state.grants.mediaPlayback, false);
  assert.equal(normalizeSavedState({ version: 1, chosen: "mediaPlayback", grants: { mediaPlayback: false } }).grants.mediaPlayback, true);
});

test("first-run launch preserves deep links and redirects only ordinary app entry routes", () => {
  assert.equal(new URL(desktopSetupLaunchUrl("http://localhost:3000/login", { completed: false })).pathname, "/desktop-setup");
  const url = new URL(desktopSetupLaunchUrl("http://localhost:3000/chat?project=team", { completed: false }));
  assert.equal(url.searchParams.get("redirect"), "/chat?project=team");
  assert.equal(desktopSetupLaunchUrl("http://localhost:3000/notch-preview", { completed: false }), "http://localhost:3000/notch-preview");
  assert.equal(desktopSetupLaunchUrl("http://localhost:3000/chat/abc", { completed: false }), "http://localhost:3000/chat/abc");
  assert.equal(desktopSetupLaunchUrl("http://localhost:3000/login", { completed: true }), "http://localhost:3000/login");
});
