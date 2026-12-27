"use strict";

const fs = require("node:fs");
const path = require("node:path");

const { createMeetingMonitor, probeWindows } = require("./meeting-detector.cjs");
const { createMeetingStore } = require("./meeting-store.cjs");

const SETTINGS_FILE = "meeting-notetaker.json";
const PROMPT_ROUTE = "/meeting-prompt";
const RECORDER_ROUTE = "/meeting-recorder";
const COPILOT_ROUTE = "/meeting-copilot";
const COPILOT_TOGGLE_SHORTCUT = "CommandOrControl+Alt+H";
const COPILOT_WIDTH = 380;
const COPILOT_MIN_HEIGHT = 56;
const COPILOT_MAX_HEIGHT = 760;
const COPILOT_KINDS = new Set(["pricing", "fact_check", "answer", "suggestion"]);
const SNOOZE_MS = 2 * 60_000;
const PROMPT_VISIBLE_MS = 45_000;

const DEFAULT_SETTINGS = Object.freeze({
  /** Watch for meetings and offer the notetaker. */
  enabled: true,
  /**
   * Start without asking. Off by default: recording other people needs their
   * consent, so the owner has to opt in knowingly.
   */
  autoStart: false,
  /** Stop recording shortly after the meeting ends. */
  autoStop: true,
  /**
   * Silent copilot: when a meeting starts, listen on its own and show private
   * suggestions in a window that screen sharing and recording cannot capture.
   * Off by default; it implies starting without a prompt, so the owner has to
   * opt in knowingly (and tell the people they meet with where the law requires).
   */
  copilot: false,
});

function normalizeSettings(value) {
  const input = value && typeof value === "object" ? value : {};
  return {
    enabled: typeof input.enabled === "boolean" ? input.enabled : DEFAULT_SETTINGS.enabled,
    autoStart: typeof input.autoStart === "boolean" ? input.autoStart : DEFAULT_SETTINGS.autoStart,
    autoStop: typeof input.autoStop === "boolean" ? input.autoStop : DEFAULT_SETTINGS.autoStop,
    copilot: typeof input.copilot === "boolean" ? input.copilot : DEFAULT_SETTINGS.copilot,
  };
}

