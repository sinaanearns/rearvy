const { createLogger } = require("./lib/logger.cjs");

const log = createLogger("");

log.info("[Rearvy] Starting main process...");

const {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  Menu,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  Notification,
  powerMonitor,
  protocol,
  shell,
  systemPreferences,
  Tray,
  screen,
} = require("electron");
log.info("[Rearvy] Electron imports successful");

const path = require("node:path");
const fs = require("fs/promises");
const { execFile } = require("node:child_process");
const { buildDirectoryTree } = require("./lib/workspace-tree.cjs");
const { isAppBlobUrl } = require("./lib/app-blob-url.cjs");
const {
  DEFAULT_WORKSPACE_SCOPE,
  assertPathInsideScope,
  loadWorkspaceScope,
  normalizeWorkspaceScope,
  saveWorkspaceScope,
} = require("./lib/workspace-scope.cjs");
const {
  findProjectWorkspaceBinding,
  loadProjectWorkspaceBindings,
  saveProjectWorkspaceBinding,
} = require("./lib/project-workspace-bindings.cjs");
const { startLocalServer, stopLocalServer } = require("./local-server.cjs");
const {
  startBrowserRelayServer,
  stopBrowserRelayServer,
  getConnectionStatus: getBrowserConnectionStatus,
  createPairingCode: createBrowserRelayPairingCode,
  openBrowserInternalUrl,
  openChromeInternalUrl,
  openExtensionOptionsPage,
  openExtensionFolder,
  copyExtensionPath,
  getRelayInfo,
} = require("./lib/browser-relay.cjs");
const { initializeAutomation, setupAutomationIPC, cleanupAutomation, getExecutor } = require("./automation-integration.cjs");
const { setupComputerUseIPC } = require("./lib/computer-use-ipc.cjs");
const { setupTerminalIPC } = require("./executor/terminal-service.cjs");
const { setupAgentDesktopIPC } = require("./lib/agent-desktop-ipc.cjs");
const { createPartnerWorkspaceLauncher } = require("./lib/partner-workspace.cjs");
const { setupWebApiIPC } = require("./lib/web-api-runner.cjs");
const { LocalJobRunner, setupLocalJobIPC } = require("./lib/local-job-runner.cjs");
const { setupWindowsComputerIPC } = require("./lib/windows-computer-ipc.cjs");
const { pasteDictationText } = require("./lib/dictation-paste.cjs");
const { createMeetingNotetaker } = require("./lib/meeting-notetaker.cjs");
const { createWindowsVoiceNoteRenderer } = require("./lib/windows-voice-note.cjs");
const { createWorkCaptureStore } = require("./lib/work-capture-store.cjs");
const { createWorkTimeline, spawnForegroundProbe } = require("./lib/work-timeline.cjs");
const { createWorkFileWatcher } = require("./lib/work-files.cjs");
const { cleanWorkCaptureSettings } = require("./lib/work-capture-settings.cjs");
const {
  createDictationShortcutController,
  createModifierReleaseTracker,
} = require("./lib/dictation-shortcut.cjs");
const {
  DICTATION_DOCK_HEIGHT,
  DICTATION_DOCK_WIDTH,
  applyDictationWindowMouseMode,
  normalizeDictationRegions,
} = require("./lib/dictation-window-shape.cjs");
const { captureGestureContext } = require("./lib/pointer-gesture-context.cjs");
const { createPointerGestureTracker, createPointerGestureTrail } = require("./lib/pointer-gesture.cjs");
const { createPointerRing } = require("./lib/pointer-ring.cjs");
const { createAgentCursor } = require("./lib/agent-cursor.cjs");
const { isSafeLaunchStep, normalizeWorkflow: normalizeDesktopWorkflow } = require("./lib/workflow-executor.cjs");
const { createAgentEvents, buildAgentActivity } = require("./lib/agent-events.cjs");
const { createPointerGuide } = require("./lib/pointer-guide.cjs");
const { createAskShortcutController } = require("./lib/ask-shortcut.cjs");
const { createHelpStore, createHelpWatcher, cleanLabel: cleanHelpLabel, normalizeApp: normalizeHelpApp } = require("./lib/help-mode.cjs");
const { getOpenableUrl, getRevealablePath } = require("./lib/reveal-path.cjs");
const { createVoicePermissionStore, desktopSetupLaunchUrl } = require("./lib/voice-permissions.cjs");
const { registerVoicePermissionIPC } = require("./lib/voice-permissions-ipc.cjs");
const {
  applyDesktopContentSecurityPolicy,
} = require("./lib/content-security-policy.cjs");

const { listSerialPorts } = require("./lib/serial-ports.cjs");
const { startLocalWebsiteRuntime, stopLocalWebsiteRuntime, waitForUrl } = require("./lib/website-runtime.cjs");
const { registerGlobalWindowShortcuts } = require("./lib/window-lifecycle.cjs");
const { isLoopbackHttpOrigin, parseUrl } = require("./lib/local-origin.cjs");
const {
  applyBackgroundWebsiteFallback,
  websiteStartupPolicy,
  isDockOnlyLaunch,
  registerWindowsDockStartup,
  shouldOpenMainWindowForSecondInstance,
} = require("./lib/dock-startup.cjs");
const { createIslandHub, isIslandAppPath } = require("./lib/island-hub.cjs");
const { createMediaBridge } = require("./lib/media-bridge.cjs");
const { createPowerBridge } = require("./lib/power-bridge.cjs");
const { createUpdateActivityPublisher } = require("./lib/update-activity.cjs");

log.info("[Rearvy] All imports successful");

// Global error handlers
process.on("uncaughtException", (error) => {
  log.error("[Rearvy] Uncaught exception:", error?.stack || error);
});

process.on("unhandledRejection", (reason, promise) => {
  log.error("[Rearvy] Unhandled rejection at:", promise, "reason:", reason?.stack || reason);
});

const APP_ID = "com.rearvy.desktop";
const START_PATH = process.env.REARVY_DESKTOP_START_PATH || "/login";
const DEFAULT_DEV_URL = `http://localhost:3000${START_PATH}`;
const APP_PROTOCOL = "rearvy";
const APP_PROTOCOL_HOST = "app";
const DEFAULT_PACKAGED_WEB_PORT = Number(process.env.REARVY_DESKTOP_WEB_PORT || 3010);
const DEFAULT_PACKAGED_APP_URL = `http://127.0.0.1:${DEFAULT_PACKAGED_WEB_PORT}${START_PATH}`;
const DESKTOP_AUTO_START_WEBSITE = process.env.REARVY_DESKTOP_AUTO_START_WEBSITE !== "0";
const DESKTOP_CONFIG_FILENAME = "claude_desktop_config.json";
const MAX_TEXT_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const BRIDGE_VERSION = "2026.08.29.1";
const LOCAL_API_PORT_WAIT_MS = 5000;
const UPDATE_UNAVAILABLE_REASON =
  "Desktop auto-updates are unavailable for this build. Install updates manually from the Rearvy download page.";
const EMERGENCY_STOP_SHORTCUT = process.env.REARVY_EMERGENCY_STOP_SHORTCUT || "CommandOrControl+Alt+Shift+S";
const DICTATION_SHORTCUT_LABEL =
  process.platform === "darwin" ? "Control + Command" : "Ctrl + Win";
// Dictation waits for the user to let go of modifier keys before pasting.
const DICTATION_PASTE_KEY_RELEASE_TIMEOUT_MS = 15_000;
// Closing the main Rearvy window closes the desktop session.
const CLOSE_TO_BACKGROUND = false;
const DESKTOP_PERMISSION_NAMES = ["media", "microphone", "display-capture", "usb", "hid", "serial", "bluetooth"];
const ENABLE_WEB_DEVICE_APIS = /^(1|true|yes)$/i.test(process.env.REARVY_ENABLE_WEB_DEVICE_APIS || "");
const RELAX_EMBED_HEADERS = /^(1|true|yes)$/i.test(process.env.REARVY_RELAX_EMBED_HEADERS || "");
const WEB_DEVICE_BLINK_FEATURES = "WebUSB,WebSerial,WebBluetooth";
const DESKTOP_WORKSPACE_SCOPE_FILENAME = "workspace-scope.json";
const DESKTOP_PROJECT_WORKSPACE_BINDINGS_FILENAME = "project-workspace-bindings.json";
const DESKTOP_SANDBOX_FOLDER_NAME = "Rearvy Sandbox";

const { ScreenTask } = require("./lib/screen-task.cjs");
const screenTask = new ScreenTask();
let desktopWorkspaceScope = { ...DEFAULT_WORKSPACE_SCOPE };
let voicePermissionStore = null;
// The live activity island: native sources publish into the hub, the dock draws them.
let islandHub = null;
let agentEvents = null;
// The silent meeting copilot: while true Maria says nothing anywhere. Kept as state so a window that loads late learns it.
let meetingSilentActive = false;
let mediaBridge = null;
let powerBridge = null;
let publishUpdateActivity = null;
let islandFocused = false;
let islandFocusedAt = 0;
const ISLAND_BLUR_GRACE_MS = 400;
let voiceGestureTracker = null;
let voiceGestureTrail = null;

function allowsVoicePermission(permission) {
  return voicePermissionStore?.allows(permission) === true;
}

function allowsMediaPermission(permission, details) {
  if (permission === "display-capture") return allowsVoicePermission("screenContext");
  if (permission === "microphone" || (permission === "media" &&
      (!details?.mediaTypes?.length || details.mediaTypes.includes("audio")))) {
    return allowsVoicePermission("microphone");
  }
  return true;
}

function ignoreExpectedElectronError(context, error) {
  log.debug(`[Rearvy] Ignored expected Electron error while ${context}:`, error?.message || error);
}

function ignoreExpectedInputError(error) {
  void error;
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_PROTOCOL,
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
    },
  },
]);

function isSafeOpenExternalUrl(target) {
  try {
    const parsed = new URL(target);
    return ["http:", "https:", "mailto:", "tel:"].includes(parsed.protocol);
  } catch (error) {
    ignoreExpectedInputError(error);
    return false;
  }
}

function assertDesktopPathAllowed(targetPath) {
  assertPathInsideScope(targetPath, desktopWorkspaceScope);
}

function setDesktopWorkspaceScope(nextScope) {
  screenTask.stop();
  desktopWorkspaceScope = normalizeWorkspaceScope(nextScope);
  return desktopWorkspaceScope;
}

function getDesktopWorkspaceScopeFilePath() {
  return path.join(app.getPath("userData"), DESKTOP_WORKSPACE_SCOPE_FILENAME);
}

function getDesktopProjectWorkspaceBindingsFilePath() {
  return path.join(
    app.getPath("userData"),
    DESKTOP_PROJECT_WORKSPACE_BINDINGS_FILENAME,
  );
}

async function persistDesktopWorkspaceScope(nextScope) {
  const normalizedScope = normalizeWorkspaceScope(nextScope);
  await saveWorkspaceScope(getDesktopWorkspaceScopeFilePath(), normalizedScope);
  return setDesktopWorkspaceScope(normalizedScope);
}

async function bindDesktopProjectWorkspace(payload) {
  const { binding } = await saveProjectWorkspaceBinding(
    getDesktopProjectWorkspaceBindingsFilePath(),
    payload,
  );
  const scope = await persistDesktopWorkspaceScope({
    mode: "folder",
    path: binding.path,
  });

  return {
    status: "activated",
    projectId: binding.projectId,
    scope,
  };
}

async function activateDesktopProjectWorkspace(payload) {
  const bindings = await loadProjectWorkspaceBindings(
    getDesktopProjectWorkspaceBindingsFilePath(),
  );
  const binding = findProjectWorkspaceBinding(
    bindings,
    payload?.userId,
    payload?.projectId,
  );

  if (!binding) {
    const scope = await persistDesktopWorkspaceScope(DEFAULT_WORKSPACE_SCOPE);
    return {
      status: "unbound",
      projectId: typeof payload?.projectId === "string" ? payload.projectId.trim() : "",
      scope,
    };
  }

  try {
    const scope = await persistDesktopWorkspaceScope({
      mode: "folder",
      path: binding.path,
    });
    return {
      status: "activated",
      projectId: binding.projectId,
      scope,
    };
  } catch (error) {
    log.warn("[Rearvy] A Project workspace binding is no longer available:", error?.message || error);
    const scope = await persistDesktopWorkspaceScope(DEFAULT_WORKSPACE_SCOPE);
    return {
      status: "unavailable",
      projectId: binding.projectId,
      scope,
    };
  }
}

function getDesktopSandboxPath() {
  return path.join(app.getPath("documents"), DESKTOP_SANDBOX_FOLDER_NAME);
}

async function useDesktopSandboxScope() {
  const sandboxPath = getDesktopSandboxPath();
  await fs.mkdir(sandboxPath, { recursive: true });
  return await persistDesktopWorkspaceScope({ mode: "folder", path: sandboxPath });
}

async function readDesktopConfig() {
  const configPath = path.join(app.getPath("home"), DESKTOP_CONFIG_FILENAME);

  try {
    const raw = await fs.readFile(configPath, "utf8");
    const parsed = JSON.parse(raw);

    if (!parsed || typeof parsed !== "object") {
      return null;
    }

    const servers = Array.isArray(parsed.mcp_servers)
      ? parsed.mcp_servers
      : Array.isArray(parsed.servers)
      ? parsed.servers
      : [];

    if (!servers.length) {
      return null;
    }

    return { mcp_servers: servers };
  } catch (error) {
    if (error && error.code !== "ENOENT") {
      log.error("Failed to read desktop MCP config:", error);
    }
    return null;
  }
}

// Register custom protocol
app.name = "Rearvy";
if (process.defaultApp) {
  if (process.argv.length >= 2) {
    app.setAsDefaultProtocolClient("rearvy", process.execPath, [
      path.resolve(process.argv[1]),
    ]);
  }
} else {
  app.setAsDefaultProtocolClient("rearvy");
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  log.info("[Rearvy] Another Rearvy desktop instance is already running; exiting this instance.");
  app.quit();
  process.exit(0);
} else {
  app.on("second-instance", (event, commandLine) => {
    // Handle deep link from second instance
    const url = commandLine.find((arg) => typeof arg === "string" && arg.startsWith("rearvy://"));
    const openPathPayload = findOpenPathFromCommandLine(commandLine);
    if (shouldOpenMainWindowForSecondInstance(commandLine, Boolean(url || openPathPayload))) {
      requestMainWindow();
    }
    if (url) {
      handleProtocolUrl(url);
    }
    if (openPathPayload) {
      openTerminalForPath(openPathPayload);
    }
  });
}

let mainWindow = null;
let lastMainFrameLoadFailedUrl = null;
let backgroundTray = null;
let dictationWindow = null;
let dictationWindowVisible = process.platform !== "win32";
// The part of the dock window the notch currently covers, reported by the
// renderer, and the last passthrough mode so a size change can be re-applied.
let dictationShapeRegion = null;
let dictationMouseMode = { ignore: true, expanded: false };
let pointerRing = null;
let pointerGuide = null;
// Maria's own cursor while she operates the computer; created lazily and gone shortly after her last move.
const agentCursor = createAgentCursor({ BrowserWindow, screen });
let lastCapturedDisplayId = null;
let helpStore = null;
let helpWatcher = null;
let helpProbe = null;
let helpTimer = null;
let dictationActive = false;
let dictationBusy = false;
let dictationStoppedForTranscription = false;
let dictationShortcutAvailable = false;
let dictationKeyboardHook = null;
let dictationShortcutController = null;
let dictationModifierTracker = null;
let askShortcutController = null;
let isQuitting = false;
let meetingNotetaker = null;
let localJobRunner = null;
let workTimeline = null;
let workFileWatcher = null;
let workCapturePruneTimer = null;
let desktopStartupComplete = false;
let pendingManualOpen = false;
let pendingAuthCredential = null;
let pendingAuthToken = null;
let pendingOpenPath = null;
let desktopRequestHeaderRegistered = false;
let updateIntervalHandle = null;
let updaterInitialized = false;
let autoUpdater = null;
/** The update version the user was already asked to restart for. */
let promptedUpdateVersion = null;
let localApiPort = null;
let localApiStartupPromise = null;
let updateState = {
  supported: false,
  checking: false,
  updateAvailable: false,
  downloading: false,
  downloaded: false,
  currentVersion: null,
  latestVersion: null,
  downloadPercent: null,
  lastCheckedAt: null,
  lastError: null,
};

