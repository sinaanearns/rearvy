"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

test("dictation preload exposes dictation and authenticated computer use, and removes listeners", async () => {
  const preloadPath = path.join(__dirname, "dictation-preload.cjs");
  const electronModulePath = require.resolve("electron");
  const originalElectronModule = require.cache[electronModulePath];
  const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform");
  const listeners = new Map();
  const invokes = [];
  let exposedApi;

  require.cache[electronModulePath] = {
    id: electronModulePath,
    filename: electronModulePath,
    loaded: true,
    exports: {
      contextBridge: {
        exposeInMainWorld(name, api) {
          assert.equal(name, "electron");
          exposedApi = api;
        },
      },
      ipcRenderer: {
        invoke: async (...args) => {
          invokes.push(args);
          return { ok: true };
        },
        send: (...args) => invokes.push(args),
        on: (channel, listener) => listeners.set(channel, listener),
        removeListener: (channel, listener) => {
          if (listeners.get(channel) === listener) listeners.delete(channel);
        },
      },
    },
  };
  // Exercise the native bridge explicitly, even when this test runs on macOS
  // or Linux CI where the preload intentionally omits those methods.
  Object.defineProperty(process, "platform", { value: "win32", configurable: true });
  delete require.cache[preloadPath];

  try {
    require(preloadPath);
  } finally {
    Object.defineProperty(process, "platform", originalPlatform);
    delete require.cache[preloadPath];
    if (originalElectronModule) {
      require.cache[electronModulePath] = originalElectronModule;
    } else {
      delete require.cache[electronModulePath];
    }
  }

  assert.deepEqual(Object.keys(exposedApi).sort(), ["computerUse", "dictation", "island", "notifications", "system", "voicePermissions"]);
  assert.deepEqual(Object.keys(exposedApi.system), ["transcribeOffline"]);
  const audio = new Uint8Array([0, 127, 255]);
  assert.deepEqual(await exposedApi.system.transcribeOffline(audio), { ok: true });
  assert.deepEqual(invokes.pop(), ["desktop:windows:transcribe", audio]);
  assert.deepEqual(Object.keys(exposedApi.island).sort(), ["action", "getActivities", "onActivities", "onBlur", "onComputerTask", "openPath", "setFocus"]);
  assert.deepEqual(Object.keys(exposedApi.voicePermissions).sort(), ["get", "onChange", "openAudioSettings", "openSetup", "selectMicrophone"]);
  assert.deepEqual(Object.keys(exposedApi.computerUse).sort(), ["control", "health", "logout", "onState", "start", "status"]);
  assert.deepEqual(Object.keys(exposedApi.dictation).sort(), [
    "agentNotice",
    "cancelMainSpeech",
    "capturePointerContext",
    "copyText",
    "getMeetingSilent",
    "getShortcut",
    "insertText",
    "launchApp",
    "meetingPromptAction",
    "onActiveChange",
    "onAssistantSpeechCancel",
    "onBusyChange",
    "onHelpRequest",
    "onHistoryOpen",
    "onMariaHold",
    "onMeetingPrompt",
    "onMeetingRecording",
    "onMeetingSilent",
    "onPasteWaiting",
    "onWakeError",
    "onWakePhrase",
    "openLink",
    "openMemory",
    "openRearvy",
    "ready",
    "revealPath",
    "runWorkflow",
    "screenTask",
    "setActive",
    "setBusy",
    "setHelpMode",
    "setMousePassthrough",
    "setNotchVisible",
    "setPointGuide",
    "setPointerGestureActive",
    "setPointerRing",
    "setShapeRegion",
    "startWakeListening",
    "stopWakeListening",
  ]);

  await exposedApi.dictation.setNotchVisible(false);
  assert.deepEqual(invokes.at(-1), ["desktop:dictation:set-notch-visible", false]);

  await exposedApi.dictation.copyText("Buy milk after work.");
  assert.deepEqual(invokes.at(-1), ["desktop:dictation:copy-text", "Buy milk after work."]);

  let islandPayload = null;
  const unsubscribeIsland = exposedApi.island.onActivities((value) => {
    islandPayload = value;
  });
  listeners.get("desktop:island:activities")?.({}, "not-an-array");
  assert.deepEqual(islandPayload, []);
  listeners.get("desktop:island:activities")?.({}, Array.from({ length: 40 }, (_, index) => ({ id: `media:${index}` })));
  assert.equal(islandPayload.length, 16, "the notch never receives an unbounded list");
  unsubscribeIsland();
  assert.equal(listeners.has("desktop:island:activities"), false);

  await exposedApi.island.action(42, "play-pause");
  assert.deepEqual(invokes.at(-1), ["desktop:island:action", { activityId: "42", action: "play-pause" }]);
  await exposedApi.island.setFocus("yes");
  assert.deepEqual(invokes.at(-1), ["desktop:island:set-focus", false], "only a real true takes keyboard focus");

  let active = null;
  const unsubscribe = exposedApi.dictation.onActiveChange((value) => {
    active = value;
  });
  listeners.get("desktop:dictation:active-changed")?.({}, true);
  assert.equal(active, true);
  unsubscribe();
  assert.equal(listeners.has("desktop:dictation:active-changed"), false);

  let pasteWaiting = null;
  const unsubscribePasteWaiting = exposedApi.dictation.onPasteWaiting((value) => {
    pasteWaiting = value;
  });
  listeners.get("desktop:dictation:paste-waiting")?.({}, 1);
  assert.equal(pasteWaiting, true);
  unsubscribePasteWaiting();
  assert.equal(listeners.has("desktop:dictation:paste-waiting"), false);

  let wakeTranscript = null;
  const unsubscribeWake = exposedApi.dictation.onWakePhrase((transcript) => {
    wakeTranscript = transcript;
  });
  listeners.get("desktop:dictation:wake-phrase")?.({}, "Hey Maria");
  assert.equal(wakeTranscript, "Hey Maria");
  unsubscribeWake();
  assert.equal(listeners.has("desktop:dictation:wake-phrase"), false);

  let wakeError = null;
  const unsubscribeWakeError = exposedApi.dictation.onWakeError((message) => {
    wakeError = message;
  });
  listeners.get("desktop:dictation:wake-error")?.({}, "Microphone unavailable");
  assert.equal(wakeError, "Microphone unavailable");
  unsubscribeWakeError();
  assert.equal(listeners.has("desktop:dictation:wake-error"), false);

  void exposedApi.dictation.startWakeListening();
  void exposedApi.dictation.stopWakeListening();
  assert.ok(invokes.some(([channel]) => channel === "desktop:dictation:start-wake-listening"));
  assert.ok(invokes.some(([channel]) => channel === "desktop:dictation:stop-wake-listening"));

  void exposedApi.dictation.setActive(true);
  assert.ok(invokes.some(([channel, value]) => channel === "desktop:dictation:set-active" && value));

  void exposedApi.dictation.cancelMainSpeech();
  assert.ok(invokes.some(([channel]) => channel === "desktop:dictation:cancel-main-speech"));

  void exposedApi.dictation.setShapeRegion({ x: 28, y: 0, width: 464, height: 380 });
  assert.ok(invokes.some(([channel, region]) =>
    channel === "desktop:dictation:set-shape-region" && region.width === 464
  ));
  const notchRegions = [{ x: 33, y: 0, width: 454, height: 70 }, { x: 150, y: 138, width: 220, height: 78 }];
  void exposedApi.dictation.setShapeRegion(notchRegions);
  assert.ok(invokes.some(([channel, regions]) =>
    channel === "desktop:dictation:set-shape-region" && regions === notchRegions
  ), "the bridge forwards separate surfaces without merging the transparent gap");
  void exposedApi.dictation.capturePointerContext();
  void exposedApi.dictation.setPointerGestureActive(true);
  assert.ok(invokes.some(([channel, active]) => channel === "desktop:dictation:pointer-gesture-active" && active === true));
  let permissionState;
  const unsubscribePermissions = exposedApi.voicePermissions.onChange((value) => { permissionState = value; });
  listeners.get("desktop:voice-permissions:changed")({}, { grants: { microphone: false } });
  assert.equal(permissionState.grants.microphone, false);
  unsubscribePermissions();
  assert.equal(listeners.has("desktop:voice-permissions:changed"), false);
  assert.ok(invokes.some(([channel]) => channel === "desktop:dictation:capture-pointer-context"));
  void exposedApi.dictation.setPointerRing(1);
  assert.ok(invokes.some(([channel, visible]) => channel === "desktop:dictation:pointer-ring" && visible === true));
  void exposedApi.dictation.revealPath("C:/Users/me/Documents/x.pdf");
  assert.ok(invokes.some(([channel, target]) => channel === "desktop:dictation:reveal-path" && target.endsWith("x.pdf")));
  void exposedApi.dictation.openLink("https://drive.google.com/file/d/1");
  assert.ok(invokes.some(([channel, url]) => channel === "desktop:dictation:open-link" && url.startsWith("https://")));

  void exposedApi.dictation.openMemory();
  assert.ok(invokes.some(([channel]) => channel === "desktop:dictation:open-memory"));

  let speechCancelCount = 0;
  const unsubscribeSpeechCancel = exposedApi.dictation.onAssistantSpeechCancel(() => {
    speechCancelCount += 1;
  });
  listeners.get("desktop:assistant-voice:cancel")?.({});
  assert.equal(speechCancelCount, 1);
  unsubscribeSpeechCancel();
  assert.equal(listeners.has("desktop:assistant-voice:cancel"), false);

  void exposedApi.dictation.setMousePassthrough(true, false);
  assert.ok(invokes.some(([channel, ignore, expanded]) =>
    channel === "desktop:dictation:set-mouse-passthrough" && ignore && !expanded
  ));
});

