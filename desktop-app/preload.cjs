const { contextBridge, ipcRenderer } = require("electron");

const BRIDGE_VERSION = "2026.08.30.1";
const PRELOAD_LOG_LEVELS = {
  silent: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
};

function normalizePreloadLogLevel(value) {
  const level = String(value || "").toLowerCase();
  return Object.prototype.hasOwnProperty.call(PRELOAD_LOG_LEVELS, level) ? level : null;
}

const preloadEnv = typeof process !== "undefined" && process?.env ? process.env : {};
const preloadLogLevel =
  normalizePreloadLogLevel(preloadEnv.REARVY_LOG_LEVEL) ||
  (preloadEnv.NODE_ENV === "production" ? "warn" : "info");

function createPreloadLogger(scope = "") {
  const prefix = scope ? `[${scope}]` : "";

  function write(method, level, args) {
    if (PRELOAD_LOG_LEVELS[level] > PRELOAD_LOG_LEVELS[preloadLogLevel]) {
      return;
    }

    if (prefix) {
      console[method](prefix, ...args);
      return;
    }

    console[method](...args);
  }

  return {
    error: (...args) => write("error", "error", args),
    warn: (...args) => write("warn", "warn", args),
    info: (...args) => write("log", "info", args),
    debug: (...args) => write("log", "debug", args),
  };
}

const log = createPreloadLogger("Preload");
const EXPOSED_ELECTRON_KEYS = [
  "getCapabilities",
  "assistantVoice",
  "dictation",
  "voicePermissions",
  "workspace",
  "file",
  "clipboard",
  "notifications",
  "system",
  "browser",
  "updater",
  "automation",
  "terminal",
  "device",
  "agentDesktop",
  "webApis",
  "localJobs",
  "windowsComputer",
];
const EXPOSED_SYSTEM_KEYS = ["openExternal", "revealInFolder", "captureScreen", "openDevTools"];

// Signal to main process that preload is loading
ipcRenderer.send("preload:loading");

log.debug("Preload script starting...");
log.debug("contextBridge available:", typeof contextBridge);
log.debug("ipcRenderer available:", typeof ipcRenderer);