pendingOpenPath = findOpenPathFromCommandLine(process.argv);

const initialProtocolUrl = process.argv.find(
  (arg) => typeof arg === "string" && arg.startsWith("rearvy://")
);
if (initialProtocolUrl) {
  handleProtocolUrl(initialProtocolUrl);
}

function emitEmergencyStopEvent(reason) {
  const payload = {
    reason,
    message: "Desktop automation stopped.",
    shortcut: EMERGENCY_STOP_SHORTCUT,
  };

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("desktop:automation:stopped", payload);
  }
}

function stopActiveDesktopControl(reason = "emergency-stop") {
  try {
    getExecutor?.()?.stop?.();
  } catch (error) {
    log.warn("[Rearvy] Failed to stop desktop workflow:", error?.message || error);
  }

  emitEmergencyStopEvent(reason);
}

function registerEmergencyStopShortcut() {
  const candidates = Array.from(
    new Set([EMERGENCY_STOP_SHORTCUT, "CommandOrControl+Alt+Shift+X", "CommandOrControl+Alt+Shift+E"].filter(Boolean))
  );

  for (const shortcut of candidates) {
    try {
      const registered = globalShortcut.register(shortcut, () => {
        stopActiveDesktopControl("emergency-shortcut");
      });

      if (registered) {
        log.info(`[Rearvy] Emergency desktop-control stop registered: ${shortcut}`);
        return;
      }
    } catch (error) {
      log.warn(`[Rearvy] Emergency desktop-control stop shortcut (${shortcut}) failed:`, error?.message || error);
    }
  }

  log.warn("[Rearvy] Emergency desktop-control stop shortcut could not be registered with any candidate.");
}



function withOptionalWebDeviceApis(webPreferences) {
  if (!ENABLE_WEB_DEVICE_APIS) {
    return webPreferences;
  }

  return {
    ...webPreferences,
    enableBlinkFeatures: WEB_DEVICE_BLINK_FEATURES,
  };
}

function broadcastUpdateState() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.webContents.send("desktop:update:state", updateState);
}

function sendLocalApiPortToWindow(win) {
  if (!win || win.isDestroyed() || localApiPort === null) {
    return;
  }

  win.webContents.send("desktop:local-api-port", localApiPort);
}

function broadcastLocalApiPort() {
  if (localApiPort === null) {
    return;
  }

  sendLocalApiPortToWindow(mainWindow);
}

async function startOrReuseLocalApi() {
  if (typeof localApiPort === "number") {
    return { port: localApiPort };
  }

  if (!localApiStartupPromise) {
    localApiStartupPromise = startLocalServer()
      .then((serverInfo) => {
        const nextPort = Number(serverInfo?.port);
        if (Number.isFinite(nextPort) && nextPort > 0) {
          localApiPort = nextPort;
          broadcastLocalApiPort();
        }

        return { port: localApiPort };
      })
      .catch((error) => {
        localApiStartupPromise = null;
        throw error;
      });
  }

  return localApiStartupPromise;
}

async function resolveLocalApiPortForRenderer(timeoutMs = LOCAL_API_PORT_WAIT_MS) {
  if (typeof localApiPort === "number") {
    return localApiPort;
  }

  let timeoutId = null;
  const timeout = new Promise((resolve) => {
    timeoutId = setTimeout(() => resolve(null), timeoutMs);
  });

  try {
    const port = await Promise.race([
      startOrReuseLocalApi().then((serverInfo) => serverInfo?.port ?? null),
      timeout,
    ]);

    return typeof port === "number" ? port : localApiPort;
  } catch (error) {
    log.warn("[Rearvy] Local API port requested before server was ready:", error?.message || error);
    return localApiPort;
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
  }
}

function setUpdateState(patch) {
  updateState = {
    ...updateState,
    ...patch,
  };
  broadcastUpdateState();
  publishUpdateActivity?.(updateState);
}

let updateRetryTimer = null;
let updateRetryDelayMs = 30 * 1000;
const UPDATE_RETRY_MAX_MS = 10 * 60 * 1000;

/** Retries a failed check or download with a growing delay, never in parallel. */
function scheduleUpdateRetry(delayMs = updateRetryDelayMs) {
  if (updateRetryTimer || !updateState.supported || updateState.downloaded) return;
  updateRetryDelayMs = Math.min(updateRetryDelayMs * 2, UPDATE_RETRY_MAX_MS);
  updateRetryTimer = setTimeout(() => {
    updateRetryTimer = null;
    if (updateState.downloaded || updateState.checking || updateState.downloading) return;
    void (updateState.updateAvailable ? downloadDesktopUpdate() : checkForDesktopUpdates());
  }, delayMs);
  updateRetryTimer.unref?.();
}

function resetUpdateRetry() {
  updateRetryDelayMs = 30 * 1000;
}

/**
 * Installs the downloaded update in place, silently (no setup wizard, same
 * folder, settings and data kept). Only ever called when the user asked to
 * restart, so Rearvy reopens afterwards. An update installed on a normal quit
 * (autoInstallOnAppQuit) is also silent but does not reopen the app.
 */
function installDownloadedUpdate(updater) {
  updater.quitAndInstall(true, true);
}

/** One quiet, clickable notification per downloaded version. */
function notifyUpdateReady(updater, version) {
  if (!Notification.isSupported()) return;
  const notification = new Notification({
    title: "Rearvy update ready",
    body: `Version ${version} is downloaded. Restart whenever you like, or it installs when you next quit.`,
    silent: true,
  });
  notification.on("click", () => {
    void dialog
      .showMessageBox({
        type: "info",
        title: "Update ready",
        message: `Rearvy ${version} is ready to install.`,
        detail: "Restart now to install it, or keep working: it installs the next time you quit Rearvy.",
        buttons: ["Restart now", "Later"],
        defaultId: 1,
        cancelId: 1,
      })
      .then((result) => {
        if (result.response === 0) {
          isQuitting = true;
          installDownloadedUpdate(updater);
        }
      });
  });
  notification.show();
}

function installDesktopUpdate() {
  const updater = getAutoUpdater();

  if (!updater || !updateState.supported || !updateState.downloaded) {
    return { ok: false, reason: "not-ready" };
  }

  isQuitting = true;
  installDownloadedUpdate(updater);
  return { ok: true };
}

/** Tells every Maria window (the floating dock and the main window) that silence started or ended. */
function broadcastMeetingSilent(payload) {
  meetingSilentActive = payload?.active === true;
  sendToDictationWindow("desktop:meeting:silent-mode", { active: meetingSilentActive });
  try {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send("desktop:meeting:silent-mode", { active: meetingSilentActive });
    }
  } catch { /* A window that is going away has nothing to silence. */ }
}

function sendToDictationWindow(channel, payload) {
  if (!dictationWindow || dictationWindow.isDestroyed() || dictationWindow.webContents.isDestroyed()) return false;
  if (dictationWindow.webContents.isLoading()) return false;
  dictationWindow.webContents.send(channel, payload);
  return true;
}

/** Starts or stops each native island source to match the platform and the user's consent. */
function syncIslandSources() {
  mediaBridge?.sync();
  powerBridge?.sync();
}

/** Keyboard focus is taken only while the user has the island expanded, then given back. */
function setIslandFocus(focused) {
  if (!dictationWindow || dictationWindow.isDestroyed()) return { ok: false };
  if (focused) {
    islandFocused = true;
    islandFocusedAt = Date.now();
    dictationWindow.setFocusable(true);
    dictationWindow.focus();
  } else {
    islandFocused = false;
    // Hand keyboard focus back to the app the user was in before the window stops being focusable.
    if (dictationWindow.isFocused()) dictationWindow.blur();
    dictationWindow.setFocusable(false);
  }
  return { ok: true };
}

function getDesktopUpdateToken() {
  return (
    process.env.REARVY_UPDATE_GITHUB_TOKEN ||
    process.env.GH_TOKEN ||
    process.env.GITHUB_TOKEN ||
    ""
  ).trim();
}

function getErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function isGitHubReleaseFeedAccessError(message) {
  return (
    /releases\.atom/i.test(message) &&
    (/404/.test(message) || /authentication token/i.test(message))
  );
}

function formatDesktopUpdateError(error) {
  const message = getErrorMessage(error);

  if (isGitHubReleaseFeedAccessError(message)) {
    return UPDATE_UNAVAILABLE_REASON;
  }

  return message
    .replace(/\s*Headers:\s*\{[\s\S]*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
}

function disableDesktopUpdater(reason = UPDATE_UNAVAILABLE_REASON) {
  log.warn("[Rearvy] Desktop updater disabled:", reason);
  setUpdateState({
    supported: false,
    checking: false,
    updateAvailable: false,
    downloading: false,
    downloaded: false,
    downloadPercent: null,
    lastCheckedAt: Date.now(),
    lastError: null,
  });
}

function getAutoUpdater() {
  if (autoUpdater) {
    return autoUpdater;
  }

  try {
    const fsSync = require("fs");
    const updateYmlPath = path.join(process.resourcesPath || process.cwd(), "app-update.yml");

    // If we're running a packaged app but the app-update.yml file is missing,
    // electron-updater will emit an ENOENT when attempting to read it. Treat
    // that case as "updater unsupported" so we don't surface the raw error
    // to users (the app can continue to run normally without auto-updates).
    if (app.isPackaged && !fsSync.existsSync(updateYmlPath)) {
      log.warn("[Rearvy] app-update.yml not found — disabling desktop updater:", updateYmlPath);
      setUpdateState({
        supported: false,
        checking: false,
        downloading: false,
        lastError: null,
      });
      return null;
    }

    autoUpdater = require("electron-updater").autoUpdater;
    const updateToken = getDesktopUpdateToken();
    if (updateToken) {
      autoUpdater.requestHeaders = {
        Authorization: `token ${updateToken}`,
      };
    }
    return autoUpdater;
  } catch (error) {
    const message = formatDesktopUpdateError(error);
    log.error("[Rearvy] Desktop updater unavailable:", message);
    setUpdateState({
      supported: false,
      checking: false,
      downloading: false,
      lastError: message,
    });
    return null;
  }
}

async function checkForDesktopUpdates() {
  const updater = getAutoUpdater();

  if (!updater || !updaterInitialized || !updateState.supported) {
    return { ok: false, reason: "unsupported" };
  }

  // An update is already downloaded and waiting to install. Checking again
  // would reset that state, download it a second time and ask again.
  if (updateState.downloaded) {
    return { ok: true, reason: "downloaded" };
  }

  try {
    await updater.checkForUpdates();
    return { ok: true };
  } catch (error) {
    const rawMessage = getErrorMessage(error);
    const message = formatDesktopUpdateError(error);

    if (isGitHubReleaseFeedAccessError(rawMessage)) {
      disableDesktopUpdater(message);
      return { ok: false, reason: message };
    }

    setUpdateState({
      checking: false,
      downloading: false,
      lastCheckedAt: Date.now(),
      lastError: message,
    });
    scheduleUpdateRetry();
    return { ok: false, reason: message };
  }
}

async function downloadDesktopUpdate() {
  const updater = getAutoUpdater();

  if (!updater || !updaterInitialized || !updateState.supported || !updateState.updateAvailable) {
    return { ok: false, reason: "no-update" };
  }

  try {
    setUpdateState({ downloading: true, lastError: null });
    await updater.downloadUpdate();
    return { ok: true };
  } catch (error) {
    const message = formatDesktopUpdateError(error);
    setUpdateState({ downloading: false, lastError: message });
    scheduleUpdateRetry();
    return { ok: false, reason: message };
  }
}

function initializeDesktopUpdater() {
  if (updaterInitialized) {
    return;
  }

  updaterInitialized = true;
  const updater = getAutoUpdater();

  setUpdateState({
    supported: Boolean(updater && app.isPackaged),
    currentVersion: app.getVersion(),
  });

  if (!updater || !app.isPackaged) {
    return;
  }

  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;

  updater.on("checking-for-update", () => {
    setUpdateState({
      checking: true,
      updateAvailable: false,
      downloading: false,
      downloaded: false,
      downloadPercent: null,
      lastError: null,
    });
  });

  updater.on("update-available", (info) => {
    setUpdateState({
      checking: false,
      updateAvailable: true,
      downloaded: false,
      latestVersion: info?.version || null,
      lastCheckedAt: Date.now(),
      lastError: null,
    });

    void downloadDesktopUpdate();
  });

  updater.on("update-not-available", () => {
    setUpdateState({
      checking: false,
      updateAvailable: false,
      downloading: false,
      downloaded: false,
      downloadPercent: null,
      latestVersion: null,
      lastCheckedAt: Date.now(),
      lastError: null,
    });
  });

  updater.on("download-progress", (progressObj) => {
    setUpdateState({
      downloading: true,
      downloadPercent:
        typeof progressObj?.percent === "number"
          ? Math.max(0, Math.min(100, progressObj.percent))
          : null,
    });
  });

  updater.on("update-downloaded", (info) => {
    resetUpdateRetry();
    const downloadedVersion = info?.version || updateState.latestVersion || "unknown";
    const alreadyPrompted = promptedUpdateVersion === downloadedVersion;
    promptedUpdateVersion = downloadedVersion;
    setUpdateState({
      checking: false,
      updateAvailable: true,
      downloading: false,
      downloaded: true,
      downloadPercent: 100,
      latestVersion: info?.version || updateState.latestVersion,
      lastCheckedAt: Date.now(),
      lastError: null,
    });

    // Never interrupt work. The update waits: the island shows it with an
    // Install button, and one quiet notification says it is ready. Nothing
    // restarts until the user chooses to; otherwise it installs silently the
    // next time they quit Rearvy, without reopening it.
    if (alreadyPrompted) return;
    notifyUpdateReady(updater, downloadedVersion);
  });

  updater.on("error", (error) => {
    const rawMessage = getErrorMessage(error);
    const message = formatDesktopUpdateError(error);

    if (isGitHubReleaseFeedAccessError(rawMessage)) {
      disableDesktopUpdater(message);
      return;
    }

    setUpdateState({
      checking: false,
      downloading: false,
      lastCheckedAt: Date.now(),
      lastError: message,
    });
    scheduleUpdateRetry();
  });

  void checkForDesktopUpdates();

  // Right after the PC starts the network is often not up yet, so the first
  // check or the download can fail. Retry soon instead of waiting hours, and
  // pick the work back up when the PC wakes: the update finishes in the
  // background without needing the user to open the app or sign in.
  powerMonitor.on("resume", () => scheduleUpdateRetry(5000));

  updateIntervalHandle = setInterval(() => {
    void checkForDesktopUpdates();
  }, UPDATE_CHECK_INTERVAL_MS);
}

function getAppUrl() {
  const fallbackUrl = app.isPackaged ? DEFAULT_PACKAGED_APP_URL : DEFAULT_DEV_URL;
  const candidateUrls = app.isPackaged
    ? [process.env.REARVY_DESKTOP_APP_URL, process.env.REARVY_DESKTOP_DEV_URL]
    : [process.env.REARVY_DESKTOP_DEV_URL, process.env.REARVY_DESKTOP_APP_URL];

  for (const candidate of candidateUrls) {
    if (!candidate) {
      continue;
    }

    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }

      log.warn(`[Rearvy] Ignoring non-HTTP app URL: ${candidate}`);
    } catch (error) {
      log.warn(`[Rearvy] Ignoring invalid app URL: ${candidate}`, error?.message || error);
    }
  }

  // The desktop window must always load the website over HTTP(S).
  return fallbackUrl;
}

function isLocalAppUrl(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === `${APP_PROTOCOL}:` ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1"
    );
  } catch (error) {
    ignoreExpectedInputError(error);
    return false;
  }
}

function shouldWaitForAppUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch (error) {
    ignoreExpectedInputError(error);
    return false;
  }
}

function getTrustedDesktopOrigins() {
  const origins = new Set([
    "https://www.rearvy.com",
    "https://rearvy.com",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ]);

  for (const candidate of [
    getAppUrl(),
    process.env.REARVY_DESKTOP_DEV_URL,
  ]) {
    try {
      if (candidate) {
        origins.add(new URL(candidate).origin);
      }
    } catch (error) {
      ignoreExpectedInputError(error);
      // Ignore invalid custom app URLs.
    }
  }

  return origins;
}

