import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act, createElement, StrictMode } from "react";
import { Window, type HTMLButtonElement as TestButton } from "happy-dom";

import { MeetingCapture, type CaptureEvents } from "@/lib/meetings/meeting-capture";
import type { MeetingBridge } from "@/lib/meetings/meeting-bridge";
import { MeetingRecorder } from "./meeting-recorder";

/** Render the real recorder under Strict Mode; only audio/network/native IPC are stubbed. */
async function withRecorder(t: TestContext, run: (harness: {
  stopListeners: Set<() => void>;
  endedListeners: Set<(details: { app?: string }) => void>;
  metrics: { starts: number; stops: number; subscriptions: number; closes: number };
  statuses: string[];
  notifications: string[];
  document: Window["document"];
  unmount: () => Promise<void>;
}) => Promise<void>) {
  const dom = new Window({ url: "http://localhost:3000/meeting-recorder?app=Zoom&autoStop=1" });
  const globals = {
    window: dom, document: dom.document, navigator: dom.navigator,
    HTMLElement: dom.HTMLElement, Node: dom.Node, IS_REACT_ACT_ENVIRONMENT: true,
  };
  const descriptors = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }

  const stopListeners = new Set<() => void>();
  const endedListeners = new Set<(details: { app?: string }) => void>();
  const metrics = { starts: 0, stops: 0, subscriptions: 0, closes: 0 };
  const statuses: string[] = [];
  const notifications: string[] = [];
  const bridge: MeetingBridge = {
    getSettings: async () => ({ enabled: true, autoStart: false, autoStop: true, copilot: false, recording: true, supported: true }),
    setSettings: async () => { throw new Error("Settings must not change"); },
    onStopRequested: callback => {
      metrics.subscriptions += 1;
      stopListeners.add(callback);
      return () => { stopListeners.delete(callback); };
    },
    onEnded: callback => {
      endedListeners.add(callback);
      return () => { endedListeners.delete(callback); };
    },
    reportRecordingStatus: async status => { statuses.push(status.state); return { ok: true }; },
    recorderClosed: async () => { metrics.closes += 1; return { ok: true }; },
    notify: async title => { notifications.push(title); return { ok: true }; },
  };
  Object.assign(dom, { electron: { meeting: bridge } });

  // Keep the real component's state callbacks while replacing physical capture and saving.
  const captureEvents = (capture: MeetingCapture) => (capture as unknown as { events: CaptureEvents }).events;
  t.mock.method(MeetingCapture.prototype, "start", async function (this: MeetingCapture) {
    metrics.starts += 1;
    this.meetingId = "strict-mode-meeting";
    captureEvents(this).onState("recording");
  });
  t.mock.method(MeetingCapture.prototype, "stop", async function (this: MeetingCapture) {
    metrics.stops += 1;
    captureEvents(this).onState("stopping");
    captureEvents(this).onState("stopped");
  });
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { createRoot } = await import("react-dom/client");
  const host = dom.document.createElement("div");
  dom.document.body.append(host);
  const root = createRoot(host as unknown as HTMLElement);
  let mounted = true;
  const unmount = async () => {
    if (!mounted) return;
    mounted = false;
    await act(async () => { root.unmount(); });
  };
  try {
    await act(async () => { root.render(createElement(StrictMode, null, createElement(MeetingRecorder))); });
    await run({ stopListeners, endedListeners, metrics, statuses, notifications, document: dom.document, unmount });
  } finally {
    await unmount();
    t.mock.timers.reset();
    await dom.happyDOM.abort();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

test("notch Stop survives Strict Mode replay, stops once, then closes after notes are saved", async t => {
  await withRecorder(t, async ({ stopListeners, endedListeners, metrics, statuses, notifications, unmount }) => {
    assert.equal(metrics.subscriptions, 2, "Exercise React's actual setup/cleanup/setup replay");
    assert.equal(metrics.starts, 1, "Replay must never start a duplicate recording");
    assert.equal(stopListeners.size, 1, "The replayed recorder must still receive the notch's Stop event");
    assert.equal(endedListeners.size, 1);
    await act(async () => { stopListeners.forEach(callback => callback()); });
    assert.equal(metrics.stops, 1);
    assert.deepEqual(notifications, ["Meeting notes saved"]);
    await act(async () => { t.mock.timers.tick(11_999); });
    assert.ok(statuses.includes("stopped"));
    assert.equal(metrics.closes, 0, "Keep the existing saved-notes display time");
    await act(async () => { t.mock.timers.tick(1); });
    assert.equal(metrics.closes, 1, "Notify the desktop to close its recorder and clear the notch pill");
    await unmount();
    assert.equal(stopListeners.size, 0);
    assert.equal(endedListeners.size, 0);
  });
});

test("the meeting-ended listener also survives replay and schedules only one auto-stop", async t => {
  await withRecorder(t, async ({ endedListeners, metrics }) => {
    assert.equal(endedListeners.size, 1);
    endedListeners.forEach(callback => { callback({ app: "Zoom" }); callback({ app: "Zoom" }); });
    await act(async () => { t.mock.timers.tick(89_999); });
    assert.equal(metrics.stops, 0);
    await act(async () => { t.mock.timers.tick(1); });
    assert.equal(metrics.stops, 1);
    assert.equal(metrics.starts, 1);
  });
});

test("the fallback recorder's Stop button still uses the same capture", async t => {
  await withRecorder(t, async ({ document, metrics }) => {
    const button = document.querySelector<TestButton>('button[aria-label="Stop and save notes"]');
    assert.ok(button);
    await act(async () => { button.click(); });
    assert.equal(metrics.stops, 1);
    assert.equal(metrics.starts, 1);
    assert.equal(document.querySelector('button[aria-label="Stop and save notes"]'), null);
  });
});
