"use strict";

const { contextBridge, ipcRenderer } = require("electron");

// Compatibility for older Windows docks. Start reports detection is disabled;
// stop is a no-op. Current docks never use wake listeners on any platform.
const nativeWakeBridge = process.platform === "win32" ? {
  startWakeListening: () => ipcRenderer.invoke("desktop:dictation:start-wake-listening"),
  stopWakeListening: () => ipcRenderer.invoke("desktop:dictation:stop-wake-listening"),
  onWakePhrase: (callback) => {
    const listener = (_event, transcript) => callback(String(transcript));
    ipcRenderer.on("desktop:dictation:wake-phrase", listener);
    return () => ipcRenderer.removeListener("desktop:dictation:wake-phrase", listener);
  },
  onWakeError: (callback) => {
    const listener = (_event, message) => callback(String(message));
    ipcRenderer.on("desktop:dictation:wake-error", listener);
    return () => ipcRenderer.removeListener("desktop:dictation:wake-error", listener);
  },
} : {};

contextBridge.exposeInMainWorld("electron", {
  ...(process.platform === "win32" ? {
    system: { transcribeOffline: (bytes) => ipcRenderer.invoke("desktop:windows:transcribe", bytes) },
  } : {}),
  voicePermissions: {
    get: () => ipcRenderer.invoke("desktop:voice-permissions:get"),
    selectMicrophone: (deviceId) => ipcRenderer.invoke("desktop:voice-permissions:microphone-device", deviceId),
    openSetup: () => ipcRenderer.invoke("desktop:voice-permissions:open-setup"),
    openAudioSettings: (section) => ipcRenderer.invoke("desktop:voice-permissions:audio-settings", section),
    onChange: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("desktop:voice-permissions:changed", listener);
      return () => ipcRenderer.removeListener("desktop:voice-permissions:changed", listener);
    },
  },
  computerUse: {
    health: () => ipcRenderer.invoke("desktop:computer-use:health"),
    start: (input) => ipcRenderer.invoke("desktop:computer-use:start", input),
    status: (input) => ipcRenderer.invoke("desktop:computer-use:status", input),
    control: (input) => ipcRenderer.invoke("desktop:computer-use:control", input),
    logout: () => ipcRenderer.invoke("desktop:computer-use:logout"),
    onState: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("desktop:computer-use:state", listener);
      return () => ipcRenderer.removeListener("desktop:computer-use:state", listener);
    },
  },
  dictation: {
    ...(process.platform === "win32" ? {
      setNotchVisible: (visible) =>
        ipcRenderer.invoke("desktop:dictation:set-notch-visible", Boolean(visible)),
    } : {}),
    setPointerGestureActive: (active) => ipcRenderer.invoke("desktop:dictation:pointer-gesture-active", active),
    getShortcut: () => ipcRenderer.invoke("desktop:dictation:get-shortcut"),
    ...nativeWakeBridge,
    setActive: (active) =>
      ipcRenderer.invoke("desktop:dictation:set-active", Boolean(active)),
    setBusy: (busy) =>
      ipcRenderer.invoke("desktop:dictation:set-busy", Boolean(busy)),
    setMousePassthrough: (ignore, expanded) =>
      ipcRenderer.invoke(
        "desktop:dictation:set-mouse-passthrough",
        Boolean(ignore),
        Boolean(expanded)
      ),
    setShapeRegion: (region) =>
      ipcRenderer.invoke("desktop:dictation:set-shape-region", region),
    capturePointerContext: () => ipcRenderer.invoke("desktop:dictation:capture-pointer-context"),
    setPointerRing: (visible) =>
      ipcRenderer.invoke("desktop:dictation:pointer-ring", Boolean(visible)),
    onMariaHold: (callback) => {
      const phases = ["start", "stop", "cancel"];
      const listener = (_event, details) =>
        callback({ phase: phases.includes(details?.phase) ? details.phase : "cancel", drew: details?.drew === true });
      ipcRenderer.on("desktop:maria:hold", listener);
      return () => ipcRenderer.removeListener("desktop:maria:hold", listener);
    },
    setHelpMode: (request) =>
      ipcRenderer.invoke("desktop:help:set-mode", {
        action: request && request.action === "off" ? "off" : "watch",
        app: request && typeof request.app === "string" ? request.app.slice(0, 60) : undefined,
      }),
    onHelpRequest: (callback) => {
      const listener = (_event, details) => callback({ app: typeof details?.app === "string" ? details.app.slice(0, 40) : "" });
      ipcRenderer.on("desktop:help:ask", listener);
      return () => ipcRenderer.removeListener("desktop:help:ask", listener);
    },
    setPointGuide: (targets, options) =>
      ipcRenderer.invoke(
        "desktop:dictation:point-guide",
        Array.isArray(targets) ? targets.slice(0, 6) : null,
        options && (options.space === "dock-window" || options.space === "diagram") ? { space: options.space, ...(options.backdrop === true ? { backdrop: true } : {}) } : undefined
      ),
    launchApp: (action) => ipcRenderer.invoke("desktop:dictation:launch-app", action && typeof action === "object" ? { type: action.type, appPath: action.appPath, args: action.args, fallbackUrl: action.fallbackUrl, target: action.target } : null),
    agentNotice: (notice) => ipcRenderer.invoke("desktop:dictation:agent-notice", notice && typeof notice === "object" ? { agent: notice.agent, state: notice.state, detail: notice.detail } : null),
    screenTask: (text, uid) => ipcRenderer.invoke("desktop:dictation:screen-task", text, uid),
    runWorkflow: (workflow) => ipcRenderer.invoke("desktop:dictation:run-workflow", workflow && typeof workflow === "object" ? workflow : null),
    revealPath: (targetPath) => ipcRenderer.invoke("desktop:dictation:reveal-path", targetPath),
    openLink: (url) => ipcRenderer.invoke("desktop:dictation:open-link", url),
    insertText: (text) => ipcRenderer.invoke("desktop:dictation:insert-text", text),
    copyText: (text) => ipcRenderer.invoke("desktop:dictation:copy-text", text),
    openRearvy: (chatId) => ipcRenderer.invoke("desktop:dictation:open-rearvy", chatId),
    cancelMainSpeech: () => ipcRenderer.invoke("desktop:dictation:cancel-main-speech"),
    openMemory: () => ipcRenderer.invoke("desktop:dictation:open-memory"),
    onAssistantSpeechCancel: (callback) => {
      const listener = () => callback();
      ipcRenderer.on("desktop:assistant-voice:cancel", listener);
      return () => ipcRenderer.removeListener("desktop:assistant-voice:cancel", listener);
    },
    onActiveChange: (callback) => {
      const listener = (_event, active) => callback(Boolean(active));
      ipcRenderer.on("desktop:dictation:active-changed", listener);
      return () => ipcRenderer.removeListener("desktop:dictation:active-changed", listener);
    },
    onBusyChange: (callback) => {
      const listener = (_event, busy) => callback(Boolean(busy));
      ipcRenderer.on("desktop:dictation:busy-changed", listener);
      return () => ipcRenderer.removeListener("desktop:dictation:busy-changed", listener);
    },
    onPasteWaiting: (callback) => {
      const listener = (_event, waiting) => callback(Boolean(waiting));
      ipcRenderer.on("desktop:dictation:paste-waiting", listener);
      return () => ipcRenderer.removeListener("desktop:dictation:paste-waiting", listener);
    },
    onHistoryOpen: (callback) => {
      const listener = (_event, details) => callback({ action: details && details.action === "open" ? "open" : "toggle" });
      ipcRenderer.on("desktop:maria:history", listener);
      return () => ipcRenderer.removeListener("desktop:maria:history", listener);
    },
    onMeetingPrompt: (callback) => {
      const listener = (_event, payload) => {
        const app = typeof payload?.app === "string" ? payload.app.slice(0, 80) : null;
        callback(app);
      };
      ipcRenderer.on("desktop:meeting:notch-prompt", listener);
      return () => ipcRenderer.removeListener("desktop:meeting:notch-prompt", listener);
    },
    getMeetingSilent: () => ipcRenderer.invoke("desktop:meeting:silent-state"),
    onMeetingSilent: (callback) => {
      const listener = (_event, payload) => callback(payload?.active === true);
      ipcRenderer.on("desktop:meeting:silent-mode", listener);
      return () => ipcRenderer.removeListener("desktop:meeting:silent-mode", listener);
    },
    onMeetingRecording: (callback) => {
      const states = ["starting", "recording", "reconnecting", "stopping", "stopped", "failed"];
      const listener = (_event, payload) => {
        if (!payload || typeof payload !== "object" || !states.includes(payload.state)) {
          callback(null);
          return;
        }
        callback({
          state: payload.state,
          app: typeof payload.app === "string" ? payload.app.slice(0, 80) : "Meeting",
          elapsedMs: Number.isFinite(payload.elapsedMs) ? payload.elapsedMs : 0,
          level: Number.isFinite(payload.level) ? Math.min(1, Math.max(0, payload.level)) : 0,
          detail: typeof payload.detail === "string" ? payload.detail.slice(0, 120) : null,
        });
      };
      ipcRenderer.on("desktop:meeting:notch-recording", listener);
      return () => ipcRenderer.removeListener("desktop:meeting:notch-recording", listener);
    },
    meetingPromptAction: (action) =>
      ipcRenderer.invoke(
        "desktop:meeting:notch-action",
        ["start", "start-copilot", "snooze", "stop", "open"].includes(action) ? action : "dismiss"
      ),
    ready: () => ipcRenderer.send("desktop:dictation:renderer-ready"),
  },
  notifications: {
    show: (title, body) => ipcRenderer.invoke("desktop:notification:show", { title, body }),
  },
  // Native activities for the live activity island (media, battery, Rearvy updates).
  // The main process validates what it sends and the notch validates it again.
  island: {
    getActivities: () => ipcRenderer.invoke("desktop:island:get-activities"),
    onActivities: (callback) => {
      const listener = (_event, payload) => callback(Array.isArray(payload) ? payload.slice(0, 16) : []);
      ipcRenderer.on("desktop:island:activities", listener);
      return () => ipcRenderer.removeListener("desktop:island:activities", listener);
    },
    action: (activityId, action) =>
      ipcRenderer.invoke("desktop:island:action", { activityId: String(activityId), action: String(action) }),
    onComputerTask: (callback) => {
      const listener = (_event, state) => callback(state && typeof state === "object" ? state : null);
      ipcRenderer.on("desktop:computer-use:island-state", listener);
      return () => ipcRenderer.removeListener("desktop:computer-use:island-state", listener);
    },
    openPath: (target) => ipcRenderer.invoke("desktop:island:open-path", String(target)),
    setFocus: (focused) => ipcRenderer.invoke("desktop:island:set-focus", focused === true),
    onBlur: (callback) => {
      const listener = () => callback();
      ipcRenderer.on("desktop:island:blur", listener);
      return () => ipcRenderer.removeListener("desktop:island:blur", listener);
    },
  },
});