/**
 * Accepts an origin or a full URL. Hosts are compared exactly: a prefix test
 * such as `startsWith("http://localhost")` would also trust attacker hosts
 * like `http://localhost.evil.example`, which could then drive the terminal
 * IPC and keep the privileged preload after a same-tab navigation.
 */
function isTrustedDesktopOrigin(origin) {
  const parsed = parseUrl(origin);
  if (!parsed) {
    return false;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol === "file:" || protocol === `${APP_PROTOCOL}:`) {
    return true;
  }

  if (isLoopbackHttpOrigin(origin)) {
    return true;
  }

  return getTrustedDesktopOrigins().has(parsed.origin);
}

function registerDesktopRequestHeaders() {
  if (desktopRequestHeaderRegistered) {
    return;
  }

  const { session } = require("electron");
  const desktopHeaderName = "x-rearvy-desktop";

  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const requestHeaders = { ...(details.requestHeaders || {}) };

    try {
      const requestOrigin = new URL(details.url).origin;
      const appOrigin = new URL(getAppUrl()).origin;

      if (requestOrigin === appOrigin) {
        requestHeaders[desktopHeaderName] = "1";
      } else if (app.isPackaged) {
        requestHeaders[desktopHeaderName] = "1";
      }
    } catch (error) {
      ignoreExpectedInputError(error);
      // Leave third-party requests untouched.
    }

    callback({ requestHeaders });
  });

  desktopRequestHeaderRegistered = true;
}

let desktopPermissionHandlersRegistered = false;

function registerDesktopPermissionHandlers() {
  if (desktopPermissionHandlersRegistered) {
    return;
  }

  const { session } = require("electron");
  const allowedPermissions = new Set(DESKTOP_PERMISSION_NAMES);

  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    if (!allowedPermissions.has(permission) || !allowsMediaPermission(permission, details)) {
      return false;
    }

    return isTrustedDesktopOrigin(requestingOrigin) || isTrustedDesktopOrigin(details?.securityOrigin);
  });

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (!allowedPermissions.has(permission) || !allowsMediaPermission(permission, details)) {
      callback(false);
      return;
    }

    const requestOrigin = details?.securityOrigin || details?.requestingOrigin || webContents?.getURL?.();
    if (process.platform === "win32" && permission === "media" && details?.mediaTypes?.includes("video")) {
      if (!isTrustedDesktopOrigin(requestOrigin) || webContents !== mainWindow?.webContents ||
          details.isMainFrame === false || !mainWindow.isFocused()) return callback(false);
      void dialog.showMessageBox(mainWindow, {
        type: "question", title: "Rearvy camera access", message: "Allow Rearvy to use your camera?",
        detail: "Maria Vision sends one frame per question. Stop sharing to turn off the camera.",
        buttons: ["Allow this time", "Cancel"], defaultId: 1, cancelId: 1,
      }).then(({response}) => callback(response === 0 && !webContents.isDestroyed() &&
          isTrustedDesktopOrigin(webContents.getURL())), () => callback(false));
      return;
    }
    callback(isTrustedDesktopOrigin(requestOrigin));
  });

  session.defaultSession.setDevicePermissionHandler((details) => {
    if (!details || !["usb", "hid", "serial"].includes(details.deviceType)) {
      return false;
    }

    return isTrustedDesktopOrigin(details.origin);
  });

  session.defaultSession.on("select-usb-device", (event, details, callback) => {
    event.preventDefault();

    const deviceToReturn = details?.deviceList?.[0];
    callback(deviceToReturn?.deviceId);
  });

  session.defaultSession.on("select-hid-device", (event, details, callback) => {
    event.preventDefault();

    const deviceToReturn = details?.deviceList?.[0];
    callback(deviceToReturn?.deviceId);
  });

  session.defaultSession.on("select-serial-port", (event, portList, webContents, callback) => {
    event.preventDefault();

    const portToReturn = Array.isArray(portList) ? portList[0] : null;
    callback(portToReturn?.portId || "");
  });

  desktopPermissionHandlersRegistered = true;
}

function buildAppRouteUrl(pathname, searchParams = {}) {
  const currentWindowUrl =
    mainWindow && !mainWindow.isDestroyed()
      ? mainWindow.webContents.getURL()
      : null;
  const baseUrl = currentWindowUrl || getAppUrl();
  const url = new URL(baseUrl);
  url.pathname = pathname;
  url.search = "";

  for (const [key, value] of Object.entries(searchParams)) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, value);
    }
  }

  return url.toString();
}

function sendPendingAuthToRenderer() {
  if (!mainWindow) {
    return;
  }

  if (pendingAuthCredential) {
    mainWindow.webContents.send("auth-credential", pendingAuthCredential);
    pendingAuthCredential = null;
  }

  if (pendingAuthToken) {
    mainWindow.webContents.send("auth-token", pendingAuthToken);
    pendingAuthToken = null;
  }
}

function sendPendingOpenPathToRenderer() {
  if (!mainWindow || mainWindow.isDestroyed() || !pendingOpenPath) {
    return;
  }

  mainWindow.webContents.send("desktop:open-path", pendingOpenPath);
  pendingOpenPath = null;
}

function routePendingOpenPath() {
  if (!mainWindow || mainWindow.isDestroyed() || !pendingOpenPath) {
    return;
  }

  sendPendingOpenPathToRenderer();
}

function normalizeOpenPathCandidate(candidate) {
  if (!candidate || typeof candidate !== "string") {
    return null;
  }

  if (candidate.startsWith("rearvy://")) {
    return null;
  }

  if (candidate.startsWith("file://")) {
    try {
      const { fileURLToPath } = require("node:url");
      return fileURLToPath(candidate);
    } catch (error) {
      ignoreExpectedInputError(error);
      return null;
    }
  }

  return candidate;
}

function createOpenPathPayload(candidate) {
  const openPath = normalizeOpenPathCandidate(candidate);
  if (!openPath || openPath === process.execPath || openPath === process.argv[1]) {
    return null;
  }

  if (!fsSyncExists(openPath)) {
    return null;
  }

  try {
    const fsSync = require("fs");
    const stats = fsSync.statSync(openPath);
    const kind = stats.isDirectory() ? "directory" : "file";
    return {
      path: openPath,
      cwd: kind === "directory" ? openPath : path.dirname(openPath),
      kind,
    };
  } catch (error) {
    ignoreExpectedInputError(error);
    return null;
  }
}

function findOpenPathFromCommandLine(commandLine) {
  if (!Array.isArray(commandLine)) {
    return null;
  }

  for (let index = commandLine.length - 1; index >= 0; index -= 1) {
    const payload = createOpenPathPayload(commandLine[index]);
    if (payload) {
      return payload;
    }
  }

  return null;
}

function openTerminalForPath(payload) {
  if (!payload) {
    return;
  }

  pendingOpenPath = payload;
  requestMainWindow();

  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  routePendingOpenPath();
}

function handleProtocolUrl(url) {
  try {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol === "rearvy:") {
      if (parsedUrl.host === "auth-callback") {
        const idToken = parsedUrl.searchParams.get("id_token");
        const accessToken = parsedUrl.searchParams.get("access_token");
        const token = parsedUrl.searchParams.get("token");

        if (idToken || accessToken) {
          pendingAuthCredential = { idToken, accessToken };
          sendPendingAuthToRenderer();
        } else if (token) {
          pendingAuthToken = token;
          sendPendingAuthToRenderer();
        }
      }
    }
  } catch (e) {
    log.error("Failed to handle protocol URL:", e);
  }
}

function isTrustedPopupUrl(rawUrl, appUrl) {
  try {
    const parsed = new URL(rawUrl);
    const appOrigin = new URL(appUrl).origin;
    const host = parsed.hostname.toLowerCase();

    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      if (parsed.protocol === `${APP_PROTOCOL}:`) {
        return parsed.hostname === APP_PROTOCOL_HOST || parsed.hostname === "auth-callback";
      }

      return false;
    }

    if (parsed.origin === appOrigin) {
      return true;
    }

    // Google URLs should be opened in external browser to avoid "Untrusted Browser" issues
    if (host === "accounts.google.com" || host.endsWith(".google.com")) {
      return false;
    }

    return (
      host === "rearvy.com" ||
      host === "www.rearvy.com" ||
      host === "demo-rearvy-dev.firebaseapp.com" ||
      host.endsWith(".firebaseapp.com") ||
      host === "github.com" ||
      host.endsWith(".github.com") ||
      host === "www.facebook.com" ||
      host.endsWith(".facebook.com") ||
      host === "www.instagram.com" ||
      host.endsWith(".instagram.com") ||
      host === "admin.shopify.com" ||
      host.endsWith(".myshopify.com") ||
      host === "login.microsoftonline.com" ||
      host.endsWith(".login.microsoftonline.com")
    );
  } catch (error) {
    ignoreExpectedInputError(error);
    return false;
  }
}

function shouldExposePreloadToPopup(rawUrl, appUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin === new URL(appUrl).origin;
  } catch (error) {
    ignoreExpectedInputError(error);
    return false;
  }
}

function getPackagedWebsiteRoot() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "website");
  }

  return path.join(__dirname, "..", "website");
}

function getPackagedStandaloneServerPath() {
  const websiteRoot = getPackagedWebsiteRoot();
  const candidates = [
    path.join(websiteRoot, ".next", "standalone", "server.js"),
    path.join(websiteRoot, ".next", "standalone", "website", "server.js"),
  ];

  return candidates.find((candidate) => fsSyncExists(candidate)) || candidates[0];
}

function hasPackagedStandaloneServer() {
  return fsSyncExists(getPackagedStandaloneServerPath());
}

function hasPackagedWebsiteBuild() {
  return Boolean(resolvePackagedWebsiteFile("/chat/new") || resolvePackagedWebsiteFile("/"));
}

function getPackagedFallbackUrl() {
  return process.env.REARVY_DESKTOP_APP_URL || DEFAULT_PACKAGED_APP_URL;
}

function fsSyncExists(filePath) {
  try {
    const fsSync = require("fs");
    return fsSync.existsSync(filePath);
  } catch (error) {
    ignoreExpectedInputError(error);
    return false;
  }
}

function resolvePackagedWebsiteFile(requestPath) {
  const websiteRoot = getPackagedWebsiteRoot();
  const decodedPath = decodeURIComponent(requestPath || "/");
  const trimmedPath = decodedPath.replace(/^\/+/, "");

  const candidatePaths = [];

  if (!trimmedPath) {
    candidatePaths.push(path.join(websiteRoot, "index.html"));
  } else {
    candidatePaths.push(path.join(websiteRoot, trimmedPath));
    candidatePaths.push(path.join(websiteRoot, `${trimmedPath}.html`));
    candidatePaths.push(path.join(websiteRoot, trimmedPath, "index.html"));
  }

  for (const candidatePath of candidatePaths) {
    if (fsSyncExists(candidatePath)) {
      return candidatePath;
    }
  }

  return null;
}

function registerRearvyProtocol() {
  protocol.registerFileProtocol(APP_PROTOCOL, (request, callback) => {
    try {
      const requestUrl = new URL(request.url);
      
      // The custom protocol should not be used for serving the app itself
      // All requests should go through the http/localhost server
      // If we're here, the http server isn't running - show an informative error
      
      log.error(`[Rearvy] Custom protocol handler invoked for ${request.url}`);
      log.error("[Rearvy] The app server is not running. Please restart the application.");
      
      // Try to resolve a static file if it exists (for fallback resources only)
      const resolvedPath = resolvePackagedWebsiteFile(requestUrl.pathname || "/");
      if (resolvedPath) {
        log.info(`[Rearvy] Serving static fallback: ${resolvedPath}`);
        callback({ path: resolvedPath });
        return;
      }

      // Return error if no fallback file exists
      callback({ error: -6 });
    } catch (error) {
      log.error("[Rearvy] Failed to handle protocol request:", error);
      callback({ error: -2 });
    }
  });
}

function getWindowIconPath() {
  const candidates = [
    path.join(app.getAppPath(), "resources", "rearvy.ico"),
    path.join(process.resourcesPath || "", "rearvy.ico"),
    path.join(process.resourcesPath || "", "resources", "rearvy.ico"),
    path.join(__dirname, "resources", "rearvy.ico"),
    path.join(__dirname, "..", "resources", "rearvy.ico"),
    path.join(app.getAppPath(), "public", "rearvy.ico"),
    path.join(process.resourcesPath || "", "public", "rearvy.ico"),
    path.join(__dirname, "..", "public", "rearvy.ico"),
  ];

  return candidates.find((candidate) => candidate && fsSyncExists(candidate)) || candidates[candidates.length - 1];
}

function getTrayIcon() {
  const iconPath = getWindowIconPath();

  try {
    const image = nativeImage.createFromPath(iconPath);
    if (!image.isEmpty()) {
      return image;
    }
  } catch (error) {
    ignoreExpectedElectronError("loading tray icon", error);
  }

  return iconPath;
}



function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }

  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }

  mainWindow.focus();
  routePendingOpenPath();
  updateBackgroundTrayMenu();
}

function requestMainWindow() {
  if (!desktopStartupComplete) {
    pendingManualOpen = true;
    return;
  }
  showMainWindow();
}

function hideMainWindowToBackground() {
  if (!CLOSE_TO_BACKGROUND || !mainWindow || mainWindow.isDestroyed()) {
    return false;
  }

  mainWindow.hide();
  log.info("[Rearvy] Main window hidden; Rearvy is still running in the background.");
  updateBackgroundTrayMenu();
  return true;
}

function quitRearvy() {
  isQuitting = true;
  app.quit();
}

function isDictationOverlaySender(event) {
  if (event?.senderFrame && event?.sender?.mainFrame && event.senderFrame !== event.sender.mainFrame) return false;
  if (
    !dictationWindow ||
    dictationWindow.isDestroyed() ||
    event?.sender !== dictationWindow.webContents
  ) {
    return false;
  }

  const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
  try {
    const sender = new URL(senderUrl);
    const appUrl = new URL(getAppUrl());
    return (
      sender.origin === appUrl.origin &&
      sender.pathname.replace(/\/$/, "") === "/dictation-overlay" &&
      isTrustedDesktopOrigin(senderUrl)
    );
  } catch {
    return false;
  }
}

function isMainWindowSender(event) {
  if (event?.senderFrame && event?.sender?.mainFrame && event.senderFrame !== event.sender.mainFrame) return false;
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    event?.sender !== mainWindow.webContents
  ) {
    return false;
  }

  const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
  try {
    return (
      new URL(senderUrl).origin === new URL(getAppUrl()).origin &&
      isTrustedDesktopOrigin(senderUrl)
    );
  } catch {
    return false;
  }
}

function sendDictationState() {
  if (!dictationWindow || dictationWindow.isDestroyed() || dictationWindow.webContents.isDestroyed()) {
    return;
  }

  dictationWindow.webContents.send("desktop:dictation:active-changed", dictationActive);
  dictationWindow.webContents.send("desktop:dictation:busy-changed", dictationBusy);
}

function setDictationActive(active) {
  if (active && !allowsVoicePermission("microphone")) {
    if (dictationWindow && !dictationWindow.isDestroyed()) {
      dictationWindow.webContents.send("desktop:dictation:wake-error", "Allow the microphone in Rearvy voice setup.");
    }
    return false;
  }
  if (active && dictationBusy) {
    return false;
  }

  if (active) {
    dictationStoppedForTranscription = false;
    if (
      mainWindow &&
      !mainWindow.isDestroyed() &&
      !mainWindow.webContents.isDestroyed()
    ) {
      mainWindow.webContents.send("desktop:assistant-voice:cancel");
    }
  } else if (dictationActive) {
    dictationStoppedForTranscription = true;
  }
  dictationActive = active;
  sendDictationState();
  return true;
}

/** uiohook reports physical pixels; Electron's overlay math uses DIPs. */
function hookPointToDip(event) {
  const point = { x: Number(event?.x), y: Number(event?.y) };
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  try {
    return process.platform === "win32" && typeof screen.screenToDipPoint === "function"
      ? screen.screenToDipPoint(point)
      : point;
  } catch {
    return point;
  }
}

const UIOHOOK_KEY_ESCAPE = 1;
/** A trail shorter than this was not a deliberate circle. */
const ASK_MIN_GESTURE_POINTS = 8;

/** Circling needs only the keys and screen context; it records no audio. */
function syncGestureTracking() {
  voiceGestureTracker?.setEnabled(allowsVoicePermission("screenContext") && dictationShortcutAvailable);
}

