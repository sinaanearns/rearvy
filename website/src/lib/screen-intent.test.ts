import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { isScreenReadIntent, normalizeScreenIntentText } from "./screen-intent.ts";

type ScreenIntentModule = {
  isScreenReadIntent: (value: string | null | undefined) => boolean;
  normalizeScreenIntentText: (value: string | null | undefined) => string;
};

const require = createRequire(import.meta.url);
const desktopScreenIntent = require("../../../desktop-app/lib/screen-intent.cjs") as ScreenIntentModule;

test("detects explicit screen and page reading requests", () => {
  const prompts = [
    "Read my screen",
    "read my page",
    "take a screenshot and analyze it",
    "Take a screenshot and tell me what it says",
    "take scren shot and analyze it",
    "what does this page say",
    "what's on this screen",
    "what\u2019s on my screen",
    "tell me what you see",
    "what can you see on my monitor",
    "what app do u seel",
    "which window do you see",
    "read everything on my devive",
    "inspect my computer",
    "what is on my monitor",
  ];

  for (const prompt of prompts) {
    assert.equal(isScreenReadIntent(prompt), true, prompt);
  }
});

test("normalizes common screenshot typos", () => {
  assert.equal(
    normalizeScreenIntentText("take scren shot"),
    "take screen shot"
  );
  assert.equal(
    normalizeScreenIntentText("take a screnshot"),
    "take a screenshot"
  );
  assert.equal(
    normalizeScreenIntentText("what app do u seel"),
    "what app do you see"
  );
  assert.equal(
    normalizeScreenIntentText("read everything on my devive"),
    "read everything on my device"
  );
  assert.equal(
    normalizeScreenIntentText("what\u2019s on my screen"),
    "what's on my screen"
  );
  assert.equal(
    normalizeScreenIntentText("\u201cread my screen\u201d"),
    '"read my screen"'
  );
});

test("does not hijack normal research prompts", () => {
  const prompts = [
    "research my competitors",
    "look up screenshot software",
    "what is screen capture software",
    "summarize this article about screenshots",
    "open the dashboard page",
    "what do you see as the next marketing step",
    "which app do you see as better for editing",
  ];

  for (const prompt of prompts) {
    assert.equal(isScreenReadIntent(prompt), false, prompt);
  }
});

test("keeps desktop and website screen intent behavior aligned", () => {
  const prompts = [
    "Read my screen",
    "what\u2019s on my screen",
    "what can you see on my monitor",
    "read everything on my devive",
    "what do you see as the next marketing step",
    "which app do you see as better for editing",
  ];

  for (const prompt of prompts) {
    assert.equal(
      desktopScreenIntent.normalizeScreenIntentText(prompt),
      normalizeScreenIntentText(prompt),
      prompt
    );
    assert.equal(
      desktopScreenIntent.isScreenReadIntent(prompt),
      isScreenReadIntent(prompt),
      prompt
    );
  }
});

test("extracts target app from background screen intent requests", () => {
  const { extractTargetAppFromScreenIntent, detectScreenIntent } = require("./screen-intent.ts");
  
  assert.equal(extractTargetAppFromScreenIntent("take a screenshot of DaVinci Resolve"), "davinci resolve");
  assert.equal(extractTargetAppFromScreenIntent("capture screenshot of VS Code in the background"), "vs code");
  assert.equal(extractTargetAppFromScreenIntent("inspect DaVinci Resolve in the background"), "davinci resolve");
  
  const result = detectScreenIntent("take a screenshot of DaVinci Resolve");
  assert.equal(result.isScreenRead, true);
  assert.equal(result.targetApp, "davinci resolve");
});

test("ordinary requests that say check or read are not screen requests", () => {
  for (const text of [
    "Use your cloud computer. First check which computers are available. Then run `python3 --version && node --version` on the cloud computer. Write a Python script `primes.py` that prints the first 20 primes, run it, then read back the file and show me both the output and the script. Tell me which computer each step ran on.",
    "check my email",
    "read back the file",
    "check which computers are available",
    "read the docs and summarize them",
  ]) {
    assert.equal(isScreenReadIntent(text), false, text);
  }
  assert.equal(isScreenReadIntent("check spotify in the background"), true);
  assert.equal(isScreenReadIntent("what's on my screen"), true);
  assert.equal(isScreenReadIntent("take a screenshot"), true);
});