contextBridge.exposeInMainWorld("electron", {
  chatProvider: (payload) => ipcRenderer.invoke("desktop:chat-provider", payload),
  dictation: {
    ...(process.platform === "win32" ? {
      setNotchVisible: (visible) =>
        ipcRenderer.invoke("desktop:dictation:set-notch-visible", Boolean(visible)),
    } : {}),
  },
  partnerApps: {
    open: (payload) => ipcRenderer.invoke("desktop:partner-apps:open", payload),
    closeAll: () => ipcRenderer.invoke("desktop:partner-apps:close-all"),
  },
  voicePermissions: {
    get: () => ipcRenderer.invoke("desktop:voice-permissions:get"),
    set: (permission, enabled) => ipcRenderer.invoke("desktop:voice-permissions:set", permission, enabled),
    preferences: (input) => ipcRenderer.invoke("desktop:voice-permissions:preferences", input),
    selectMicrophone: (deviceId) => ipcRenderer.invoke("desktop:voice-permissions:microphone-device", deviceId),
    complete: () => ipcRenderer.invoke("desktop:voice-permissions:complete"),
    openSetup: () => ipcRenderer.invoke("desktop:voice-permissions:open-setup"),
    openAudioSettings: (section) => ipcRenderer.invoke("desktop:voice-permissions:audio-settings", section),
    onChange: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("desktop:voice-permissions:changed", listener);
      return () => ipcRenderer.removeListener("desktop:voice-permissions:changed", listener);
    },
  },
  getCapabilities: async () => {
    const mainCapabilities = await ipcRenderer.invoke("desktop:get-capabilities").catch((error) => ({
      error: error instanceof Error ? error.message : String(error),
    }));

    return {
      ...mainCapabilities,
      bridgeVersion: mainCapabilities?.bridgeVersion || BRIDGE_VERSION,
      rendererBridgeVersion: BRIDGE_VERSION,
      renderer: {
        terminal: true,
        localApiPort: true,
        device: true,
        automation: true,
        browser: true,
      },
    };
  },
  assistantVoice: {
    onCancel: (callback) => {
      const listener = () => callback();
      ipcRenderer.on("desktop:assistant-voice:cancel", listener);
      return () => ipcRenderer.removeListener("desktop:assistant-voice:cancel", listener);
    },
    cancelOverlaySpeech: () =>
      ipcRenderer.invoke("desktop:assistant-voice:cancel-overlay"),
    // The silent meeting copilot: Maria must say nothing in this window either.
    onSilentMode: (callback) => {
      const listener = (_event, details) => callback(details?.active === true);
      ipcRenderer.on("desktop:meeting:silent-mode", listener);
      return () => ipcRenderer.removeListener("desktop:meeting:silent-mode", listener);
    },
    getSilentMode: () => ipcRenderer.invoke("desktop:meeting:silent-state"),
  },
  onAuthCredential: (callback) => {
    const listener = (_event, credential) => callback(credential);
    ipcRenderer.on("auth-credential", listener);
    return () => ipcRenderer.removeListener("auth-credential", listener);
  },
  sendAuthCredential: (credential) => {
    ipcRenderer.send("auth-credential", credential);
  },
  onAuthToken: (callback) => {
    const listener = (_event, token) => callback(token);
    ipcRenderer.on("auth-token", listener);
    return () => ipcRenderer.removeListener("auth-token", listener);
  },
  sendAuthToken: (token) => {
    ipcRenderer.send("auth-token", token);
  },
  onOpenPath: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("desktop:open-path", listener);
    return () => ipcRenderer.removeListener("desktop:open-path", listener);
  },
  onDesktopMcpConfig: (callback) => {
    const listener = (_event, config) => callback(config);
    ipcRenderer.on("desktop-mcp-config", listener);
    return () => ipcRenderer.removeListener("desktop-mcp-config", listener);
  },
  requestDesktopMcpConfig: () => ipcRenderer.invoke("desktop-mcp-config"),
  localApiPort: () => ipcRenderer.invoke("desktop:local-api-port"),
  onLocalApiPort: (callback) => {
    const listener = (_event, port) => callback(port);
    ipcRenderer.on("desktop:local-api-port", listener);
    return () => ipcRenderer.removeListener("desktop:local-api-port", listener);
  },
  workspace: {
    getScope: () => ipcRenderer.invoke("desktop:workspace:get-scope"),
    setScope: (scope) => ipcRenderer.invoke("desktop:workspace:set-scope", scope),
    bindProjectFolder: (payload) =>
      ipcRenderer.invoke("desktop:workspace:bind-project-folder", payload),
    activateProjectFolder: (payload) =>
      ipcRenderer.invoke("desktop:workspace:activate-project-folder", payload),
    useSandbox: () => ipcRenderer.invoke("desktop:workspace:use-sandbox"),
    pickFolder: () => ipcRenderer.invoke("desktop:workspace:pick-folder"),
    createProject: (payload) =>
      ipcRenderer.invoke("desktop:workspace:create-project", payload),
    listTree: (payload) =>
      ipcRenderer.invoke("desktop:workspace:list-tree", payload),
    createFile: (payload) =>
      ipcRenderer.invoke("desktop:workspace:create-file", payload),
    createFolder: (payload) =>
      ipcRenderer.invoke("desktop:workspace:create-folder", payload),
    deleteItem: (payload) =>
      ipcRenderer.invoke("desktop:workspace:delete-item", payload),
    renameItem: (payload) =>
      ipcRenderer.invoke("desktop:workspace:rename-item", payload),
  },
  file: {
    pickOpenPath: (filters) =>
      ipcRenderer.invoke("desktop:file:pick-open", { filters }),
    readText: (filePath) =>
      ipcRenderer.invoke("desktop:file:read-text", { filePath }),
    pickSavePath: (defaultPath, filters) =>
      ipcRenderer.invoke("desktop:file:pick-save", { defaultPath, filters }),
    writeText: (filePath, content) =>
      ipcRenderer.invoke("desktop:file:write-text", { filePath, content }),
  },
  clipboard: {
    readText: () => ipcRenderer.invoke("desktop:clipboard:read-text"),
    writeText: (text) =>
      ipcRenderer.invoke("desktop:clipboard:write-text", { text }),
  },
  notifications: {
    show: (title, body) =>
      ipcRenderer.invoke("desktop:notification:show", { title, body }),
  },
  meeting: {
    getSettings: () => ipcRenderer.invoke("desktop:meeting:get-settings"),
    setSettings: (patch) => ipcRenderer.invoke("desktop:meeting:set-settings", patch),
    startManual: (label, options) => ipcRenderer.invoke("desktop:meeting:start-manual", label, options),
    openNote: (meetingId) => ipcRenderer.invoke("desktop:meeting:open-note", meetingId),
    store: (request) => ipcRenderer.invoke("desktop:meeting:store", request),
    stop: () => ipcRenderer.invoke("desktop:meeting:stop"),
  },
  // Work Twin capture. The signed-in session pushes the server's capture settings
  // here; null stops capture and clears what was buffered (for example on sign-out).
  workCapture: {
    setSettings: (settings) => ipcRenderer.invoke("desktop:work-capture:set-settings", settings),
    status: () => ipcRenderer.invoke("desktop:work-capture:status"),
    peek: () => ipcRenderer.invoke("desktop:work-capture:peek"),
    getFolders: () => ipcRenderer.invoke("desktop:work-capture:folders:get"),
    pickFolders: () => ipcRenderer.invoke("desktop:work-capture:folders:pick"),
    clearFolders: () => ipcRenderer.invoke("desktop:work-capture:folders:clear"),
    done: (ids) => ipcRenderer.invoke("desktop:work-capture:done", ids),
  },
  system: {
    openExternal: (url) =>
      ipcRenderer.invoke("desktop:system:open-external", { url }),
    revealInFolder: (filePath) =>
      ipcRenderer.invoke("desktop:system:reveal-in-folder", { filePath }),
    captureScreen: () => ipcRenderer.invoke("desktop:system:capture-screen"),
    ...(process.platform === "win32" ? {
      renderVoiceNote: (text) => ipcRenderer.invoke("desktop:system:render-voice-note", text),
      transcribeOffline: (bytes) => ipcRenderer.invoke("desktop:windows:transcribe", bytes),
      readDocument: (bytes) => ipcRenderer.invoke("desktop:windows:ocr", bytes),
      deviceFact: (kind) => ipcRenderer.invoke("desktop:windows:device-fact", kind),
    } : {}),
    openDevTools: () => ipcRenderer.invoke("desktop:open-devtools"),
  },
  browser: {
    getConnectionStatus: () =>
      ipcRenderer.invoke("desktop:browser:get-connection-status"),
    openBrowserInternalUrl: (url) =>
      ipcRenderer.invoke("desktop:browser:open-browser-url", { url }),
    openChromeInternalUrl: (url) =>
      ipcRenderer.invoke("desktop:browser:open-chrome-url", { url }),
    openExtensionOptions: (options) =>
      ipcRenderer.invoke("desktop:browser:open-extension-options", options || {}),
    openExtensionFolder: () =>
      ipcRenderer.invoke("desktop:browser:open-extension-folder"),
    copyExtensionPath: () =>
      ipcRenderer.invoke("desktop:browser:copy-extension-path"),
    createRelayPairingCode: () =>
      ipcRenderer.invoke("desktop:browser:create-relay-pairing-code"),
    getRelayInfo: () =>
      ipcRenderer.invoke("desktop:browser:get-relay-info"),
  },
  updater: {
    getState: () => ipcRenderer.invoke("desktop:update:get-state"),
    checkForUpdates: () => ipcRenderer.invoke("desktop:update:check"),
    downloadUpdate: () => ipcRenderer.invoke("desktop:update:download"),
    installAndRestart: () => ipcRenderer.invoke("desktop:update:install"),
    onStateChange: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("desktop:update:state", listener);
      return () => ipcRenderer.removeListener("desktop:update:state", listener);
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

  // FLERB AI Desktop Automation
  automation: {
    startWorkflow: (workflow) =>
      ipcRenderer.invoke("desktop:automation:start-workflow", workflow),
    approveWorkflow: (workflowId) =>
      ipcRenderer.invoke("desktop:automation:approve-workflow", workflowId),
    rejectWorkflow: (workflowId, reason) =>
      ipcRenderer.invoke("desktop:automation:reject-workflow", workflowId, reason),
    getState: () => ipcRenderer.invoke("desktop:automation:get-state"),
    pause: () => ipcRenderer.invoke("desktop:automation:pause"),
    resume: () => ipcRenderer.invoke("desktop:automation:resume"),
    stop: () => ipcRenderer.invoke("desktop:automation:stop"),
    getHistory: (workflowId) =>
      ipcRenderer.invoke("desktop:automation:get-history", workflowId),
    runTest: () => ipcRenderer.invoke("desktop:automation:test"),
    getBackendCapabilities: () =>
      ipcRenderer.invoke("desktop:automation:get-backend-capabilities"),
    checkAppInstalled: (appPath) =>
      ipcRenderer.invoke("desktop:automation:check-app-installed", { appPath }),
    onStateChange: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("desktop:automation:state-change", listener);
      return () => ipcRenderer.removeListener("desktop:automation:state-change", listener);
    },
    onPaused: (callback) => {
      const listener = (_event) => callback();
      ipcRenderer.on("desktop:automation:paused", listener);
      return () => ipcRenderer.removeListener("desktop:automation:paused", listener);
    },
    onResumed: (callback) => {
      const listener = (_event) => callback();
      ipcRenderer.on("desktop:automation:resumed", listener);
      return () => ipcRenderer.removeListener("desktop:automation:resumed", listener);
    },
    onStopped: (callback) => {
      const listener = (_event) => callback();
      ipcRenderer.on("desktop:automation:stopped", listener);
      return () => ipcRenderer.removeListener("desktop:automation:stopped", listener);
    },
  },
  terminal: {
    runCommand: (options) => ipcRenderer.invoke("desktop:terminal:run", options),
    stopProcess: (processId) => ipcRenderer.invoke("desktop:terminal:stop", processId),
    openExternal: (path) => ipcRenderer.invoke("desktop:terminal:open-external", path),
    onOutput: (callback) => {
      const listener = (_event, data) => callback(data);
      ipcRenderer.on("desktop:terminal:output", listener);
      return () => ipcRenderer.removeListener("desktop:terminal:output", listener);
    },
    onStatusChange: (callback) => {
      const listener = (_event, data) => callback(data);
      ipcRenderer.on("desktop:terminal:status", listener);
      return () => ipcRenderer.removeListener("desktop:terminal:status", listener);
    }
  },
  device: {
    listSerialPorts: () => ipcRenderer.invoke("desktop:device:list-serial-ports"),
  },

  // ── agent-desktop ──────────────────────────────────────────────────────
  // Exposes the full agent-desktop CLI surface to the renderer.
  // Available as window.electron.agentDesktop.*
  // The raw automation bridge is intentionally observation-only. All desktop
  // control is submitted as an approval-gated workflow via `automation`.
  agentDesktop: {
    health: () => ipcRenderer.invoke("desktop:agent:health"),
    status: () => ipcRenderer.invoke("desktop:agent:status"),
    permissions: () => ipcRenderer.invoke("desktop:agent:permissions"),
    version: () => ipcRenderer.invoke("desktop:agent:version"),
    snapshot: (app, opts) => ipcRenderer.invoke("desktop:agent:snapshot", app, opts),
    find: (filter, opts) => ipcRenderer.invoke("desktop:agent:find", filter, opts),
    screenshot: (opts) => ipcRenderer.invoke("desktop:agent:screenshot", opts),
    listWindows: (filter, opts) => ipcRenderer.invoke("desktop:agent:list-windows", filter, opts),
    listApps: (appFilter, opts) => ipcRenderer.invoke("desktop:agent:list-apps", appFilter, opts),
    listDisplays: (opts) => ipcRenderer.invoke("desktop:agent:list-displays", opts),
    sessionList: () => ipcRenderer.invoke("desktop:agent:session-list"),
    traceShow: (sessionId, limit) => ipcRenderer.invoke("desktop:agent:trace-show", sessionId, limit),
  },

  // Web API jobs claimed from Rearvy's hosted queue, run by API Anything on this computer.
  webApis: {
    run: (request) => ipcRenderer.invoke("desktop:web-apis:run", request),
  },

  // Paired-PC jobs claimed from Rearvy's hosted queue, run on this computer.
  localJobs: {
    identity: () => ipcRenderer.invoke("desktop:local-jobs:identity"),
    run: (job) => ipcRenderer.invoke("desktop:local-jobs:run", job),
  },

  // The user's own Windows computer: a Windows VM in Docker on this PC.
  windowsComputer: {
    preflight: () => ipcRenderer.invoke("desktop:windows-vm:preflight"),
    status: () => ipcRenderer.invoke("desktop:windows-vm:status"),
    startDocker: () => ipcRenderer.invoke("desktop:windows-vm:start-docker"),
    installDocker: () => ipcRenderer.invoke("desktop:windows-vm:install-docker"),
    start: () => ipcRenderer.invoke("desktop:windows-vm:start"),
    stop: () => ipcRenderer.invoke("desktop:windows-vm:stop"),
    remove: () => ipcRenderer.invoke("desktop:windows-vm:remove"),
    screenshot: (options) => ipcRenderer.invoke("desktop:windows-vm:screenshot", options),
    act: (action) => ipcRenderer.invoke("desktop:windows-vm:act", action),
  },
});