const HELP_TICK_MS = 5_000;
const HELP_NUDGE_TTL_MS = 30_000;
/** Rearvy's own windows are never "the app you are stuck in". */
const HELP_IGNORED_APPS = new Set(["electron", "rearvy"]);

/** Starts or stops help mode to match what the user chose and what they allowed. */
function syncHelpMode() {
  const settings = helpStore?.get();
  const active = Boolean(settings?.enabled && settings.apps.length > 0 && allowsVoicePermission("screenContext"));
  if (!active) {
    if (helpTimer) clearInterval(helpTimer);
    helpTimer = null;
    helpProbe?.stop?.();
    helpProbe = null;
    helpWatcher?.reset();
    islandHub?.clearSource("help");
    return;
  }
  if (!helpProbe) {
    // Only the app's name is kept; the window title is dropped here.
    helpProbe = spawnForegroundProbe(({ app }) => helpWatcher?.onForeground({ app }), { log });
  }
  if (!helpTimer) {
    helpTimer = setInterval(() => helpWatcher?.tick(), HELP_TICK_MS);
    helpTimer.unref?.();
  }
}

/** The app in front right now, or null. Used once when the user says "help me when I'm stuck". */
function readForegroundAppName() {
  return new Promise((resolve) => {
    let finished = false;
    let probe = null;
    const finish = (name) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      probe?.stop?.();
      resolve(name);
    };
    const timeout = setTimeout(() => finish(null), 4_000);
    probe = spawnForegroundProbe(({ app }) => {
      const name = cleanHelpLabel(app);
      finish(HELP_IGNORED_APPS.has(normalizeHelpApp(name)) || !normalizeHelpApp(name) ? null : name);
    }, { log });
  });
}

function offerHelp({ app }) {
  if (!islandHub) return;
  const stop = () => islandHub?.clear("help:nudge");
  islandHub.publish(
    {
      id: "help:nudge",
      kind: "assist",
      source: "help",
      status: "waiting",
      title: `Need a hand in ${app}?`,
      detail: "I only look at your screen if you press Help.",
      actions: [
        { id: "help", label: "Help", primary: true },
        { id: "not-now", label: "Not now" },
        { id: "never-here", label: `Don't ask in ${app}` },
      ],
    },
    {
      ttlMs: HELP_NUDGE_TTL_MS,
      actions: {
        help: () => {
          helpWatcher?.accepted(app);
          stop();
          sendToDictationWindow("desktop:help:ask", { app });
        },
        "not-now": () => {
          helpWatcher?.declined(app);
          stop();
        },
        "never-here": async () => {
          stop();
          await helpStore?.unwatch(app);
          syncHelpMode();
        },
      },
    }
  );
}

function registerDictationShortcut() {
  if (dictationKeyboardHook) {
    return dictationShortcutAvailable;
  }

  try {
    const { uIOhook } = require("uiohook-napi");
    dictationKeyboardHook = uIOhook;
    dictationShortcutController = createDictationShortcutController({
      isActive: () => dictationActive,
      isBusy: () => dictationBusy,
      setActive: setDictationActive,
    });
    dictationModifierTracker = createModifierReleaseTracker();
    // Hold Ctrl + Alt and circle something; letting go asks Maria what it is. No audio is recorded.
    askShortcutController = createAskShortcutController({
      isBlocked: () => dictationActive || dictationBusy || !allowsVoicePermission("screenContext"),
      onStart: () => sendToDictationWindow("desktop:maria:hold", { phase: "start", drew: false }),
      onStop: ({ cancelled }) => {
        const drew = !cancelled && (voiceGestureTracker?.size() ?? 0) >= ASK_MIN_GESTURE_POINTS;
        if (cancelled) voiceGestureTracker?.clear();
        sendToDictationWindow("desktop:maria:hold", { phase: cancelled ? "cancel" : "stop", drew });
      },
      // A tap shorter than the hold delay was not a request; forget any trail it left.
      onAbort: () => voiceGestureTracker?.clear(),
    });
    uIOhook.on("keydown", (event) => {
      // Esc ends a pointer walkthrough that is on screen.
      if (event.keycode === UIOHOOK_KEY_ESCAPE && pointerGuide?.isVisible()) pointerGuide.hide();
      helpWatcher?.onInput();
      dictationModifierTracker?.update(event);
      dictationShortcutController?.handleKeyDown(event);
      voiceGestureTracker?.key(event);
      askShortcutController?.handleKeyDown(event);
    });
    uIOhook.on("keyup", (event) => {
      dictationModifierTracker?.update(event);
      dictationShortcutController?.handleKeyUp(event);
      voiceGestureTracker?.key(event);
      askShortcutController?.handleKeyUp(event);
    });
    uIOhook.on("mousemove", () => voiceGestureTracker?.sample());
    // A click step in a walkthrough advances only on a real click at its target.
    uIOhook.on("mousedown", (event) => {
      helpWatcher?.onInput();
      if (pointerGuide?.isAwaitingClick()) pointerGuide.notifyClick(hookPointToDip(event));
    });
    uIOhook.start();
    dictationShortcutAvailable = true;
    syncGestureTracking();
    log.info(`[Rearvy] Desktop dictation modifier shortcut active: ${DICTATION_SHORTCUT_LABEL}`);
    return true;
  } catch (error) {
    dictationShortcutAvailable = false;
    log.warn(`[Rearvy] Desktop dictation modifier shortcut failed:`, error?.message || error);
    try {
      dictationKeyboardHook?.stop();
    } catch {
      // A partially started hook may already have stopped itself.
    }
    dictationKeyboardHook = null;
    dictationShortcutController?.reset();
    dictationShortcutController = null;
    dictationModifierTracker?.reset();
    dictationModifierTracker = null;
    return false;
  }
}

function sendDictationPasteWaiting(waiting) {
  if (!dictationWindow || dictationWindow.isDestroyed() || dictationWindow.webContents.isDestroyed()) {
    return;
  }
  dictationWindow.webContents.send("desktop:dictation:paste-waiting", waiting);
}

/**
 * The synthetic paste shortcut must not combine with keys the user is still
 * holding, such as the dictation chord itself. Without the keyboard hook the
 * key state is unknown, and the dock's microphone button involves no keys.
 */
async function waitForDictationPasteKeysReleased() {
  const tracker = dictationModifierTracker;
  if (!tracker?.isHeld()) {
    return true;
  }

  sendDictationPasteWaiting(true);
  try {
    return await tracker.waitForRelease(DICTATION_PASTE_KEY_RELEASE_TIMEOUT_MS);
  } finally {
    sendDictationPasteWaiting(false);
  }
}

function getDictationShortcutLabel() {
  return DICTATION_SHORTCUT_LABEL;
}

function setDictationWindowMouseMode(ignoreMouseEvents, expanded) {
  if (!dictationWindow || dictationWindow.isDestroyed()) {
    return { ok: false, reason: "window_unavailable" };
  }

  try {
    dictationMouseMode = { ignore: ignoreMouseEvents, expanded };
    return {
      ok: true,
      ...applyDictationWindowMouseMode(dictationWindow, {
        ignoreMouseEvents,
        expanded,
        region: dictationShapeRegion,
      }),
    };
  } catch (error) {
    log.warn("[Rearvy] Native dictation dock hit testing failed; using forwarded mouse input:", error?.message || error);
    try {
      dictationWindow.setIgnoreMouseEvents(ignoreMouseEvents, { forward: true });
      return { ok: true, mode: "mouse-forwarding" };
    } catch (fallbackError) {
      log.warn("[Rearvy] Could not set dictation dock mouse input mode:", fallbackError?.message || fallbackError);
      return { ok: false, reason: "interaction_unavailable" };
    }
  }
}

const ACTIVITY_PANEL_SHORTCUT = "CommandOrControl+Alt+Shift+H";

const androidLink = require("./lib/android-link.cjs").createAndroidLink({ dialog });

function setMariaNotchVisible(visible) {
  dictationWindowVisible = visible;
  if (visible) {
    createDictationWindow();
  } else if (dictationWindow && !dictationWindow.isDestroyed()) {
    if (dictationActive) setDictationActive(false);
    dictationWindow.hide();
  }
  updateBackgroundTrayMenu();
}

function updateBackgroundTrayMenu() {
  if (!backgroundTray) {
    return;
  }

  backgroundTray.setToolTip("Rearvy dock is running");

  backgroundTray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: "Rearvy dock is running",
        enabled: false,
      },
      {
        label: "Open Rearvy",
        click: showMainWindow,
      },
      {
        label: "Rearvy for Android…  (Ctrl+Alt+M)",
        click: androidLink.open,
      },
      {
        label: "Show Maria Notch",
        type: "checkbox",
        checked: dictationWindowVisible,
        click: (item) => setMariaNotchVisible(item.checked),
      },
      {
        label: "Maria history",
        click: () => sendToDictationWindow("desktop:maria:history", { action: "open" }),
      },
      { type: "separator" },
      {
        label: "Quit Rearvy",
        click: quitRearvy,
      },
    ])
  );
}

function ensureBackgroundTray() {
  if (process.platform !== "win32" || backgroundTray) {
    return;
  }

  try {
    backgroundTray = new Tray(getTrayIcon());
    backgroundTray.on("click", showMainWindow);
    backgroundTray.on("double-click", showMainWindow);
    updateBackgroundTrayMenu();
  } catch (error) {
    log.warn("[Rearvy] Failed to create background tray:", error?.message || error);
    backgroundTray = null;
  }
}

function positionDictationWindow() {
  if (!dictationWindow || dictationWindow.isDestroyed()) {
    return;
  }

  try {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor) || screen.getPrimaryDisplay();
    const area = display.workArea;
    const width = DICTATION_DOCK_WIDTH;
    const height = DICTATION_DOCK_HEIGHT;
    // Fixed at the top centre, just under the camera, like a system assistant.
    const position = {
      x: Math.round(area.x + (area.width - width) / 2),
      y: Math.round(area.y),
    };
    dictationWindow.setBounds({
      x: position.x,
      y: position.y,
      width,
      height,
    });
  } catch (error) {
    log.warn("[Rearvy] Could not position the desktop dictation dock:", error?.message || error);
  }
}

function createDictationWindow() {
  if (dictationWindow && !dictationWindow.isDestroyed()) {
    positionDictationWindow();
    if (dictationWindowVisible) dictationWindow.showInactive();
    return dictationWindow;
  }

  const appUrl = new URL("/dictation-overlay", getAppUrl()).toString();
  dictationWindow = new BrowserWindow({
    width: DICTATION_DOCK_WIDTH,
    height: DICTATION_DOCK_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Keep spoken replies audible after the user starts a voice session.
      autoplayPolicy: "no-user-gesture-required",
      preload: path.join(__dirname, "dictation-preload.cjs"),
    },
  });

  const currentWindow = dictationWindow;
  currentWindow.webContents.on("did-start-navigation", (_event, _url, sameDocument, mainFrame) => {
    if (mainFrame && !sameDocument) screenTask.stop();
  });
  currentWindow.webContents.on("render-process-gone", () => screenTask.stop());
  currentWindow.once("closed", () => screenTask.stop());
  // The notch holds private prompts and answers; keep it out of screen shares and recordings.
  try {
    currentWindow.setContentProtection(true);
  } catch (error) {
    log.warn("[Rearvy] Could not exclude the notch from screen capture:", error?.message || error);
  }
  currentWindow.setAlwaysOnTop(true, "floating");
  const mouseMode = setDictationWindowMouseMode(true, false);
  if (!mouseMode.ok) {
    log.warn("[Rearvy] Dictation dock started without click handling:", mouseMode.reason);
  } else {
    log.info(`[Rearvy] Dictation dock mouse mode: ${mouseMode.mode}`);
  }
  positionDictationWindow();

  currentWindow.once("ready-to-show", () => {
    if (!currentWindow.isDestroyed() && !isQuitting) {
      if (dictationWindowVisible) currentWindow.showInactive();
      sendDictationState();
    }
  });

  currentWindow.webContents.on("will-navigate", (event, targetUrl) => {
    try {
      const target = new URL(targetUrl);
      const appOrigin = new URL(getAppUrl()).origin;
      if (
        target.origin !== appOrigin ||
        target.pathname.replace(/\/$/, "") !== "/dictation-overlay"
      ) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });

  currentWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  // The island takes keyboard focus only while expanded. Losing focus (a click in
  // another app) folds it, and the window goes back to never taking focus.
  currentWindow.on("blur", () => {
    if (!islandFocused || Date.now() - islandFocusedAt < ISLAND_BLUR_GRACE_MS) return;
    islandFocused = false;
    if (!currentWindow.isDestroyed()) currentWindow.setFocusable(false);
    sendToDictationWindow("desktop:island:blur");
  });
  currentWindow.on("closed", () => {
    if (dictationWindow === currentWindow) {
      islandFocused = false;
      dictationWindow = null;
      dictationShapeRegion = null;
      dictationMouseMode = { ignore: true, expanded: false };
      pointerRing?.hide();
      pointerGuide?.hide();
      dictationActive = false;
      dictationBusy = false;
      dictationStoppedForTranscription = false;
    }
  });

  let loadRetries = 0;
  currentWindow.webContents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 || currentWindow.isDestroyed() || loadRetries >= 3) {
        return;
      }

      loadRetries += 1;
      log.warn(`[Rearvy] Dictation dock load failed (${errorCode}): ${errorDescription}`);
      setTimeout(() => {
        if (!currentWindow.isDestroyed() && !isQuitting) {
          void currentWindow.loadURL(appUrl).catch((error) => {
            log.warn("[Rearvy] Dictation dock reload failed:", error?.message || error);
          });
        }
      }, 900 * loadRetries);
    }
  );

  void currentWindow.loadURL(appUrl).catch((error) => {
    log.warn("[Rearvy] Dictation dock load failed:", error?.message || error);
  });
  return currentWindow;
}

