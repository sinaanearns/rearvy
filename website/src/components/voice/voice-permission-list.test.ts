import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { VoicePermissionList } from "./voice-permission-list";
import type { DesktopVoicePermissionState } from "@/lib/desktop/voice-permissions";
import { withDom } from "@/app/dictation-overlay/notch/notch-test-support";

test("voice setup omits retired wake detection even when an old client reports a grant", async () => {
  const state: DesktopVoicePermissionState = {
    version: 1, completed: true, platform: "win32", updatedAt: null,
    os: { microphone: "unknown", screenContext: "unknown", textInsertion: "unknown" },
    grants: { microphone: false, textInsertion: false, screenContext: false, wakeListening: true, notifications: false, mediaPlayback: false, powerStatus: false },
    preferences: { displayName: "", microphoneDeviceId: "", ambience: false, spokenWelcome: false },
  };
  await withDom(async ({ document, render }) => {
    await render(createElement(VoicePermissionList, { state, onChange: () => {} }));
    assert.doesNotMatch(document.body.textContent, /Hey Maria|wake/i);
    assert.equal(document.querySelectorAll("li").length, 6);
    assert.match(document.body.textContent, /Microphone/);
    assert.match(document.body.textContent, /Insert dictated text/);
  });
});