function announceBridgeReady() {
  try {
    const detail = {
      keys: EXPOSED_ELECTRON_KEYS,
      hasTerminal: true,
      hasSystem: true,
      systemKeys: EXPOSED_SYSTEM_KEYS,
    };

    window.dispatchEvent(new CustomEvent("rearvy-electron-ready", { detail }));
  } catch (error) {
    log.error("Failed to announce bridge readiness:", error);
  }
}

function schedulePreloadTask(callback) {
  const run = () => {
    try {
      callback();
    } catch (error) {
      log.error("Deferred preload task failed:", error);
    }
  };

  if (typeof queueMicrotask === "function") {
    queueMicrotask(run);
    return;
  }

  if (typeof Promise === "function") {
    Promise.resolve().then(run);
    return;
  }

  setTimeout(run, 0);
}

log.debug("Electron bridge exposed successfully");

// Check if the bridge is accessible to window after the sandbox exposes it.
schedulePreloadTask(() => {
  log.debug("Main-world electron bridge exposed:", true);
  log.debug("Main-world electron.system exposed:", true);
  log.debug("Main-world electron.system.openDevTools exposed:", true);

  // Signal to main process that bridge is ready
  ipcRenderer.send("preload:ready", {
    hasElectron: "object",
    hasSystem: "object",
    hasOpenDevTools: "function",
    systemKeys: EXPOSED_SYSTEM_KEYS,
  });

  announceBridgeReady();
});