function createMainWindow() {
  log.info("[Rearvy] createMainWindow called");
  const appUrl = getAppUrl();
  log.info(`[Rearvy] App URL: ${appUrl}`);
  const iconPath = getWindowIconPath();
  log.info(`[Rearvy] Window icon path: ${iconPath}`);
  const preloadPath = path.join(__dirname, "preload.cjs");

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: "Rearvy",
    autoHideMenuBar: true,
    backgroundColor: "#070b11",
    icon: iconPath,
    webPreferences: withOptionalWebDeviceApis({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: preloadPath,
      webviewTag: true,
    }),
  });

  mainWindow.once("ready-to-show", () => {
    log.info("[Rearvy] ready-to-show event fired");
    mainWindow?.show();
    mainWindow?.focus();
    log.info("[Rearvy] Main window shown and focused");
  });

  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (process.platform === "win32" && input.type === "keyDown" && !input.isAutoRepeat &&
        input.control && input.alt && !input.shift && input.code === "KeyM") {
      event.preventDefault();
      void androidLink.open();
      return;
    }
    if (input.type === "keyDown" && input.key === "F12") {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  mainWindow.webContents.once("did-finish-load", async () => {
    log.info("[Rearvy] did-finish-load event fired");
    sendPendingAuthToRenderer();
    broadcastUpdateState();
    broadcastLocalApiPort();

    // Initialize automation
    initializeAutomation(mainWindow, "default-user", process.env.ANTHROPIC_API_KEY || "", {
      // Workflow file actions are bound to the same folder the user approved
      // for the desktop IPC surface.
      resolveWorkspaceScope: () => desktopWorkspaceScope,
      agentCursor,
    });

    const desktopConfig = await readDesktopConfig();
    if (desktopConfig) {
      mainWindow.webContents.send("desktop-mcp-config", desktopConfig);
    }
    log.info("[Rearvy] did-finish-load handler completed");
  });

  mainWindow.webContents.on("did-finish-load", () => {
    const currentUrl = mainWindow.webContents.getURL();
    if (!currentUrl.startsWith("chrome-error://")) {
      lastMainFrameLoadFailedUrl = null;
    }

    sendPendingOpenPathToRenderer();
  });

  mainWindow.on("close", (event) => {
    if (CLOSE_TO_BACKGROUND && !isQuitting) {
      event.preventDefault();
      hideMainWindowToBackground();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
    if (process.platform !== "win32" && dictationWindow && !dictationWindow.isDestroyed()) {
      dictationWindow.destroy();
    }
    updateBackgroundTrayMenu();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isTrustedPopupUrl(url, appUrl)) {
      const popupPreferences = {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // Use a standard Chrome UA for popups to avoid "Untrusted Browser"
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      };

      if (shouldExposePreloadToPopup(url, appUrl)) {
        popupPreferences.preload = preloadPath;
      }

      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 520,
          height: 720,
          minWidth: 420,
          minHeight: 560,
          parent: mainWindow ?? undefined,
          autoHideMenuBar: true,
          webPreferences: withOptionalWebDeviceApis(popupPreferences),
        },
      };
    }

    // A generated document (PDF, HTML, text) is a blob the app itself created.
    // It opens in a viewer window; blobs from any other origin stay blocked.
    if (isAppBlobUrl(url, appUrl)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 980,
          height: 900,
          minWidth: 480,
          minHeight: 480,
          parent: mainWindow ?? undefined,
          autoHideMenuBar: true,
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }

    // Open ordinary links outside the desktop app and block custom protocols.
    if (isSafeOpenExternalUrl(url)) {
      void shell.openExternal(url);
    } else {
      log.warn(`[Rearvy] Blocked unsafe external URL: ${url}`);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith("mailto:") || url.startsWith("tel:")) {
      event.preventDefault();
      void shell.openExternal(url);
      return;
    }

    if (url === "about:blank") {
      return;
    }

    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      // An unparseable target is never a Rearvy page. Fail closed.
      ignoreExpectedInputError(e);
      event.preventDefault();
      return;
    }

    // A same-tab navigation keeps the privileged preload attached to this
    // window, so the main window may only ever rest on a Rearvy origin.
    // Anything else is handed to the user's real browser instead, which is how
    // Google sign-in is already treated.
    if (!isTrustedDesktopOrigin(parsed.origin)) {
      log.info("[Rearvy] Blocking desktop navigation to an untrusted origin.");
      event.preventDefault();
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        void shell.openExternal(url);
      }
      return;
    }

    // Prevent navigation to unwanted top-level pages in the desktop app
    const pathname = parsed.pathname || "/";
    const blocked = ["/", "/home", "/download", "/download.html"];
    if (blocked.includes(pathname) || blocked.some((p) => pathname.startsWith(p + "/"))) {
      log.info(`[Rearvy] Blocking navigation to ${pathname} in desktop app; redirecting to ${START_PATH}`);
      event.preventDefault();
      const base = getAppUrl().split("?")[0].split("#")[0];
      const redirect = new URL(base);
      redirect.pathname = START_PATH;
      void mainWindow.loadURL(redirect.toString());
    }
  });

  mainWindow.webContents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
      // Don't show error dialogs for iframe load failures (like blocked tracking pixels)
      if (isMainFrame === false) {
        return;
      }

      // Ignore common network aborts and frame blocking errors that shouldn't crash the app
      if (errorCode === -3 || errorCode === -27 || errorDescription === 'ERR_BLOCKED_BY_RESPONSE') {
        return;
      }

      const message = `Rearvy could not load ${validatedUrl || appUrl}.\n\n${errorDescription} (Code: ${errorCode})`;
      lastMainFrameLoadFailedUrl = validatedUrl || appUrl;

      // In packaged releases show a blocking error dialog so end-users see the problem.
      // In development, avoid blocking the main process — log and open DevTools instead
      if (app.isPackaged) {
        dialog.showErrorBox("Rearvy could not open", message);
      } else {
        log.error("[Rearvy] did-fail-load:", message);
        try {
          // Open detached DevTools to help developers inspect renderer errors quickly
          mainWindow?.webContents?.openDevTools?.({ mode: "detach" });
        } catch (e) {
          // Ignore openDevTools failures
        }
      }
    }
  );

  log.info("[Rearvy] Loading Rearvy website desktop app...");

  // Guard against accidental use of the custom protocol as the main app URL.
  // If `getAppUrl()` somehow returns a `rearvy://...` origin (for example
  // when environment variables are misconfigured), fall back to the HTTP
  // dev/packaged URL so the BrowserWindow doesn't try to load the
  // custom-protocol which only provides limited fallback resources.
  let resolvedAppUrl = appUrl;
  try {
    const parsedCandidate = new URL(resolvedAppUrl);
    if (parsedCandidate.protocol === `${APP_PROTOCOL}:`) {
      log.warn(`[Rearvy] App URL uses custom protocol (${resolvedAppUrl}). Falling back to HTTP app URL.`);
      resolvedAppUrl = app.isPackaged
        ? (process.env.REARVY_DESKTOP_APP_URL || DEFAULT_PACKAGED_APP_URL)
        : (process.env.REARVY_DESKTOP_DEV_URL || DEFAULT_DEV_URL);
    }
  } catch (e) {
    // If parsing fails, leave resolvedAppUrl as-is and let loadURL handle errors.
  }

  void mainWindow.loadURL(desktopSetupLaunchUrl(resolvedAppUrl, voicePermissionStore.snapshot()));
  // Open DevTools automatically in development for faster debugging
  if (!app.isPackaged && process.env.REARVY_DESKTOP_OPEN_DEVTOOLS !== "0") {
    try {
      mainWindow.webContents.openDevTools({ mode: "detach" });
    } catch (error) {
      ignoreExpectedElectronError("opening DevTools", error);
    }
  }
}

function normalizeRoutePath(routePath) {
  const trimmed = typeof routePath === "string" ? routePath.trim() : "";
  if (!trimmed) {
    return "/";
  }

  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function closeAuxiliaryWindow(win) {
  if (!win || win.isDestroyed()) {
    return;
  }

  try {
    win.close();
  } catch (error) {
    ignoreExpectedElectronError("closing auxiliary window", error);
  }
}



function clampToRange(value, min, max) {
  if (max < min) {
    return min;
  }

  return Math.max(min, Math.min(max, value));
}


function loadAuxiliaryWindowWithRetry(win, targetUrl, label) {
  let retryTimer = null;
  let retryCount = 0;

  const clearRetry = () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const scheduleRetry = (reason) => {
    if (!win || win.isDestroyed()) {
      return;
    }

    clearRetry();
    const delay = Math.min(5000, 1000 + retryCount * 500);
    retryCount += 1;
    log.warn(`[Rearvy] ${label} load failed; retrying in ${delay}ms:`, reason);
    retryTimer = setTimeout(() => {
      if (!win.isDestroyed()) {
        void win.loadURL(targetUrl).catch((error) => scheduleRetry(error?.message || String(error)));
      }
    }, delay);
  };

  win.webContents.on("did-finish-load", () => {
    retryCount = 0;
    clearRetry();
  });

  win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
    if (isMainFrame === false || errorCode === -3) {
      return;
    }

    scheduleRetry(`${errorDescription} (${errorCode})`);
  });

  win.on("closed", clearRetry);
  void win.loadURL(targetUrl).catch((error) => scheduleRetry(error?.message || String(error)));
}



app.setAppUserModelId(APP_ID);
registerGlobalWindowShortcuts(app);

