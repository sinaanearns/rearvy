"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { pasteDictationText } = require("./lib/dictation-paste.cjs");

function createClipboard(initial = {}) {
  const formats = new Map(
    Object.entries(initial).map(([format, value]) => [format, Buffer.from(value)])
  );

  return {
    formats,
    availableFormats: () => Array.from(formats.keys()),
    clear: () => formats.clear(),
    readBuffer: (format) => Buffer.from(formats.get(format) ?? Buffer.alloc(0)),
    readText: () => formats.get("text/plain")?.toString("utf8") ?? "",
    writeBuffer: (format, value) => formats.set(format, Buffer.from(value)),
    writeText: (value) => {
      formats.clear();
      formats.set("text/plain", Buffer.from(value, "utf8"));
    },
  };
}

test("dictation pastes with the platform modifier and restores all saved clipboard formats", () => {
  const clipboard = createClipboard({
    "text/plain": "Copied note",
    "text/html": "<p>Copied note</p>",
    "image/png": Buffer.from([1, 2, 3]),
  });
  let restoreCallback;
  let shortcut;

  const result = pasteDictationText({
    text: "Hello from Rearvy",
    clipboard,
    platform: "win32",
    robot: {
      keyTap: (key, modifiers) => {
        shortcut = [key, modifiers];
      },
    },
    schedule: (callback, delay) => {
      assert.equal(delay, 1000);
      restoreCallback = callback;
    },
  });

  assert.deepEqual(shortcut, ["v", ["control"]]);
  assert.equal(clipboard.readText(), "Hello from Rearvy");
  assert.equal(result.method, "clipboard");

  restoreCallback();
  assert.equal(clipboard.readText(), "Copied note");
  assert.equal(clipboard.formats.get("text/html").toString(), "<p>Copied note</p>");
  assert.deepEqual(clipboard.formats.get("image/png"), Buffer.from([1, 2, 3]));
});

test("dictation leaves a newer clipboard value untouched", () => {
  const clipboard = createClipboard({ "text/plain": "Original" });
  let restoreCallback;

  pasteDictationText({
    text: "Transcript",
    clipboard,
    robot: { keyTap() {} },
    schedule: (callback) => {
      restoreCallback = callback;
    },
  });

  clipboard.writeText("Copied after dictation");
  restoreCallback();
  assert.equal(clipboard.readText(), "Copied after dictation");
});

test("dictation falls back to direct typing if clipboard formats cannot be captured", () => {
  const clipboard = {
    availableFormats: () => ["FileGroupDescriptorW"],
    readBuffer: () => {
      throw new Error("format is unavailable");
    },
  };
  let typed = "";

  const result = pasteDictationText({
    text: "Keep the clipboard",
    clipboard,
    robot: { typeString: (text) => (typed = text) },
  });

  assert.equal(typed, "Keep the clipboard");
  assert.equal(result.method, "keyboard");
});

test("dictation validates empty and oversized transcripts before touching the clipboard", () => {
  let touched = false;
  const clipboard = {
    availableFormats: () => {
      touched = true;
      return [];
    },
  };
  const robot = { keyTap() {} };

  assert.throws(
    () => pasteDictationText({ text: "  ", clipboard, robot }),
    /empty/
  );
  assert.throws(
    () => pasteDictationText({ text: "x".repeat(1024 * 1024 + 1), clipboard, robot }),
    /safety limit/
  );
  assert.equal(touched, false);
});

test("dictation restores the original clipboard if keyboard paste fails", () => {
  const clipboard = createClipboard({ "text/plain": "Original" });

  assert.throws(
    () =>
      pasteDictationText({
        text: "Transcript",
        clipboard,
        robot: {
          keyTap() {
            throw new Error("key injection failed");
          },
        },
      }),
    /key injection failed/
  );
  assert.equal(clipboard.readText(), "Original");
});