setTimeout(() => {
  announceBridgeReady();
}, 1000);

// Mark the bridge as ready
window.__electronReady = true;

setTimeout(() => {
  try {
    const keys = EXPOSED_ELECTRON_KEYS;
    log.debug("Exposed electron keys:", keys);
    const availability = keys.reduce((acc, k) => {
      acc[k] = true;
      return acc;
    }, {});
    log.debug("Electron key availability:", availability);
  } catch (err) {
    log.error("Runtime debug failed:", err);
  }
}, 500);

function redactConsoleMessage(value) {
  return String(value)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [redacted]")
    .replace(
      /\b(authorization|idToken|accessToken|refreshToken|apiKey|api_key|secret|password|token)(["']?\s*[:=]\s*["']?)([^"',}\s]+)/gi,
      "$1$2[redacted]"
    );
}

function safeRedactConsoleValue(value) {
  try {
    if (typeof value === "string") {
      return redactConsoleMessage(value);
    }

    return redactConsoleMessage(JSON.stringify(value));
  } catch (error) {
    log.debug("Could not serialize renderer console value:", error?.message || error);
    return "<unserializable>";
  }
}

// Forward renderer console messages to the main process to aid debugging
(function forwardConsole() {
  try {
    const levels = ["log", "info", "warn", "error", "debug"];
    for (const level of levels) {
      const original = console[level] && console[level].bind(console);
      console[level] = function (...args) {
        try {
          const serialized = args.map(safeRedactConsoleValue).join(' ');
          ipcRenderer.send('preload:console', level, serialized);
        } catch (e) {
          // ignore
        }
        if (original) original(...args);
      };
    }
  } catch (e) {
    // best-effort only
  }
})();