app.whenReady().then(async () => {
  const { session } = require("electron");
  const cachePath = path.join(app.getPath("userData"), "Cache");
  const projectRoot = path.resolve(__dirname, "..");
  let apiStartAttempts = 0;
  const maxApiAttempts = 3;

  desktopWorkspaceScope = await loadWorkspaceScope(getDesktopWorkspaceScopeFilePath());
  voicePermissionStore = createVoicePermissionStore({ filePath: path.join(app.getPath("userData"), "voice-permissions.json") });
  await voicePermissionStore.ready;
  voiceGestureTrail = createPointerGestureTrail({ BrowserWindow, screen });
  voiceGestureTracker = createPointerGestureTracker({ point: () => screen.getCursorScreenPoint(), onDraw: (points) => voiceGestureTrail.draw(points), onClear: () => voiceGestureTrail.hide() });
  registerVoicePermissionIPC({
    ipcMain,
    store: voicePermissionStore,
    systemPreferences,
    shell,
    isMainSender: isMainWindowSender,
    isDockSender: isDictationOverlaySender,
    broadcast: (state) => {
      for (const win of [mainWindow, dictationWindow]) {
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send("desktop:voice-permissions:changed", state);
        }
      }
    },
    onChange: async (state) => {
      syncIslandSources();
      if (!state.grants.microphone) setDictationActive(false);
      if (!state.grants.screenContext) { screenTask.stop(); pointerRing?.hide(); pointerGuide?.hide(); }
      syncHelpMode();
      syncGestureTracking();
    },
    openSetup: async () => {
      showMainWindow();
      await mainWindow.loadURL(new URL("/desktop-setup?permissions=1", getAppUrl()).toString());
    },
  });

  app.commandLine.appendSwitch("disk-cache-dir", cachePath);
  registerEmergencyStopShortcut();
  dictationShortcutAvailable = registerDictationShortcut();
  screen.on("display-metrics-changed", positionDictationWindow);
  screen.on("display-added", positionDictationWindow);
  screen.on("display-removed", positionDictationWindow);
  registerRearvyProtocol();
  registerDesktopRequestHeaders();
  registerDesktopPermissionHandlers();
  meetingNotetaker = createMeetingNotetaker({
    app,
    BrowserWindow,
    ipcMain,
    session,
    desktopCapturer,
    screen,
    Notification,
    getAppUrl,
    isTrustedDesktopOrigin,
    preloadPath: path.join(__dirname, "meeting-preload.cjs"),
    showMainWindow,
    getMainWindow: () => mainWindow,
    log,
    isQuitting: () => isQuitting,
    // The dock renders Maria's notch; a prompt is only sent when it is ready to show it.
    sendToNotch: (channel, payload) => {
      if (channel === "desktop:meeting:silent-mode") {
        broadcastMeetingSilent(payload);
        return true;
      }
      return sendToDictationWindow(channel, payload);
    },
    isNotchSender: isDictationOverlaySender,
    globalShortcut,
  });
  meetingNotetaker.start();

  islandHub = createIslandHub({ send: sendToDictationWindow, log });
  // Other AI tools (Claude Code hooks, scripts) report "finished" or "waiting" here; the notch shows it.
  agentEvents = createAgentEvents({ hub: islandHub, log });
  agentEvents.start().catch((error) => log.warn?.("[Rearvy] Agent events listener did not start:", error?.message || error));
  publishUpdateActivity = createUpdateActivityPublisher(islandHub, { install: installDesktopUpdate });
  mediaBridge = createMediaBridge({
    hub: islandHub,
    isAllowed: () => allowsVoicePermission("mediaPlayback"),
    getRobot: () => {
      try {
        return require("robotjs");
      } catch {
        return null;
      }
    },
    log,
  });
  powerBridge = createPowerBridge({ hub: islandHub, isAllowed: () => allowsVoicePermission("powerStatus"), powerMonitor, log });
  syncIslandSources();
  publishUpdateActivity(updateState);

  // "Help when I'm stuck": opt-in, per app, local (see lib/help-mode.cjs).
  helpStore = createHelpStore({ filePath: path.join(app.getPath("userData"), "help-mode.json") });
  helpWatcher = createHelpWatcher({
    store: helpStore,
    isBlocked: () => dictationActive || dictationBusy,
    onNudge: offerHelp,
  });
  void helpStore.ready.then(syncHelpMode);

  // Maria's history lives inside her notch (double-click it). The shortcut opens or closes it there.
  try {
    if (!globalShortcut.register(ACTIVITY_PANEL_SHORTCUT, () => sendToDictationWindow("desktop:maria:history", { action: "toggle" }))) {
      log.warn(`[Rearvy] The history shortcut (${ACTIVITY_PANEL_SHORTCUT}) is already in use.`);
    }
  } catch (error) {
    log.warn("[Rearvy] Could not register the history shortcut:", error?.message || error);
  }

  // Work Twin capture: the app-focus timeline. It does nothing until the signed-in
  // session pushes settings that allow it (business enabled, notice acknowledged,
  // not paused), and it stores only masked events in a local buffer.
  {
    const workCaptureStore = createWorkCaptureStore({
      directory: path.join(app.getPath("userData"), "work-capture"),
    });
    workTimeline = createWorkTimeline({ store: workCaptureStore, log });
    // File activity: only folders the person chose, kept on this computer (never uploaded as a list).
    const workFolderListPath = path.join(app.getPath("userData"), "work-capture", "folders.json");
    const saveWorkFolders = (folders) => {
      try {
        require("fs").mkdirSync(path.dirname(workFolderListPath), { recursive: true });
        require("fs").writeFileSync(workFolderListPath, JSON.stringify(folders), { mode: 0o600 });
      } catch (error) {
        log.warn("[Rearvy] could not save the work folder list", error);
      }
    };
    workFileWatcher = createWorkFileWatcher({ store: workCaptureStore, log });
    try {
      workFileWatcher.setFolders(JSON.parse(require("fs").readFileSync(workFolderListPath, "utf8")));
    } catch {
      // No folders chosen yet.
    }
    workCaptureStore.prune();
    workCapturePruneTimer = setInterval(() => workCaptureStore.prune(), 60 * 60 * 1000);
    workCapturePruneTimer.unref?.();
    ipcMain.handle("desktop:work-capture:set-settings", (event, payload) => {
      const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
      if (!isTrustedDesktopOrigin(senderUrl)) return { ok: false };
      const settings = cleanWorkCaptureSettings(payload);
      workTimeline.setSettings(settings);
      workFileWatcher.setSettings(settings);
      return { ok: true, ...workTimeline.status() };
    });
    // The signed-in page uploads pending events (it holds the session token) and
    // then confirms which were taken; only confirmed events are deleted locally.
    ipcMain.handle("desktop:work-capture:folders:get", (event) => {
      const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
      if (!isTrustedDesktopOrigin(senderUrl)) return [];
      return workFileWatcher.getFolders();
    });
    // The person picks folders in a native dialog; an empty pick, or Cancel, changes nothing.
    ipcMain.handle("desktop:work-capture:folders:pick", async (event) => {
      const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
      if (!isTrustedDesktopOrigin(senderUrl)) return workFileWatcher.getFolders();
      const result = await dialog.showOpenDialog(mainWindow, {
        title: "Choose the folders your assistant may learn from",
        properties: ["openDirectory", "multiSelections"],
      });
      if (result.canceled || result.filePaths.length === 0) return workFileWatcher.getFolders();
      const accepted = workFileWatcher.setFolders([...workFileWatcher.getFolders(), ...result.filePaths]);
      saveWorkFolders(accepted);
      return accepted;
    });
    ipcMain.handle("desktop:work-capture:folders:clear", (event) => {
      const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
      if (!isTrustedDesktopOrigin(senderUrl)) return workFileWatcher.getFolders();
      workFileWatcher.setFolders([]);
      saveWorkFolders([]);
      return [];
    });
    ipcMain.handle("desktop:work-capture:peek", (event) => {
      const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
      if (!isTrustedDesktopOrigin(senderUrl)) return [];
      return workCaptureStore.peek(200);
    });
    ipcMain.handle("desktop:work-capture:done", (event, ids) => {
      const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
      if (!isTrustedDesktopOrigin(senderUrl)) return { removed: 0 };
      return { removed: workCaptureStore.remove(Array.isArray(ids) ? ids.slice(0, 200) : []) };
    });
    ipcMain.handle("desktop:work-capture:status", (event) => {
      const senderUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || "";
      if (!isTrustedDesktopOrigin(senderUrl)) return { running: false, capturing: false, configured: false };
      return workTimeline.status();
    });
  }
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    let responseHeaders = details.responseHeaders ? { ...details.responseHeaders } : {};

    if (RELAX_EMBED_HEADERS && !isTrustedDesktopOrigin(details.url)) {
      const headersToRemove = ["x-frame-options", "content-security-policy"];
      for (const key of Object.keys(responseHeaders)) {
        if (headersToRemove.includes(key.toLowerCase())) {
          delete responseHeaders[key];
        }
      }
    }

    responseHeaders = applyDesktopContentSecurityPolicy({
      responseHeaders,
      isPackaged: app.isPackaged,
      isLocalAppUrl: isLocalAppUrl(details.url),
      resourceType: details.resourceType,
    });

    callback({
      cancel: false,
      responseHeaders,
    });
  });
  Menu.setApplicationMenu(null);
  ensureBackgroundTray();
  try {
    const startupStatus = registerWindowsDockStartup(app);
    log.info(`[Rearvy] Windows dock startup: ${startupStatus}`);
  } catch (error) {
    log.warn("[Rearvy] Could not register dock startup:", error?.message || error);
  }

  ipcMain.handle("desktop-mcp-config", async () => {
    return await readDesktopConfig();
  });

  ipcMain.handle("desktop:update:get-state", async () => updateState);

  ipcMain.handle("desktop:local-api-port", async () => resolveLocalApiPortForRenderer());

  ipcMain.handle("desktop:get-capabilities", async () => ({
    appVersion: app.getVersion(),
    bridgeVersion: BRIDGE_VERSION,
    platform: process.platform,
    isPackaged: app.isPackaged,
    appUrl: getAppUrl(),
    terminal: true,
    localApi: {
      available: typeof localApiPort === "number",
      port: localApiPort,
    },
    sandbox: {
      path: getDesktopSandboxPath(),
      scope: desktopWorkspaceScope,
    },
    devicePermissions: {
      autoGrant: true,
      trustedOrigins: Array.from(getTrustedDesktopOrigins()),
      permissions: DESKTOP_PERMISSION_NAMES,
    },
    automation: true,
    browser: true,
    device: true,
  }));

  ipcMain.on("preload:loading", () => {
    log.info("[Rearvy] Preload script loaded");
  });

  ipcMain.on("preload:ready", (_event, data) => {
    log.info("[Rearvy] Preload bridge ready:", data);
  });

  const providerRequest = require("./lib/chat-providers.cjs").createProviders(path.join(app.getPath("userData"), "chat-providers"));
  ipcMain.handle("desktop:chat-provider", (event, payload) => {
    if (!isMainWindowSender(event)) throw new Error("Invalid provider requester.");
    return providerRequest(payload);
  });
  const partnerWorkspace = createPartnerWorkspaceLauncher(BrowserWindow, process.env.REARVY_DESKTOP_PARTNER_ISSUER);
  ipcMain.handle("desktop:partner-apps:close-all", (event) => {
    if (!isMainWindowSender(event)) throw new Error("Invalid workspace requester.");
    partnerWorkspace.closeAll();
  });
  ipcMain.handle("desktop:partner-apps:open", (event, payload) => {
    if (!isMainWindowSender(event)) throw new Error("Invalid workspace requester.");
    return partnerWorkspace.open(mainWindow, payload);
  });

  ipcMain.handle("desktop:system:open-external", async (_event, { url }) => {
    if (!isSafeOpenExternalUrl(url)) {
      throw new Error("Unsupported external URL protocol.");
    }

    await shell.openExternal(url);
    return { success: true };
  });

  ipcMain.handle("desktop:browser:get-connection-status", async () => {
    return await getBrowserConnectionStatus();
  });

  ipcMain.handle("desktop:browser:open-chrome-url", async (_event, { url }) => {
    return await openChromeInternalUrl(url);
  });

  ipcMain.handle("desktop:browser:open-browser-url", async (_event, { url }) => {
    return await openBrowserInternalUrl(url);
  });

  ipcMain.handle("desktop:browser:open-extension-options", async (_event, options) => {
    return await openExtensionOptionsPage(options || {});
  });

  ipcMain.handle("desktop:browser:open-extension-folder", async () => {
    return await openExtensionFolder();
  });

  ipcMain.handle("desktop:browser:copy-extension-path", async () => {
    return copyExtensionPath();
  });

  ipcMain.handle("desktop:browser:create-relay-pairing-code", async () => {
    return createBrowserRelayPairingCode();
  });

  ipcMain.handle("desktop:browser:get-relay-info", async () => {
    return getRelayInfo();
  });

  ipcMain.handle("desktop:workspace:get-scope", async () => {
    return desktopWorkspaceScope;
  });

  ipcMain.handle("desktop:workspace:bind-project-folder", async (_event, payload) => {
    return await bindDesktopProjectWorkspace(payload);
  });

  ipcMain.handle("desktop:workspace:activate-project-folder", async (_event, payload) => {
    return await activateDesktopProjectWorkspace(payload);
  });

  ipcMain.handle("desktop:workspace:set-scope", async (_event, scope) => {
    return await persistDesktopWorkspaceScope(scope);
  });

  ipcMain.handle("desktop:workspace:use-sandbox", async () => {
    return await useDesktopSandboxScope();
  });

  ipcMain.handle("desktop:workspace:pick-folder", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ["openDirectory", "createDirectory"],
      title: "Select Rearvy Desktop scope",
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { ...desktopWorkspaceScope, canceled: true };
    }

    const nextScope = await persistDesktopWorkspaceScope({
      mode: "folder",
      path: result.filePaths[0],
    });
    return {
      ...nextScope,
      canceled: false,
    };
  });

  ipcMain.handle("desktop:workspace:create-project", async (_event, payload) => {
    const projectName = typeof payload?.projectName === "string" && payload.projectName.trim()
      ? payload.projectName.trim()
      : "New Project";

    const safeName = projectName.replace(/[/\\?%*:|"<>]/g, "_").trim() || "New_Project";

    let baseDir = typeof payload?.basePath === "string" && payload.basePath.trim()
      ? path.resolve(payload.basePath)
      : path.join(app.getPath("documents"), "Rearvy Projects");

    const projectPath = path.join(baseDir, safeName);
    await fs.mkdir(projectPath, { recursive: true });

    const readmePath = path.join(projectPath, "README.md");
    try {
      await fs.access(readmePath);
    } catch {
      const desc = payload?.description || "This project was initialized from a Rearvy conversation to organize tasks, code, and documentation.";
      const readmeContent = `# ${projectName}\n\nProject created with Rearvy AI Operating System.\n\n## Overview\n${desc}\n\n## Structure\n- \`src/\` - Project source files\n- \`docs/\` - Documentation and research notes\n`;
      await fs.writeFile(readmePath, readmeContent, "utf8");
    }

    const srcDir = path.join(projectPath, "src");
    await fs.mkdir(srcDir, { recursive: true });

    const docsDir = path.join(projectPath, "docs");
    await fs.mkdir(docsDir, { recursive: true });

    const notesPath = path.join(docsDir, "notes.md");
    try {
      await fs.access(notesPath);
    } catch {
      await fs.writeFile(notesPath, `# Project Notes\n\n- Created: ${new Date().toLocaleString()}\n`, "utf8");
    }

    const nextScope = await persistDesktopWorkspaceScope({ mode: "folder", path: projectPath });

    return {
      ok: true,
      name: projectName,
      path: projectPath,
      scope: nextScope,
    };
  });

  ipcMain.handle("desktop:workspace:list-tree", async (_event, payload) => {
    let targetPath = typeof payload?.targetPath === "string" && payload.targetPath.trim()
      ? path.resolve(payload.targetPath)
      : desktopWorkspaceScope.path;

    if (!targetPath) {
      targetPath = path.join(app.getPath("documents"), "Rearvy Projects");
      await fs.mkdir(targetPath, { recursive: true });
      await persistDesktopWorkspaceScope({ mode: "folder", path: targetPath });
    }

    assertDesktopPathAllowed(targetPath);
    const tree = await buildDirectoryTree(targetPath, {
      maxDepth: payload?.maxDepth,
      maxEntries: payload?.maxEntries,
    });
    return {
      ok: true,
      rootPath: targetPath,
      rootName: path.basename(targetPath),
      tree,
    };
  });

  ipcMain.handle("desktop:workspace:create-file", async (_event, { filePath, content }) => {
    if (typeof filePath !== "string" || !filePath.trim()) {
      throw new Error("filePath is required");
    }
    const resolvedPath = path.isAbsolute(filePath)
      ? filePath
      : path.join(desktopWorkspaceScope.path || getDesktopSandboxPath(), filePath);
    assertDesktopPathAllowed(resolvedPath);
    await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
    await fs.writeFile(resolvedPath, content ?? "", "utf8");
    return { ok: true, path: resolvedPath };
  });

  ipcMain.handle("desktop:workspace:create-folder", async (_event, { folderPath }) => {
    if (typeof folderPath !== "string" || !folderPath.trim()) {
      throw new Error("folderPath is required");
    }
    const resolvedPath = path.isAbsolute(folderPath)
      ? folderPath
      : path.join(desktopWorkspaceScope.path || getDesktopSandboxPath(), folderPath);
    assertDesktopPathAllowed(resolvedPath);
    await fs.mkdir(resolvedPath, { recursive: true });
    return { ok: true, path: resolvedPath };
  });

  ipcMain.handle("desktop:workspace:delete-item", async (_event, { itemPath }) => {
    if (typeof itemPath !== "string" || !itemPath.trim()) {
      throw new Error("itemPath is required");
    }
    assertDesktopPathAllowed(itemPath);
    const itemStat = await fs.stat(itemPath);
    if (itemStat.isDirectory()) {
      await fs.rm(itemPath, { recursive: true, force: true });
    } else {
      await fs.unlink(itemPath);
    }
    return { ok: true };
  });

  ipcMain.handle("desktop:workspace:rename-item", async (_event, { oldPath, newPath }) => {
    if (typeof oldPath !== "string" || typeof newPath !== "string") {
      throw new Error("oldPath and newPath are required");
    }
    assertDesktopPathAllowed(oldPath);
    assertDesktopPathAllowed(newPath);
    await fs.rename(oldPath, newPath);
    return { ok: true };
  });

  ipcMain.handle("desktop:file:pick-open", async (_event, { filters }) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ["openFile", "openDirectory"],
      filters: Array.isArray(filters) ? filters : undefined,
      title: "Open file or folder",
    });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    return result.filePaths[0];
  });

  ipcMain.handle("desktop:file:pick-save", async (_event, { defaultPath, filters }) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath,
      filters: Array.isArray(filters) ? filters : undefined,
      title: "Save file as",
    });

    if (result.canceled || !result.filePath) {
      return null;
    }

    assertDesktopPathAllowed(result.filePath);
    return result.filePath;
  });

  ipcMain.handle("desktop:file:read-text", async (_event, { filePath }) => {
    if (typeof filePath !== "string" || !filePath.trim()) {
      throw new Error("filePath is required");
    }

    assertDesktopPathAllowed(filePath);
    return await fs.readFile(filePath, "utf8");
  });

  ipcMain.handle("desktop:file:write-text", async (_event, { filePath, content }) => {
    if (typeof filePath !== "string" || !filePath.trim()) {
      throw new Error("filePath is required");
    }

    assertDesktopPathAllowed(filePath);
    await fs.writeFile(filePath, content ?? "", "utf8");
    return { ok: true };
  });

  ipcMain.handle("desktop:clipboard:read-text", async () => clipboard.readText());

  ipcMain.handle("desktop:clipboard:write-text", async (_event, { text }) => {
    if (typeof text !== "string") {
      throw new Error("Clipboard text must be a string.");
    }

    if (Buffer.byteLength(text, "utf8") > 5 * 1024 * 1024) {
      throw new Error("Clipboard text exceeds the 5 MB desktop safety limit.");
    }

    clipboard.writeText(text);
    return { ok: true };
  });

  ipcMain.handle("desktop:dictation:get-shortcut", async (event) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    return {
      label: getDictationShortcutLabel(),
      available: dictationShortcutAvailable,
    };
  });

  ipcMain.handle("desktop:dictation:set-notch-visible", async (event, visible) => {
    if (
      process.platform !== "win32" ||
      !mainWindow ||
      mainWindow.isDestroyed() ||
      event?.sender !== mainWindow.webContents ||
      !isTrustedDesktopOrigin(new URL(event.sender.getURL()).origin)
    ) {
      throw new Error("Maria Notch visibility request rejected.");
    }
    if (typeof visible !== "boolean") {
      return { ok: false, reason: "invalid_state", visible: dictationWindowVisible };
    }

    setMariaNotchVisible(visible);
    return { ok: true, visible };
  });

  // Keep these IPC endpoints for older hosted docks, without opening a microphone.
  ipcMain.handle("desktop:dictation:start-wake-listening", async (event) => {
    if (!isDictationOverlaySender(event)) throw new Error("Maria wake request rejected from an untrusted renderer.");
    return { ok: false, reason: "Wake phrase detection is disabled. Click Ask Maria to start voice chat." };
  });
  ipcMain.handle("desktop:dictation:stop-wake-listening", async (event) => {
    if (!isDictationOverlaySender(event)) throw new Error("Maria wake request rejected from an untrusted renderer.");
    return { ok: true };
  });

  ipcMain.handle("desktop:dictation:set-active", async (event, active) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    if (typeof active !== "boolean") {
      return { ok: false, reason: "invalid_state", active: dictationActive };
    }
    if (!setDictationActive(active)) {
      return { ok: false, reason: "busy", active: dictationActive };
    }
    return { ok: true, active: dictationActive };
  });

  ipcMain.handle("desktop:dictation:set-busy", async (event, busy) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    if (typeof busy !== "boolean") {
      return { ok: false, reason: "invalid_state", busy: dictationBusy };
    }
    if (busy && !dictationStoppedForTranscription) {
      return { ok: false, reason: "no_stopped_recording", busy: dictationBusy };
    }

    dictationBusy = busy;
    if (busy) {
      dictationStoppedForTranscription = false;
      dictationActive = false;
    } else {
      dictationStoppedForTranscription = false;
    }
    sendDictationState();
    return { ok: true, busy: dictationBusy };
  });

  ipcMain.handle("desktop:dictation:set-mouse-passthrough", async (event, ignore, expanded) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    if (typeof ignore !== "boolean" || typeof expanded !== "boolean") {
      return { ok: false, reason: "invalid_state" };
    }

    return setDictationWindowMouseMode(ignore, expanded);
  });

  // Separate surfaces keep the space between the notch and its pills click-through.
  // A single rectangle remains supported for older renderers.
  ipcMain.handle("desktop:dictation:set-shape-region", async (event, region) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    const next = region === null ? null : normalizeDictationRegions(region);
    if (region !== null && !next) return { ok: false, reason: "invalid_region" };
    if (JSON.stringify(next) === JSON.stringify(dictationShapeRegion)) return { ok: true };

    dictationShapeRegion = next;
    return setDictationWindowMouseMode(dictationMouseMode.ignore, dictationMouseMode.expanded);
  });

  // "Point anywhere on your screen": the display under the cursor, with the
  // cursor's position in it. Runs only when the user's request leans on what
  // they are pointing at; nothing is captured in the background.
  ipcMain.handle("desktop:dictation:capture-pointer-context", async (event) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    if (!allowsVoicePermission("screenContext")) return { ok: false, reason: "screen_permission_required" };
    try {
      // desktopCapturer can occasionally hang; Maria must not wait on it forever.
      let captureTimer = null;
      const context = await Promise.race([
        captureGestureContext({ screen, desktopCapturer, gesture: voiceGestureTracker?.consume() }),
        new Promise((_resolve, reject) => {
          captureTimer = setTimeout(() => reject(new Error("The screen capture timed out.")), 8_000);
        }),
      ]).finally(() => clearTimeout(captureTimer));
      if (!allowsVoicePermission("screenContext")) return { ok: false, reason: "screen_permission_required" };
      if (context) lastCapturedDisplayId = context.displayId ?? null;
      return context ? { ok: true, ...context } : { ok: false, reason: "capture_unavailable" };
    } catch (error) {
      log.warn("[Rearvy] Pointer context capture failed:", error?.message || error);
      return { ok: false, reason: "capture_failed" };
    }
  });

  ipcMain.handle("desktop:dictation:pointer-ring", async (event, visible) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    if (typeof visible !== "boolean") return { ok: false, reason: "invalid_state" };
    if (visible && !allowsVoicePermission("screenContext")) return { ok: false, reason: "screen_permission_required" };
    if (!pointerRing) pointerRing = createPointerRing({ BrowserWindow, screen });
    if (visible) pointerRing.show();
    else pointerRing.hide();
    return { ok: true };
  });

  // Maria's guiding pointer: glides to the controls she named in her answer.
  // The renderer sends only fractional positions and short labels; the display
  // is the one captured last, so a model answer can never aim at another screen.
  ipcMain.handle("desktop:dictation:point-guide", async (event, targets, options) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    if (targets === null) {
      pointerGuide?.hide();
      return { ok: true };
    }
    // The tour of Maria's own notch points at her window, so it reads no screen content.
    const tour = options?.space === "dock-window";
    // A diagram Maria draws from knowledge reads nothing from the screen, so it needs no screen permission.
    const diagram = options?.space === "diagram";
    if (!tour && !diagram && !allowsVoicePermission("screenContext")) return { ok: false, reason: "screen_permission_required" };
    let origin = null;
    if (tour) {
      if (!dictationWindow || dictationWindow.isDestroyed()) return { ok: false, reason: "dock_unavailable" };
      const dock = dictationWindow.getBounds();
      origin = { x: dock.x, y: dock.y };
    }
    if (!pointerGuide) pointerGuide = createPointerGuide({ BrowserWindow, screen });
    const shown = pointerGuide.show({
      targets,
      displayId: diagram ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id : lastCapturedDisplayId,
      origin,
      diagram,
      backdrop: diagram && options?.backdrop === true,
    });
    return shown ? { ok: true } : { ok: false, reason: "invalid_targets" };
  });

  // "Open Excel": opening an app by name is not sensitive, so Maria does it straight away with no approval card.
  // Anything that is not a plain app name or a web page is refused here and goes through the normal approval.
  for (const event of ["lock-screen", "suspend"]) powerMonitor.on(event, () => screenTask.stop());
  app.on("before-quit", () => screenTask.stop());
  ipcMain.handle("desktop:dictation:screen-task", (event, text, uid) => {
    if (!isDictationOverlaySender(event)) throw new Error("Untrusted screen task request.");
    if (text === "stop screen task") return screenTask.stop();
    if (!allowsVoicePermission("screenContext")) return "Allow screen context in Rearvy voice setup.";
    const executor = getExecutor();
    if (executor?.computerSession?.active || executor?.currentWorkflow?.state === "running") {
      return "Wait for the active desktop workflow to finish.";
    }
    return screenTask.handle(text, uid);
  });

  ipcMain.handle("desktop:dictation:launch-app", async (event, action) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop launch request rejected from an untrusted renderer.");
    }
    const step = { id: "launch", name: "Open app", timeout: 20_000, action };
    if (!isSafeLaunchStep(step)) return { ok: false, reason: "not_allowed" };
    if (!getExecutor()) initializeAutomation(mainWindow, "default-user", "", { resolveWorkspaceScope: () => desktopWorkspaceScope, agentCursor });
    const executor = getExecutor();
    if (!executor) return { ok: false, reason: "executor_unavailable" };
    const label = String(action.appPath || action.target || "app").slice(0, 60);
    const result = await executor.startWorkflow({
      id: `maria_launch_${Date.now()}`,
      name: `Open ${label}`,
      source: "chat-tool",
      requiresApproval: false,
      steps: [step],
    });
    return result?.success === false ? { ok: false, reason: String(result.error || "failed").slice(0, 160) } : { ok: true };
  });

  // Maria runs a desktop workflow the chat planned. Only workflows that need no approval start here (mouse,
  // keyboard, opening apps); anything that does stays with the approval card in the main window.
  ipcMain.handle("desktop:dictation:run-workflow", async (event, workflow) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop workflow request rejected from an untrusted renderer.");
    }
    if (!workflow || typeof workflow !== "object") return { ok: false, reason: "invalid" };
    let normalized;
    try {
      normalized = normalizeDesktopWorkflow({ ...workflow, requiresApproval: false }, "default-user");
    } catch (error) {
      return { ok: false, reason: String(error?.message || "invalid").slice(0, 160) };
    }
    if (normalized.requiresApproval) return { ok: false, reason: "approval_required" };
    if (!getExecutor()) initializeAutomation(mainWindow, "default-user", "", { resolveWorkspaceScope: () => desktopWorkspaceScope, agentCursor });
    const executor = getExecutor();
    if (!executor) return { ok: false, reason: "executor_unavailable" };
    const result = await executor.startWorkflow({ ...workflow, requiresApproval: false });
    return result?.success === false ? { ok: false, reason: String(result.error || "failed").slice(0, 160) } : { ok: true };
  });

  // A window asks whether the silent copilot is on, so a late-loading or reloaded window never misses it.
  ipcMain.handle("desktop:meeting:silent-state", async (event) => {
    const fromDock = isDictationOverlaySender(event);
    const fromMain = event.sender === mainWindow?.webContents;
    if (!fromDock && !fromMain) throw new Error("Silent-state request rejected from an untrusted renderer.");
    return { active: meetingSilentActive };
  });

  // Maria reports what another AI is doing ("ChatGPT finished") so it shows in the notch like any other notice.
  ipcMain.handle("desktop:dictation:agent-notice", async (event, notice) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop notice request rejected from an untrusted renderer.");
    }
    const built = buildAgentActivity(notice);
    if (!built || !islandHub) return { ok: false };
    const id = built.activity.id;
    return { ok: islandHub.publish(built.activity, { ttlMs: built.ttlMs, actions: { dismiss: () => islandHub?.clear(id) } }) };
  });

  // Voice commands that turn help mode on or off. Only the dock may ask.
  ipcMain.handle("desktop:help:set-mode", async (event, request) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop help request rejected from an untrusted renderer.");
    }
    if (!helpStore) return { ok: false, reason: "unavailable" };
    if (request?.action === "off") {
      await helpStore.disableAll();
      syncHelpMode();
      return { ok: true, enabled: false, apps: [] };
    }
    if (request?.action !== "watch") return { ok: false, reason: "invalid_request" };
    if (!allowsVoicePermission("screenContext")) return { ok: false, reason: "screen_permission_required" };
    const named = typeof request.app === "string" ? cleanHelpLabel(request.app) : "";
    const name = normalizeHelpApp(named) ? named : await readForegroundAppName();
    if (!name) return { ok: false, reason: "no_app" };
    const saved = await helpStore.watch(name);
    syncHelpMode();
    return { ok: true, enabled: saved.enabled, app: name, apps: saved.apps };
  });

  ipcMain.handle("desktop:dictation:pointer-gesture-active", async (event, active) => {
    if (!isDictationOverlaySender(event)) throw new Error("Untrusted pointer gesture request.");
    if (typeof active !== "boolean") return { ok: false, reason: "invalid_state" };
    // Circling now also works for the hold-to-ask shortcut, so it is on whenever the
    // permissions allow, not only during a live voice session.
    syncGestureTracking();
    const enabled = allowsVoicePermission("screenContext") && dictationShortcutAvailable;
    return { ok: !active || enabled, ...(active && !enabled ? { reason: "gesture_unavailable" } : {}) };
  });

  // A file card shows its file in Explorer. The path is checked here: it must
  // be an existing absolute path inside the user's own profile folders.
  ipcMain.handle("desktop:dictation:reveal-path", async (event, target) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    const safePath = getRevealablePath(target);
    if (!safePath) return { ok: false, reason: "path_not_allowed" };
    shell.showItemInFolder(safePath);
    return { ok: true };
  });

  ipcMain.handle("desktop:dictation:open-link", async (event, url) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    const safeUrl = getOpenableUrl(url);
    if (!safeUrl) return { ok: false, reason: "url_not_allowed" };
    await shell.openExternal(safeUrl);
    return { ok: true };
  });

  ipcMain.handle("desktop:dictation:copy-text", (event, text) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    if (!dictationBusy || dictationActive) {
      return { ok: false, error: "Stop dictation before copying the transcript." };
    }
    if (typeof text !== "string" || !text.trim() || Buffer.byteLength(text, "utf8") > 5 * 1024 * 1024) {
      return { ok: false, error: "The transcript is empty or exceeds the clipboard size limit." };
    }
    clipboard.writeText(text);
    return { ok: true };
  });

  ipcMain.handle("desktop:dictation:insert-text", async (event, text) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    if (!allowsVoicePermission("textInsertion")) return { ok: false, reason: "text_permission_required", error: "Allow text insertion in Rearvy voice setup." };
    if (!dictationBusy) {
      return { ok: false, reason: "dictation_not_ready" };
    }
    if (!(await waitForDictationPasteKeysReleased())) {
      return {
        ok: false,
        reason: "shortcut_keys_held",
        error: `Release ${DICTATION_SHORTCUT_LABEL} before Rearvy pastes. Dictate again to retry.`,
      };
    }
    // The dock can close or reset while the user is still holding keys.
    if (!dictationBusy || !isDictationOverlaySender(event)) {
      return { ok: false, reason: "dictation_not_ready" };
    }
    if (!allowsVoicePermission("textInsertion")) return { ok: false, reason: "text_permission_required" };
    try {
      const robot = require("robotjs");
      return pasteDictationText({ text, clipboard, robot, platform: process.platform });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.warn("[Rearvy] Desktop dictation text insertion failed:", message);
      return { ok: false, reason: "insert_failed", error: message };
    }
  });

  ipcMain.handle("desktop:dictation:open-rearvy", async (event, chatId) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    if (chatId !== undefined && chatId !== null) {
      if (typeof chatId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(chatId)) {
        return { ok: false, reason: "invalid_chat_id" };
      }
    }

    try {
      showMainWindow();
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, reason: "window_unavailable" };
      }
      if (chatId) {
        await mainWindow.loadURL(new URL(`/chat/${encodeURIComponent(chatId)}`, getAppUrl()).toString());
      }
      showMainWindow();
      return { ok: true };
    } catch (error) {
      log.warn("[Rearvy] Could not open the voice chat:", error?.message || error);
      return { ok: false, reason: "navigation_failed" };
    }
  });

  ipcMain.handle("desktop:dictation:cancel-main-speech", async (event) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send("desktop:assistant-voice:cancel");
    }
    return { ok: true };
  });

  ipcMain.handle("desktop:dictation:open-memory", async (event) => {
    if (!isDictationOverlaySender(event)) {
      throw new Error("Desktop dictation request rejected from an untrusted renderer.");
    }

    try {
      showMainWindow();
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { ok: false, reason: "window_unavailable" };
      }

      await mainWindow.loadURL(new URL("/work/memory", getAppUrl()).toString());
      showMainWindow();
      return { ok: true };
    } catch (error) {
      log.warn("[Rearvy] Could not open the Memory page:", error?.message || error);
      return { ok: false, reason: "navigation_failed" };
    }
  });

  ipcMain.handle("desktop:assistant-voice:cancel-overlay", async (event) => {
    if (!isMainWindowSender(event)) {
      throw new Error("Assistant voice request rejected from an untrusted renderer.");
    }

    if (
      dictationWindow &&
      !dictationWindow.isDestroyed() &&
      !dictationWindow.webContents.isDestroyed()
    ) {
      dictationWindow.webContents.send("desktop:assistant-voice:cancel");
    }
    return { ok: true };
  });

  ipcMain.on("desktop:dictation:renderer-ready", (event) => {
    if (isDictationOverlaySender(event)) {
      sendDictationState();
      islandHub?.resend();
    }
  });

  ipcMain.handle("desktop:island:action", async (event, payload) => {
    if (!isDictationOverlaySender(event)) throw new Error("Untrusted island request.");
    const activityId = typeof payload?.activityId === "string" ? payload.activityId.slice(0, 100) : "";
    const action = typeof payload?.action === "string" ? payload.action.slice(0, 32) : "";
    if (!islandHub || !activityId || !action) return { ok: false, reason: "unsupported" };
    return islandHub.handleAction(activityId, action);
  });

  ipcMain.handle("desktop:island:set-focus", (event, focused) => {
    if (!isDictationOverlaySender(event)) throw new Error("Untrusted island request.");
    return setIslandFocus(focused === true);
  });

  // Evidence and task links the island offers open inside Rearvy, never at an arbitrary path.
  ipcMain.handle("desktop:island:open-path", async (event, target) => {
    if (!isDictationOverlaySender(event)) throw new Error("Untrusted island request.");
    if (!isIslandAppPath(target)) return { ok: false, reason: "invalid_path" };
    try {
      showMainWindow();
      if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, reason: "window_unavailable" };
      await mainWindow.loadURL(new URL(target, getAppUrl()).toString());
      showMainWindow();
      return { ok: true };
    } catch (error) {
      log.warn("[Rearvy] Could not open the island link:", error?.message || error);
      return { ok: false, reason: "navigation_failed" };
    }
  });

  ipcMain.handle("desktop:island:get-activities", (event) => {
    if (!isDictationOverlaySender(event)) throw new Error("Untrusted island request.");
    return islandHub ? islandHub.snapshot() : [];
  });

  ipcMain.handle("desktop:notification:show", async (event, { title, body }) => {
    if (!isMainWindowSender(event) && !isDictationOverlaySender(event)) throw new Error("Untrusted desktop notification request.");
    if (!allowsVoicePermission("notifications")) return { ok: false, reason: "notification_permission_required" };
    if (!Notification.isSupported()) {
      return { ok: false, reason: "unsupported" };
    }

    const notification = new Notification({
      title: typeof title === "string" && title.trim() ? title : "Rearvy",
      body: typeof body === "string" ? body : "",
    });
    notification.show();
    return { ok: true };
  });

  const renderVoiceNote = createWindowsVoiceNoteRenderer();
  if (process.platform === "win32") {
    const { runWindowsHelper, deviceFact } = require("./lib/windows-perception.cjs");
    ipcMain.handle("desktop:windows:ocr", (event, bytes) => {
      if (!isMainWindowSender(event)) throw Error("Untrusted OCR request.");
      return runWindowsHelper("ocr", bytes);
    });
    ipcMain.handle("desktop:windows:device-fact", (event, kind) => {
      if (!isMainWindowSender(event)) throw Error("Untrusted device question.");
      return deviceFact(kind);
    });
    ipcMain.handle("desktop:windows:transcribe", async (event, bytes) => {
      const allowed = () => (isMainWindowSender(event) || isDictationOverlaySender(event)) &&
        allowsVoicePermission("microphone");
      if (!allowed()) throw Error("Microphone access is required.");
      const text = await runWindowsHelper("speech", bytes);
      if (!allowed()) throw Error("Microphone permission changed.");
      return text;
    });
  }
  ipcMain.handle("desktop:system:render-voice-note", (event, text) => {
    if (!isMainWindowSender(event)) throw new Error("Voice notes are available only in the Rearvy window.");
    return renderVoiceNote(text);
  });

  ipcMain.handle("desktop:system:capture-screen", async (event, opts = {}) => {
    if (!isMainWindowSender(event)) {
      throw new Error("Screen capture is only available to a trusted Rearvy renderer.");
    }
    if (!allowsVoicePermission("screenContext")) throw new Error("Allow screen context in Rearvy voice setup.");

    const targetApp = typeof opts === "string" ? opts : opts?.targetApp || opts?.app || null;
    const sources = await desktopCapturer.getSources({
      types: ["window", "screen"],
      thumbnailSize: { width: 1920, height: 1080 },
      fetchWindowIcons: false,
    });

    if (!allowsVoicePermission("screenContext")) throw new Error("Screen context permission was revoked.");

    if (targetApp && Array.isArray(sources)) {
      const cleanTarget = String(targetApp).toLowerCase().trim();
      const matchingWindow = sources.find(
        (s) => s.id?.startsWith("window:") && s.name && s.name.toLowerCase().includes(cleanTarget)
      );
      if (matchingWindow && matchingWindow.thumbnail && typeof matchingWindow.thumbnail.toDataURL === "function") {
        const url = matchingWindow.thumbnail.toDataURL();
        if (url && !matchingWindow.thumbnail.isEmpty?.()) {
          return url;
        }
      }
    }

    const screenSource = sources.find((s) => s.id?.startsWith("screen:")) || sources[0];
    return screenSource ? screenSource.thumbnail.toDataURL() : null;
  });

  ipcMain.handle("desktop:device:list-serial-ports", listSerialPorts);

  ipcMain.handle("desktop:system:reveal-in-folder", async (event, { filePath }) => {
    assertDesktopPathAllowed(filePath);
    shell.showItemInFolder(filePath);
    return { success: true };
  });

  // Receive forwarded console logs from renderer preload and print them in main logs
  ipcMain.on('preload:console', (event, level, message) => {
    try {
      const out = `[Renderer:${level}] ${message}`;
      if (level === 'error') {
        log.error(out);
      } else if (level === 'warn') {
        log.warn(out);
      } else {
        log.info(out);
      }
    } catch (e) {
      log.info('[Renderer] (failed to log forwarded message)');
    }
  });

  ipcMain.handle("desktop:open-devtools", (event) => {
    const webContents = event.sender;
    webContents.openDevTools({ mode: "detach" });
    return { success: true };
  });

  ipcMain.handle("desktop:update:check", async () => {
    return await checkForDesktopUpdates();
  });

  ipcMain.handle("desktop:update:download", async () => {
    return await downloadDesktopUpdate();
  });

  ipcMain.handle("desktop:update:install", async () => installDesktopUpdate());

  // Approval-gated desktop workflows are available only to Rearvy's trusted
  // local/packaged origins; an embedded or remote renderer cannot invoke OS control.
  setupAutomationIPC(ipcMain, {
    isTrustedSender: (event) => {
      const senderUrl = event?.sender?.getURL?.() || "";
      try {
        return isTrustedDesktopOrigin(new URL(senderUrl).origin);
      } catch {
        return false;
      }
    },
  });

  setupComputerUseIPC({
    ipcMain, electron: { screen, desktopCapturer, nativeImage }, packaged: app.isPackaged,
    getOrigin: () => app.isPackaged
      ? new URL(process.env.REARVY_COMPUTER_USE_API_ORIGIN || "https://www.rearvy.com").origin
      : new URL(getAppUrl()).origin,
    getExecutor: () => {
      if (!getExecutor()) initializeAutomation(mainWindow, "default-user", "", { resolveWorkspaceScope: () => desktopWorkspaceScope, agentCursor });
      return getExecutor();
    },
    isTrustedSender: event => {
      if (isDictationOverlaySender(event)) return true;
      return event.sender === mainWindow?.webContents && isTrustedDesktopOrigin(new URL(event.sender.getURL()).origin);
    },
    // Only what the notch needs: never the screenshot or the task's logs.
    onBroadcast: state => sendToDictationWindow("desktop:computer-use:island-state", {
      userId: state.userId,
      sessionId: state.sessionId,
      chatId: state.chatId,
      state: state.state,
      currentStepName: state.currentStepName,
      completedSteps: Array.isArray(state.completedSteps)
        ? state.completedSteps.slice(-6).map(step => typeof step === "string" ? step : step?.name ?? step?.label ?? "")
        : [],
      startedAt: state.startedAt,
      summary: state.summary,
      error: state.error,
    }),
    openReview: state => {
      showMainWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        void mainWindow.loadURL(new URL(`/chat/${encodeURIComponent(state.chatId)}`, getAppUrl()).toString());
      }
    },
  });

  initializeDesktopUpdater();

  async function initializeLocalAPI() {
    try {
      apiStartAttempts++;
      log.info(`[Rearvy] Attempting to start local API (attempt ${apiStartAttempts}/${maxApiAttempts})...`);
      
      const serverInfo = await startOrReuseLocalApi();
      localApiPort = serverInfo.port;
      log.info(`[Rearvy] ✓ Local API started successfully on port ${localApiPort}`);
      
      // Notify renderer processes that the local API port is now available
      broadcastLocalApiPort();
      return true;
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      const fullError = error instanceof Error ? error.stack : String(error);
      
      log.error(`[Rearvy] ✗ Failed to start local API (attempt ${apiStartAttempts}/${maxApiAttempts}):`, errorMsg);
      log.error(`[Rearvy] Full error:`, fullError);
      
      if (apiStartAttempts < maxApiAttempts) {
        log.info(`[Rearvy] Retrying in 2 seconds...`);
        await new Promise(resolve => setTimeout(resolve, 2000));
        return initializeLocalAPI();
      }
      
      log.error(`[Rearvy] ✗ Failed to start local API after ${maxApiAttempts} attempts`);
      return false;
    }
  }
  
  void initializeLocalAPI().then((apiInitialized) => {
    if (!apiInitialized && mainWindow && !mainWindow.isDestroyed()) {
      log.error("[Rearvy] Local API initialization failed; Automation features will not work");
    }
  });

  void startBrowserRelayServer()
    .then((relayInfo) => {
      log.info(`[Rearvy] Browser relay started on port ${relayInfo.port}`);
    })
    .catch((error) => {
      log.error("[Rearvy] Browser relay failed to start:", error);
    });


  log.info("[Rearvy] About to create main window...");

  // Resolve the runtime origin before either window navigates.
  const waitForAppAtStartup = process.env.REARVY_DESKTOP_WAIT_FOR_APP_URL !== "0";

  const startWebsiteRuntime = () =>
    startLocalWebsiteRuntime({
      autoStartWebsite: DESKTOP_AUTO_START_WEBSITE,
      defaultPackagedAppUrl: DEFAULT_PACKAGED_APP_URL,
      defaultPackagedWebPort: DEFAULT_PACKAGED_WEB_PORT,
      isPackaged: app.isPackaged,
      projectRoot,
      userDataPath: app.getPath("userData"),
      websiteRoot: getPackagedWebsiteRoot(),
    })
      .then((started) => {
        if (started === false && app.isPackaged) {
          const remoteFallback =
            process.env.REARVY_DESKTOP_REMOTE_FALLBACK_URL ||
            process.env.REARVY_REMOTE_APP_URL ||
            "https://www.rearvy.com";
          process.env.REARVY_DESKTOP_APP_URL = remoteFallback;
          log.warn(`[Rearvy] Local website runtime did not start; falling back to remote URL: ${remoteFallback}`);
        }
        return started;
      })
      .catch((e) => {
        log.error("[Rearvy] startLocalWebsiteRuntime error (background):", e);
        return false;
      });

  const packagedDockOnlyLaunch = app.isPackaged && isDockOnlyLaunch(process.argv);
  const runtimeStarted = await startWebsiteRuntime();

  let appUrl = getAppUrl();
  const useLocalBuild = !app.isPackaged && process.env.REARVY_DESKTOP_USE_BUILD === "1";
  if (useLocalBuild) {
    const ready = runtimeStarted && await Promise.all(
      [appUrl, new URL("/dictation-overlay", appUrl).href].map(url =>
        waitForUrl(url, 45000, 300, { requireRearvy: true, requireRearvySignature: true }))
    );
    if (!ready || !ready.every(Boolean)) {
      dialog.showErrorBox("Rearvy", "The local Rearvy build could not start. Check the website build and try again.");
      app.quit();
      return;
    }
  }
  log.info(`[Rearvy] App URL resolved to: ${appUrl}, app.isPackaged=${app.isPackaged}, autoStartWebsite=${DESKTOP_AUTO_START_WEBSITE}`);

  const { keepLocal, startupUrlWaitMs } = websiteStartupPolicy({
    isPackaged: app.isPackaged,
    isLocal: isLocalAppUrl(appUrl),
    runtimeStarted,
    dockOnly: packagedDockOnlyLaunch,
  });
  let deferDictationDock = false;
  const dockReadinessUrl = packagedDockOnlyLaunch && isLocalAppUrl(appUrl)
    ? new URL("/dictation-overlay", appUrl).toString()
    : appUrl;
  try {
    if (app.isPackaged && shouldWaitForAppUrl(appUrl) && waitForAppAtStartup) {
      log.info(`[Rearvy] (startup) Waiting up to ${startupUrlWaitMs / 1000}s for app URL: ${dockReadinessUrl}`);
      const ready = await Promise.race([
        waitForUrl(dockReadinessUrl, startupUrlWaitMs, 250, { requireRearvy: true }),
        new Promise((res) => setTimeout(() => res(false), startupUrlWaitMs)),
      ]);

      if (!ready) {
        if (keepLocal) {
          // The remote website may not match this installed build's dock bridge.
          // Keep retrying the bundled dock instead of showing a stale overlay.
          deferDictationDock = true;
          log.warn(`[Rearvy] (startup) Local app was not ready within ${startupUrlWaitMs / 1000}s; retrying in the background.`);
        } else {
          const remoteFallback =
            process.env.REARVY_DESKTOP_REMOTE_FALLBACK_URL ||
            process.env.REARVY_REMOTE_APP_URL ||
            "https://www.rearvy.com";

          if (appUrl !== remoteFallback) {
            log.warn(`[Rearvy] (startup) App URL unreachable within ${startupUrlWaitMs / 1000}s; switching to remote fallback: ${remoteFallback}`);
            process.env.REARVY_DESKTOP_APP_URL = remoteFallback;
            appUrl = getAppUrl();
            log.info(`[Rearvy] (startup) New appUrl: ${appUrl}`);
          }
        }
      } else {
        log.info(`[Rearvy] (startup) App URL reachable: ${dockReadinessUrl}`);
      }
    }
  } catch (e) {
    log.error('[Rearvy] (startup) health-check failed:', e);
  }

  // Non-blocking health check: if configured, perform a background wait with
  // logging but do NOT prevent the main window from showing quickly.
  if (!useLocalBuild && shouldWaitForAppUrl(appUrl) && waitForAppAtStartup) {
    (async () => {
      try {
        const appUrlWaitMs = keepLocal ? 60000 : app.isPackaged ? 5000 : 30000;
        log.info(`[Rearvy] (background) Waiting up to ${appUrlWaitMs / 1000}s for app URL: ${appUrl}`);
        const ready = await Promise.race([
          waitForUrl(appUrl, appUrlWaitMs, 500, { requireRearvy: true }),
          new Promise((res) => setTimeout(() => res(false), appUrlWaitMs)),
        ]);
        if (ready) {
          log.info(`[Rearvy] (background) App URL is available: ${appUrl}`);
          if (!app.isPackaged && mainWindow && !mainWindow.isDestroyed()) {
            const currentUrl = mainWindow.webContents.getURL();
            if (!currentUrl || currentUrl.startsWith("chrome-error://") || lastMainFrameLoadFailedUrl === appUrl) {
              log.info(`[Rearvy] (background) Reloading app URL after website startup: ${appUrl}`);
              lastMainFrameLoadFailedUrl = null;
              void mainWindow.loadURL(desktopSetupLaunchUrl(appUrl, voicePermissionStore.snapshot()));
            }
          }
        } else {
          log.warn(`[Rearvy] (background) App URL not ready within ${appUrlWaitMs / 1000}s: ${appUrl}`);
          const remoteFallback =
            process.env.REARVY_DESKTOP_REMOTE_FALLBACK_URL ||
            process.env.REARVY_REMOTE_APP_URL ||
            "https://www.rearvy.com";
          // Both windows must stay on the bundled origin while it warms up.
          if (applyBackgroundWebsiteFallback({
            isPackaged: app.isPackaged,
            keepLocal,
            appUrl,
            remoteFallback,
          })) {
            log.info(`[Rearvy] (background) attempting remote fallback: ${remoteFallback}`);
          }
        }
      } catch (e) {
        log.error("[Rearvy] (background) Error while waiting for app URL:", e);
      }
    })();
  } else if (shouldWaitForAppUrl(appUrl) && !waitForAppAtStartup) {
    log.info('[Rearvy] Skipping wait for app URL at startup (REARVY_DESKTOP_WAIT_FOR_APP_URL=0)');
  }

  // Windows login starts only the dock. A normal launch or shortcut opens the
  // main window, including when a dock-only instance is already running.
  desktopStartupComplete = true;
  if (!isDockOnlyLaunch(process.argv) || pendingManualOpen) {
    createMainWindow();
  }
  pendingManualOpen = false;
  if (deferDictationDock) {
    void (async () => {
      const overlayUrl = new URL("/dictation-overlay", appUrl).href;
      while (!isQuitting && !dictationWindow) {
        if (await waitForUrl(overlayUrl, 30000, 1000, { requireRearvy: true })) {
          if (!isQuitting && !dictationWindow) createDictationWindow();
          return;
        }
        log.warn("[Rearvy] Local dictation dock is still unavailable; retrying.");
      }
    })();
  } else {
    createDictationWindow();
  }
  setupTerminalIPC(ipcMain, {
    isTrustedSender: (event) => {
      const senderUrl = event?.sender?.getURL?.() || "";
      try {
        return isTrustedDesktopOrigin(new URL(senderUrl).origin);
      } catch {
        return false;
      }
    },
  });

  setupAgentDesktopIPC(ipcMain, {
    isTrustedSender: (event) => {
      const senderUrl = event?.sender?.getURL?.() || "";
      try {
        return isTrustedDesktopOrigin(new URL(senderUrl).origin);
      } catch {
        return false;
      }
    },
  });
  // Web API jobs (API Anything): only the main window claims and runs them.
  setupWebApiIPC(ipcMain, {
    isTrustedSender: (event) => {
      try {
        return event.sender === mainWindow?.webContents && isTrustedDesktopOrigin(new URL(event.sender.getURL()).origin);
      } catch {
        return false;
      }
    },
    getUserDataDir: () => app.getPath("userData"),
    log,
  });
  // Paired-PC jobs (Work processes, mission commands and reads): only the main window claims them.
  localJobRunner = new LocalJobRunner({
    getExecutor: () => {
      if (!getExecutor()) initializeAutomation(mainWindow, "default-user", "", { resolveWorkspaceScope: () => desktopWorkspaceScope, agentCursor });
      return getExecutor();
    },
    openExternal: (url) => shell.openExternal(url),
  });
  setupLocalJobIPC(ipcMain, {
    isTrustedSender: (event) => {
      try {
        return event.sender === mainWindow?.webContents && isTrustedDesktopOrigin(new URL(event.sender.getURL()).origin);
      } catch {
        return false;
      }
    },
    getUserDataDir: () => app.getPath("userData"),
    runner: localJobRunner,
    log,
  });
  // The user's own Windows computer (a Windows VM in Docker on this PC): only the main window drives it.
  setupWindowsComputerIPC(ipcMain, {
    isTrustedSender: (event) => {
      try {
        return event.sender === mainWindow?.webContents && isTrustedDesktopOrigin(new URL(event.sender.getURL()).origin);
      } catch {
        return false;
      }
    },
    nativeImage,
  });
  updateBackgroundTrayMenu();
  log.info("[Rearvy] Desktop windows initialized successfully");

  app.on("activate", () => {
    requestMainWindow();
    createDictationWindow();
  });

  log.info("[Rearvy] whenReady handler completed successfully");
});

