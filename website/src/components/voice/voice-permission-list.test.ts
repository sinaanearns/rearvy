import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement, useState } from "react";
import { VoicePermissionList } from "./voice-permission-list";
import type { DesktopVoicePermissionState, VoicePermission } from "@/lib/desktop/voice-permissions";
import { withDom } from "@/app/dictation-overlay/notch/notch-test-support";

function initialState(): DesktopVoicePermissionState {
  return {
    version: 1, completed: true, platform: "win32", updatedAt: null,
    os: { microphone: "unknown", screenContext: "unknown", textInsertion: "unknown" },
    grants: { microphone: false, textInsertion: false, screenContext: false, wakeListening: true, notifications: false, mediaPlayback: false, powerStatus: false },
    preferences: { displayName: "", microphoneDeviceId: "", ambience: false, spokenWelcome: false },
  };
}

test("voice setup omits retired wake detection even when an old client reports a grant", async () => {
  const state = initialState();
  await withDom(async ({ document, render }) => {
    await render(createElement(VoicePermissionList, { state, onChange: () => {} }));
    assert.doesNotMatch(document.body.textContent, /Hey Maria|wake/i);
    assert.equal(document.querySelectorAll("li").length, 6);
    assert.match(document.body.textContent, /Microphone/);
    assert.match(document.body.textContent, /Insert dictated text/);
  });
});

test("Connect all preserves grants, rolls back denied microphone access and retries only missing permissions", async () => {
  await withDom(async ({ window, document, render }) => {
    let state = initialState();
    state.grants.mediaPlayback = true;
    state.grants.wakeListening = false;
    const writes: [VoicePermission, boolean][] = [];
    const pending: boolean[] = [];
    let denied = true;
    let stopped = false;
    Object.assign(window, { electron: { voicePermissions: {
      get: async () => state,
      set: async (key: VoicePermission, enabled: boolean) => {
        writes.push([key, enabled]);
        state = { ...state, grants: { ...state.grants, [key]: enabled } };
        return state;
      },
    } } });
    Object.defineProperty(window.navigator, "mediaDevices", { value: Object.assign(new window.EventTarget(), {
      enumerateDevices: async () => [],
      getUserMedia: async () => {
        if (denied) throw new Error("Denied");
        return { getTracks: () => [{ stop: () => { stopped = true; } }] };
      },
    }) });
    function List() {
      const [current, setCurrent] = useState(state);
      return createElement(VoicePermissionList, {
        state: current, onChange: setCurrent, onPendingChange: (busy) => pending.push(busy),
      });
    }
    await render(createElement(List));
    const connect = document.querySelector("button");
    assert.ok(connect);
    assert.equal(connect.textContent, "Connect all");
    await act(async () => { connect.click(); });
    assert.deepEqual(writes, [
      ["microphone", true], ["microphone", false], ["textInsertion", true],
      ["screenContext", true], ["notifications", true], ["powerStatus", true],
    ]);
    assert.deepEqual(pending, [true, false]);
    assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /Microphone: Denied/);
    denied = false;
    writes.length = 0;
    await act(async () => { connect.click(); });
    assert.deepEqual(writes, [["microphone", true]]);
    assert.ok(stopped);
    assert.equal(document.querySelector('[role="alert"]'), null);
    assert.equal(connect.textContent, "All connected");
    assert.ok(connect.disabled);
    const revoke = document.querySelector("li button");
    assert.ok(revoke);
    await act(async () => { revoke.dispatchEvent(new window.Event("click", { bubbles: true })); });
    assert.equal(state.grants.microphone, false);
    assert.equal(connect.textContent, "Connect all");
    assert.equal(connect.disabled, false);
  });
});
