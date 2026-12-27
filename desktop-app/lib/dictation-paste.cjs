"use strict";

const MAX_DICTATION_TEXT_BYTES = 1024 * 1024;
const MAX_CLIPBOARD_SNAPSHOT_BYTES = 32 * 1024 * 1024;
const CLIPBOARD_RESTORE_DELAY_MS = 1000;

function captureClipboardSnapshot(clipboard) {
  const formats = clipboard.availableFormats();
  if (!Array.isArray(formats)) {
    return null;
  }

  const entries = [];
  let byteLength = 0;

  try {
    for (const format of formats) {
      if (typeof format !== "string" || !format) {
        return null;
      }

      const value = clipboard.readBuffer(format);
      if (!Buffer.isBuffer(value)) {
        return null;
      }

      byteLength += value.byteLength;
      if (byteLength > MAX_CLIPBOARD_SNAPSHOT_BYTES) {
        return null;
      }

      entries.push([format, Buffer.from(value)]);
    }
  } catch {
    return null;
  }

  return entries;
}

function restoreClipboardSnapshot(clipboard, snapshot) {
  clipboard.clear();
  for (const [format, value] of snapshot) {
    clipboard.writeBuffer(format, Buffer.from(value));
  }
}

/**
 * Insert explicitly dictated text into the application that currently owns
 * keyboard focus. Clipboard formats are preserved while the target app reads
 * the temporary plain-text value, then restored unless the user changed the
 * clipboard in the meantime.
 */
function pasteDictationText({
  text,
  clipboard,
  robot,
  platform = process.platform,
  schedule = setTimeout,
  restoreDelayMs = CLIPBOARD_RESTORE_DELAY_MS,
}) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("Dictation text is empty.");
  }

  if (Buffer.byteLength(text, "utf8") > MAX_DICTATION_TEXT_BYTES) {
    throw new Error("Dictation text exceeds the desktop safety limit.");
  }

  if (!clipboard || !robot) {
    throw new Error("Desktop text insertion is unavailable.");
  }

  const snapshot = captureClipboardSnapshot(clipboard);
  if (!snapshot) {
    // Keep the user's clipboard intact if an app exposes formats Electron
    // cannot snapshot. RobotJS is the established desktop text-entry runtime.
    if (typeof robot.typeString !== "function") {
      throw new Error("The current clipboard cannot be preserved for dictation.");
    }
    robot.typeString(text);
    return { ok: true, method: "keyboard", clipboardRestored: true };
  }

  clipboard.writeText(text);
  try {
    robot.keyTap("v", [platform === "darwin" ? "command" : "control"]);
  } catch (error) {
    try {
      restoreClipboardSnapshot(clipboard, snapshot);
    } catch {
      // Preserve the original insertion error; restoration is best effort.
    }
    throw error;
  }

  schedule(() => {
    try {
      if (clipboard.readText() === text) {
        restoreClipboardSnapshot(clipboard, snapshot);
      }
    } catch {
      // A clipboard provider can disappear while another app is taking focus.
      // Do not overwrite whatever clipboard content is available afterward.
    }
  }, restoreDelayMs);

  return {
    ok: true,
    method: "clipboard",
    clipboardRestored: true,
    restoreDelayMs,
  };
}

module.exports = {
  CLIPBOARD_RESTORE_DELAY_MS,
  MAX_CLIPBOARD_SNAPSHOT_BYTES,
  MAX_DICTATION_TEXT_BYTES,
  captureClipboardSnapshot,
  pasteDictationText,
  restoreClipboardSnapshot,
};