app.on("before-quit", () => {
  voiceGestureTracker?.clear();
  voiceGestureTrail?.hide();
  log.info("[Rearvy] before-quit event fired");
  androidLink.dispose();
  localJobRunner?.stopAll();
  meetingNotetaker?.stop();
  workTimeline?.stop();
  workFileWatcher?.stop();
  if (workCapturePruneTimer) clearInterval(workCapturePruneTimer);
  isQuitting = true;
  dictationActive = false;
  dictationBusy = false;
  dictationStoppedForTranscription = false;
  pointerRing?.hide();
  pointerGuide?.hide();
  if (helpTimer) clearInterval(helpTimer);
  helpProbe?.stop?.();
  dictationShortcutController?.reset();
  dictationShortcutController = null;
  askShortcutController?.reset();
  askShortcutController = null;
  dictationModifierTracker?.reset();
  dictationModifierTracker = null;
  try {
    dictationKeyboardHook?.stop();
  } catch (error) {
    log.warn("[Rearvy] Could not stop the global dictation shortcut hook:", error?.message || error);
  }
  dictationKeyboardHook = null;
  cleanupAutomation();
  globalShortcut.unregister(EMERGENCY_STOP_SHORTCUT);
  globalShortcut.unregisterAll();

  if (updateIntervalHandle) {
    clearInterval(updateIntervalHandle);
    updateIntervalHandle = null;
  }

  stopLocalWebsiteRuntime();
  stopLocalServer();
  stopBrowserRelayServer();

  if (backgroundTray) {
    backgroundTray.destroy();
    backgroundTray = null;
  }

  mediaBridge?.stop();
  powerBridge?.stop();
  agentEvents?.stop();
  islandHub?.dispose();

  if (dictationWindow && !dictationWindow.isDestroyed()) {
    dictationWindow.destroy();
    dictationWindow = null;
  }
});

// Handle deep links on macOS
app.on("open-url", (event, url) => {
  log.info("[Rearvy] open-url event fired");
  event.preventDefault();
  handleProtocolUrl(url);
});

app.on("child-process-gone", (event, details) => {
  log.warn(`[Rearvy] Child process gone: type=${details.type}, reason=${details.reason}, exitCode=${details.exitCode}`);
});

app.on("render-process-gone", (event, webContents, details) => {
  log.warn(`[Rearvy] Render process gone: reason=${details.reason}, exitCode=${details.exitCode}`);
});

app.on("window-all-closed", () => {
  log.info("[Rearvy] window-all-closed event fired");
  if (!dictationWindow || dictationWindow.isDestroyed()) {
    app.quit();
  }
});
