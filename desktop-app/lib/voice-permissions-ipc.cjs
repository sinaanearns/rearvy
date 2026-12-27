"use strict";

const SETTINGS_URLS = {
  win32: { microphone: "ms-settings:privacy-microphone", audio: "ms-settings:sound" },
  darwin: { microphone: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone", audio: "x-apple.systempreferences:com.apple.preference.sound" },
};

function registerVoicePermissionIPC({ ipcMain, store, systemPreferences, shell, platform = process.platform, isMainSender, isDockSender, broadcast, onChange, openSetup }) {
  function trusted(event, write = false) {
    if (!(isMainSender(event) || (!write && isDockSender(event))) ||
        (event.senderFrame && event.sender.mainFrame && event.senderFrame !== event.sender.mainFrame)) {
      throw new Error("Untrusted desktop permission request.");
    }
    if (write && new URL(event.senderFrame?.url || event.sender.getURL()).pathname !== "/desktop-setup") {
      throw new Error("Change voice permissions from Rearvy setup.");
    }
  }

  function osStatus(permission) {
    if (platform !== "darwin") return "not-required";
    try {
      if (permission === "textInsertion") return systemPreferences.isTrustedAccessibilityClient(false) ? "granted" : "denied";
      return systemPreferences.getMediaAccessStatus(permission === "screenContext" ? "screen" : "microphone");
    } catch { return "unknown"; }
  }

  const snapshot = () => ({ ...store.snapshot(), platform, os: { microphone: osStatus("microphone"), screenContext: osStatus("screenContext"), textInsertion: osStatus("textInsertion") } });
  const publish = async () => {
    const state = snapshot();
    await onChange(state);
    broadcast(state);
    return state;
  };

  ipcMain.handle("desktop:voice-permissions:get", async (event) => { trusted(event); await store.ready; return snapshot(); });
  ipcMain.handle("desktop:voice-permissions:set", async (event, permission, enabled) => {
    trusted(event, true);
    // Validate before opening an OS prompt.
    if (typeof enabled !== "boolean" || !["microphone", "screenContext", "textInsertion", "wakeListening", "notifications", "mediaPlayback", "powerStatus"].includes(permission)) throw new TypeError("Invalid voice permission.");
    if (enabled && platform === "darwin") {
      if (permission === "microphone" && !(await systemPreferences.askForMediaAccess("microphone"))) enabled = false;
      if (permission === "textInsertion" && !systemPreferences.isTrustedAccessibilityClient(true)) enabled = false;
      if (permission === "screenContext" && ["denied", "restricted"].includes(osStatus(permission))) enabled = false;
    }
    // An OS prompt can outlive the page that requested it.
    trusted(event, true);
    await store.setPermission(permission, enabled);
    return publish();
  });
  ipcMain.handle("desktop:voice-permissions:preferences", async (event, input) => { trusted(event, true); await store.setPreferences(input); return publish(); });
  ipcMain.handle("desktop:voice-permissions:microphone-device", async (event, deviceId) => {
    trusted(event);
    await store.setPreferences({ microphoneDeviceId: deviceId });
    return publish();
  });
  ipcMain.handle("desktop:voice-permissions:complete", async (event) => { trusted(event, true); await store.complete(); return publish(); });
  ipcMain.handle("desktop:voice-permissions:open-setup", async (event) => { trusted(event); await openSetup(); return { ok: true }; });
  ipcMain.handle("desktop:voice-permissions:audio-settings", async (event, section) => {
    trusted(event);
    const url = SETTINGS_URLS[platform]?.[section];
    if (!url || !["microphone", "audio"].includes(section)) return { ok: false, reason: "unsupported" };
    await shell.openExternal(url);
    return { ok: true };
  });
}

module.exports = { registerVoicePermissionIPC };