/** Text safe to put in a URL query and show in a title: no control characters, bounded. */
function cleanLabel(value, fallback, max = 80) {
  const text = String(value || "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return (text || fallback).slice(0, max);
}

/** Cards from the recorder, reduced to the fields the overlay draws. */
function sanitizeCards(value) {
  if (!Array.isArray(value)) return [];
  const cards = [];
  for (const entry of value.slice(0, 6)) {
    if (!entry || typeof entry !== "object" || !COPILOT_KINDS.has(entry.kind)) continue;
    const title = cleanLabel(entry.title, "", 60);
    const body = cleanLabel(entry.body, "", 360);
    if (!title || !body) continue;
    cards.push({
      id: cleanLabel(entry.id, `${Date.now()}-${cards.length}`).slice(0, 60),
      kind: entry.kind,
      title,
      body,
    });
  }
  return cards;
}

/**
 * The meeting notetaker: watches for meetings, offers to take notes, and hosts
 * the recorder. The recorder itself is a Rearvy page (so it is signed in and
 * streams to the transcription service with a short-lived token); this module
 * only detects, shows the two small windows, grants system-audio capture to the
 * recorder window and nothing else, and keeps the settings.
 */
/** Tells Maria to be silent, once per change; asking for what is already true sends nothing. */
function createSilentGate(send) {
  let active = false;
  return {
    set(next) {
      const value = next === true;
      if (active === value) return false;
      active = value;
      send({ active });
      return true;
    },
    get active() {
      return active;
    },
  };
}

function createMeetingNotetaker({
  app,
  BrowserWindow,
  ipcMain,
  session,
  desktopCapturer,
  screen,
  Notification,
  getAppUrl,
  isTrustedDesktopOrigin,
  preloadPath,
  showMainWindow,
  getMainWindow,
  log,
  isQuitting,
  sendToNotch = () => false,
  isNotchSender = () => false,
  globalShortcut = null,
}) {
  const settingsPath = path.join(app.getPath("userData"), SETTINGS_FILE);
  // Notes live only in this folder; no handler below sends them anywhere.
  const notes = createMeetingStore(path.join(app.getPath("userData"), "meetings"));
  let settings = { ...DEFAULT_SETTINGS };
  let promptWindow = null;
  let notchPromptShown = false;
  let recorderStatus = null;
  let recorderWindow = null;
  let copilotWindow = null;
  let copilotHidden = false;
  let copilotShortcutOn = false;
  let promptTimer = null;
  let monitor = null;
  let recording = false;
  let handlersRegistered = false;

  function loadSettings() {
    try {
      settings = normalizeSettings(JSON.parse(fs.readFileSync(settingsPath, "utf8")));
    } catch {
      settings = { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings() {
    try {
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), "utf8");
    } catch (error) {
      log.warn("[Notetaker] Could not save settings:", error?.message || error);
    }
  }

  function ownExes() {
    return [process.execPath, app.getPath("exe")];
  }

  function appOrigin() {
    return new URL(getAppUrl()).origin;
  }

  function isOurPage(webContents, route) {
    try {
      const url = new URL(webContents.getURL());
      return (
        url.origin === appOrigin() &&
        url.pathname.replace(/\/$/, "") === route &&
        isTrustedDesktopOrigin(url.toString())
      );
    } catch {
      return false;
    }
  }

  function senderRoute(event) {
    try {
      const url = new URL(event?.senderFrame?.url || event?.sender?.getURL?.() || "");
      if (url.origin !== appOrigin() || !isTrustedDesktopOrigin(url.toString())) return null;
      return url.pathname.replace(/\/$/, "");
    } catch {
      return null;
    }
  }

  /** Only Rearvy's own pages may drive the notetaker. */
  function assertTrusted(event) {
    const route = senderRoute(event);
    if (!route) throw new Error("Notetaker request rejected from an untrusted renderer.");
    return route;
  }

  function alive(window) {
    return Boolean(window) && !window.isDestroyed() && !window.webContents.isDestroyed();
  }

  function recorderSilent() {
    try {
      return alive(recorderWindow) && new URL(recorderWindow.webContents.getURL()).searchParams.get("copilot") === "1";
    } catch {
      return false;
    }
  }

  function closePrompt() {
    if (promptTimer) clearTimeout(promptTimer);
    promptTimer = null;
    if (notchPromptShown) {
      notchPromptShown = false;
      sendToNotch("desktop:meeting:notch-prompt", { app: null });
    }
    if (alive(promptWindow)) promptWindow.close();
    promptWindow = null;
  }

  function workArea() {
    return screen.getPrimaryDisplay().workArea;
  }

  function lockToApp(window, route) {
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event, target) => {
      try {
        const url = new URL(target);
        if (url.origin !== appOrigin() || url.pathname.replace(/\/$/, "") !== route) event.preventDefault();
      } catch {
        event.preventDefault();
      }
    });
  }

  function overlayOptions(width, height, x, y) {
    return {
      width,
      height,
      x,
      y,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        autoplayPolicy: "no-user-gesture-required",
        preload: preloadPath,
      },
    };
  }

  function showPrompt(meeting) {
    closePrompt();
    // The prompt drops down from Maria's notch. The separate corner window is
    // only a fallback for when the notch is not loaded.
    if (sendToNotch("desktop:meeting:notch-prompt", { app: cleanLabel(meeting.app, "Meeting") })) {
      notchPromptShown = true;
      promptTimer = setTimeout(() => {
        monitor?.dismiss();
        closePrompt();
      }, PROMPT_VISIBLE_MS);
      return;
    }
    const area = workArea();
    const width = 440;
    const height = 112;
    const window = new BrowserWindow(
      overlayOptions(width, height, area.x + area.width - width - 20, area.y + 20)
    );
    promptWindow = window;
    window.setAlwaysOnTop(true, "screen-saver");
    lockToApp(window, PROMPT_ROUTE);
    window.once("ready-to-show", () => {
      if (!window.isDestroyed() && !isQuitting()) window.showInactive();
    });
    window.on("closed", () => {
      if (promptWindow === window) promptWindow = null;
    });
    const url = new URL(PROMPT_ROUTE, getAppUrl());
    url.searchParams.set("app", cleanLabel(meeting.app, "Meeting"));
    void window.loadURL(url.toString()).catch((error) =>
      log.warn("[Notetaker] Could not load the prompt:", error?.message || error)
    );
    // An ignored prompt goes away on its own and is not shown again for this meeting.
    promptTimer = setTimeout(() => {
      monitor?.dismiss();
      closePrompt();
    }, PROMPT_VISIBLE_MS);
  }

  /**
   * Windows that must never appear in a screen share or recording. The OS
   * excludes them from capture (SetWindowDisplayAffinity on Windows, sharingType
   * on macOS) while they stay visible on this computer's own display.
   */
  function hideFromCapture(window) {
    try {
      window.setContentProtection(true);
    } catch (error) {
      log.warn("[Notetaker] Could not exclude a window from screen capture:", error?.message || error);
    }
  }

  function closeCopilot() {
    if (copilotShortcutOn && globalShortcut) {
      try {
        globalShortcut.unregister(COPILOT_TOGGLE_SHORTCUT);
      } catch {
        // Already gone.
      }
    }
    copilotShortcutOn = false;
    copilotHidden = false;
    const window = copilotWindow;
    copilotWindow = null;
    if (alive(window)) window.close();
  }

  function toggleCopilot() {
    if (!alive(copilotWindow)) return;
    copilotHidden = !copilotHidden;
    if (copilotHidden) copilotWindow.hide();
    else copilotWindow.showInactive();
  }

  function openCopilot() {
    if (alive(copilotWindow)) return;
    const area = workArea();
    const options = overlayOptions(
      COPILOT_WIDTH,
      COPILOT_MIN_HEIGHT,
      area.x + area.width - COPILOT_WIDTH - 16,
      area.y + area.height - COPILOT_MIN_HEIGHT - 16
    );
    // Never take keyboard focus from the call.
    options.focusable = false;
    const window = new BrowserWindow(options);
    copilotWindow = window;
    hideFromCapture(window);
    window.setAlwaysOnTop(true, "screen-saver");
    lockToApp(window, COPILOT_ROUTE);
    window.once("ready-to-show", () => {
      if (!window.isDestroyed() && !isQuitting() && !copilotHidden) window.showInactive();
    });
    window.on("closed", () => {
      if (copilotWindow === window) copilotWindow = null;
    });
    if (globalShortcut) {
      try {
        copilotShortcutOn = globalShortcut.register(COPILOT_TOGGLE_SHORTCUT, toggleCopilot);
      } catch (error) {
        log.warn("[Notetaker] Could not register the copilot shortcut:", error?.message || error);
      }
    }
    void window.loadURL(new URL(COPILOT_ROUTE, getAppUrl()).toString()).catch((error) =>
      log.warn("[Notetaker] Could not load the copilot:", error?.message || error)
    );
  }

  // Whether Maria has been told to stay silent. It is a state, not an event: a recorder that is already running
  // can be switched to silent, and the silence always ends when the recorder closes.
  const silentGate = createSilentGate((payload) => sendToNotch("desktop:meeting:silent-mode", payload));
  const setSilent = (active) => silentGate.set(active);

  function startRecorder(meeting, { automatic = false, silent = false } = {}) {
    if (alive(recorderWindow)) {
      // Already recording (not silently): choosing Silent still has to quiet Maria at once.
      if (silent) setSilent(true);
      return { ok: true, already: true };
    }
    closePrompt();
    monitor?.dismiss();
    const area = workArea();
    const width = 72;
    const height = 132;
    const recorderOptions = overlayOptions(width, height, area.x + area.width - width - 12, area.y + Math.round(area.height / 2 - height / 2));
    // A hidden recorder must keep its timers and audio running.
    recorderOptions.webPreferences.backgroundThrottling = false;
    const window = new BrowserWindow(recorderOptions);
    recorderWindow = window;
    recording = true;
    if (silent) {
      hideFromCapture(window);
      openCopilot();
      // Maria must not hear the call, answer it or speak while the copilot is on.
      setSilent(true);
    }
    window.setAlwaysOnTop(true, "floating");
    lockToApp(window, RECORDER_ROUTE);
    // Recording shows in Maria's notch. The recorder page only captures audio, so
    // its own pill appears only when the notch is not loaded to take over.
    // Silent mode shows nothing but the private copilot: no pill, no notch badge.
    const inNotch =
      silent ||
      sendToNotch("desktop:meeting:notch-recording", {
        state: "starting",
        app: cleanLabel(meeting?.app, "Meeting"),
        elapsedMs: 0,
        level: 0,
      });
    window.once("ready-to-show", () => {
      if (!inNotch && !window.isDestroyed() && !isQuitting()) window.showInactive();
    });
    window.on("closed", () => {
      if (recorderWindow === window) {
        recorderWindow = null;
        recording = false;
        recorderStatus = null;
        closeCopilot();
        setSilent(false);
        if (!silent) sendToNotch("desktop:meeting:notch-recording", null);
      }
    });
    const url = new URL(RECORDER_ROUTE, getAppUrl());
    url.searchParams.set("app", cleanLabel(meeting?.app, "Meeting"));
    if (automatic) url.searchParams.set("auto", "1");
    if (silent) url.searchParams.set("copilot", "1");
    if (settings.autoStop) url.searchParams.set("autoStop", "1");
    void window.loadURL(url.toString()).catch((error) =>
      log.warn("[Notetaker] Could not load the recorder:", error?.message || error)
    );
    return { ok: true, already: false };
  }

  function onDetected(meeting) {
    if (!settings.enabled || recording) return;
    if (settings.copilot) {
      startRecorder(meeting, { automatic: true, silent: true });
      return;
    }
    if (settings.autoStart) {
      startRecorder(meeting, { automatic: true });
      return;
    }
    showPrompt(meeting);
  }

  function onEnded(meeting) {
    closePrompt();
    if (alive(recorderWindow)) {
      recorderWindow.webContents.send("desktop:meeting:ended", { app: meeting.app });
    }
  }

  function applyMonitoring() {
    if (!monitor) return;
    if (settings.enabled) monitor.start();
    else {
      monitor.stop();
      closePrompt();
    }
  }

  /**
   * Windows may capture system audio ("loopback") for the recorder window only.
   * Any other window asking to share a screen is refused.
   */
  function registerDisplayCaptureHandler() {
    session.defaultSession.setDisplayMediaRequestHandler(
      (request, callback) => {
        const frame = request.frame;
        const fromRecorder =
          alive(recorderWindow) &&
          frame &&
          frame.processId === recorderWindow.webContents.mainFrame.processId &&
          frame.routingId === recorderWindow.webContents.mainFrame.routingId &&
          isOurPage(recorderWindow.webContents, RECORDER_ROUTE);
        if (!fromRecorder) {
          callback({});
          return;
        }
        desktopCapturer
          .getSources({ types: ["screen"] })
          .then((sources) => {
            if (sources.length === 0) callback({});
            else callback({ video: sources[0], audio: "loopback" });
          })
          .catch(() => callback({}));
      },
      { useSystemPicker: false }
    );
  }

  function registerHandlers() {
    if (handlersRegistered) return;
    handlersRegistered = true;

    ipcMain.handle("desktop:meeting:get-settings", async (event) => {
      assertTrusted(event);
      return { ...settings, recording, supported: process.platform === "win32" };
    });

    ipcMain.handle("desktop:meeting:set-settings", async (event, patch) => {
      assertTrusted(event);
      settings = normalizeSettings({ ...settings, ...(patch && typeof patch === "object" ? patch : {}) });
      saveSettings();
      applyMonitoring();
      return { ...settings, recording, supported: process.platform === "win32" };
    });

    // From the prompt (the notch or the fallback window): start, snooze, open settings, or dismiss.
    async function handlePromptAction(action) {
      const current = monitor?.current() || { app: "Meeting" };
      if (action === "start") {
        return startRecorder(current);
      }
      if (action === "start-copilot") {
        return startRecorder(current, { silent: true });
      }
      if (action === "snooze") {
        monitor?.snooze(SNOOZE_MS);
        closePrompt();
        return { ok: true };
      }
      if (action === "settings") {
        monitor?.dismiss();
        closePrompt();
        showMainWindow();
        const main = getMainWindow();
        if (alive(main)) await main.loadURL(new URL("/meetings?settings=1", getAppUrl()).toString());
        return { ok: true };
      }
      monitor?.dismiss();
      closePrompt();
      return { ok: true };
    }

    ipcMain.handle("desktop:meeting:prompt-action", async (event, action) => {
      if (assertTrusted(event) !== PROMPT_ROUTE) throw new Error("Notetaker request rejected.");
      return handlePromptAction(action);
    });

    ipcMain.handle("desktop:meeting:notch-action", async (event, action) => {
      if (!isNotchSender(event)) throw new Error("Notetaker request rejected.");
      if (action === "stop") {
        if (alive(recorderWindow)) recorderWindow.webContents.send("desktop:meeting:stop-requested");
        return { ok: true };
      }
      if (action === "open") {
        const id = recorderStatus?.meetingId;
        if (!id) return { ok: false, reason: "no_meeting" };
        showMainWindow();
        const main = getMainWindow();
        if (!alive(main)) return { ok: false, reason: "window_unavailable" };
        await main.loadURL(new URL(`/meetings/${encodeURIComponent(id)}`, getAppUrl()).toString());
        showMainWindow();
        return { ok: true };
      }
      return handlePromptAction(action);
    });

    // The hidden recorder reports its state a few times a second; the notch draws it.
    const RECORDER_STATES = new Set(["starting", "recording", "reconnecting", "stopping", "stopped", "failed"]);
    ipcMain.handle("desktop:meeting:recording-status", async (event, status) => {
      if (assertTrusted(event) !== RECORDER_ROUTE) throw new Error("Notetaker request rejected.");
      if (!status || typeof status !== "object" || !RECORDER_STATES.has(status.state)) return { ok: false };
      const elapsedMs = Number.isFinite(status.elapsedMs) ? Math.min(Math.max(0, status.elapsedMs), 7 * 24 * 3600 * 1000) : 0;
      const level = Number.isFinite(status.level) ? Math.min(1, Math.max(0, status.level)) : 0;
      const meetingId = typeof status.meetingId === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(status.meetingId) ? status.meetingId : null;
      recorderStatus = {
        state: status.state,
        app: cleanLabel(status.app, "Meeting"),
        elapsedMs,
        level,
        meetingId,
        detail: typeof status.detail === "string" ? cleanLabel(status.detail, "") : null,
      };
      if (!recorderSilent()) sendToNotch("desktop:meeting:notch-recording", recorderStatus);
      return { ok: true };
    });

    // The prompt grows to show its menu and shrinks back.
    ipcMain.handle("desktop:meeting:prompt-resize", async (event, expanded) => {
      if (assertTrusted(event) !== PROMPT_ROUTE) throw new Error("Notetaker request rejected.");
      if (alive(promptWindow)) {
        const bounds = promptWindow.getBounds();
        promptWindow.setBounds({ ...bounds, height: expanded === true ? 232 : 112 });
      }
      return { ok: true };
    });

    // From the main window: take notes now, without waiting for detection.
    ipcMain.handle("desktop:meeting:start-manual", async (event, label, options) => {
      const route = assertTrusted(event);
      if (route === PROMPT_ROUTE || route === RECORDER_ROUTE || route === COPILOT_ROUTE) {
        throw new Error("Notetaker request rejected.");
      }
      const silent = Boolean(options && typeof options === "object" && options.copilot === true);
      return startRecorder({ app: cleanLabel(label, "Meeting") }, { silent });
    });

    // The recorder (which has the transcript and the sign-in) sends the copilot's cards;
    // the overlay only draws them.
    ipcMain.handle("desktop:meeting:copilot-cards", async (event, cards) => {
      if (assertTrusted(event) !== RECORDER_ROUTE) throw new Error("Notetaker request rejected.");
      const safe = sanitizeCards(cards);
      if (safe.length > 0 && alive(copilotWindow)) copilotWindow.webContents.send("desktop:meeting:copilot-cards", safe);
      return { ok: true, shown: safe.length };
    });

    // The overlay grows and shrinks to fit its cards, anchored to the bottom-right corner.
    ipcMain.handle("desktop:meeting:copilot-resize", async (event, height) => {
      if (assertTrusted(event) !== COPILOT_ROUTE) throw new Error("Notetaker request rejected.");
      if (alive(copilotWindow) && Number.isFinite(height)) {
        const next = Math.min(COPILOT_MAX_HEIGHT, Math.max(COPILOT_MIN_HEIGHT, Math.round(height)));
        const area = workArea();
        copilotWindow.setBounds({
          x: area.x + area.width - COPILOT_WIDTH - 16,
          y: area.y + area.height - next - 16,
          width: COPILOT_WIDTH,
          height: next,
        });
      }
      return { ok: true };
    });

    ipcMain.handle("desktop:meeting:copilot-toggle", async (event) => {
      if (assertTrusted(event) !== COPILOT_ROUTE) throw new Error("Notetaker request rejected.");
      toggleCopilot();
      return { ok: true };
    });

    // From the recorder: it reports whether it is recording and closes itself.
    ipcMain.handle("desktop:meeting:recorder-closed", async (event) => {
      if (assertTrusted(event) !== RECORDER_ROUTE) throw new Error("Notetaker request rejected.");
      if (alive(recorderWindow)) recorderWindow.close();
      return { ok: true };
    });

    // Meeting notes are kept on this device only. The renderer passes the signed-in user's id
    // so a shared computer shows each person their own notes.
    ipcMain.handle("desktop:meeting:store", async (event, request) => {
      const route = assertTrusted(event);
      if (route === PROMPT_ROUTE || route === COPILOT_ROUTE) throw new Error("Notetaker request rejected.");
      const { op, userId, id, data } = request && typeof request === "object" ? request : {};
      switch (op) {
        case "create":
          return notes.create(userId, data);
        case "get":
          return notes.get(userId, id);
        case "list":
          return notes.list(userId);
        case "update":
          return notes.update(userId, id, data);
        case "remove":
          return notes.remove(userId, id);
        default:
          throw new Error("Unknown notes request.");
      }
    });

    ipcMain.handle("desktop:meeting:open-note", async (event, meetingId) => {
      assertTrusted(event);
      if (typeof meetingId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(meetingId)) {
        return { ok: false, reason: "invalid_id" };
      }
      showMainWindow();
      const main = getMainWindow();
      if (!alive(main)) return { ok: false, reason: "window_unavailable" };
      await main.loadURL(new URL(`/meetings/${encodeURIComponent(meetingId)}`, getAppUrl()).toString());
      showMainWindow();
      return { ok: true };
    });

    // The recorder is a tiny window, so it reports results as system notifications.
    ipcMain.handle("desktop:meeting:notify", async (event, title, body) => {
      if (assertTrusted(event) !== RECORDER_ROUTE) throw new Error("Notetaker request rejected.");
      if (!Notification.isSupported()) return { ok: false };
      new Notification({
        title: cleanLabel(title, "Rearvy Notetaker"),
        body: cleanLabel(body, "").slice(0, 200),
      }).show();
      return { ok: true };
    });

    ipcMain.handle("desktop:meeting:stop", async (event) => {
      assertTrusted(event);
      if (alive(recorderWindow)) recorderWindow.webContents.send("desktop:meeting:stop-requested");
      return { ok: true };
    });
  }

  return {
    start() {
      loadSettings();
      registerHandlers();
      registerDisplayCaptureHandler();
      monitor = createMeetingMonitor({
        probe: () => probeWindows(ownExes()),
        onDetected: (meeting) => {
          log.info(`[Notetaker] Meeting detected: ${meeting.app} (${meeting.process}).`);
          onDetected(meeting);
        },
        onEnded: (meeting) => {
          log.info(`[Notetaker] Meeting ended: ${meeting.app}.`);
          onEnded(meeting);
        },
        onError: (error) => log.warn("[Notetaker] Meeting check failed:", error?.stack || error),
      });
      applyMonitoring();
      log.info(`[Notetaker] Meeting detection ${settings.enabled ? "on" : "off"}.`);
    },
    stop() {
      monitor?.stop();
      closePrompt();
      closeCopilot();
      if (alive(recorderWindow)) recorderWindow.close();
    },
    getSettings: () => ({ ...settings }),
  };
}

module.exports = { createMeetingNotetaker, createSilentGate, DEFAULT_SETTINGS, normalizeSettings, sanitizeCards };