for (const platform of ["darwin", "linux"]) test(`dictation preload leaves native wake methods absent on ${platform}`, () => {
  const preloadPath = path.join(__dirname, "dictation-preload.cjs");
  const electronModulePath = require.resolve("electron");
  const originalElectronModule = require.cache[electronModulePath];
  const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform");
  let exposedApi;

  require.cache[electronModulePath] = {
    id: electronModulePath,
    filename: electronModulePath,
    loaded: true,
    exports: {
      contextBridge: { exposeInMainWorld: (_name, api) => { exposedApi = api; } },
      ipcRenderer: { invoke: () => undefined, send: () => undefined },
    },
  };
  Object.defineProperty(process, "platform", { value: platform, configurable: true });
  delete require.cache[preloadPath];

  try {
    require(preloadPath);
    assert.equal(exposedApi.system, undefined);
    assert.equal(exposedApi.dictation.startWakeListening, undefined);
    assert.equal(exposedApi.dictation.stopWakeListening, undefined);
    assert.equal(exposedApi.dictation.onWakePhrase, undefined);
    assert.equal(exposedApi.dictation.onWakeError, undefined);
  } finally {
    Object.defineProperty(process, "platform", originalPlatform);
    delete require.cache[preloadPath];
    if (originalElectronModule) require.cache[electronModulePath] = originalElectronModule;
    else delete require.cache[electronModulePath];
  }
});
