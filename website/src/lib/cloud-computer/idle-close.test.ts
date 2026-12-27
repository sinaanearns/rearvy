import assert from "node:assert/strict";
import test from "node:test";

import { cloudBrowserIdleMs, isIdleCloudBrowser, lastActivityMs } from "./idle-close";

const T0 = Date.parse("2026-10-08T12:00:00.000Z");
const base = {
  status: "running" as const,
  created_at: new Date(T0 - 600_000).toISOString(),
  started_at: new Date(T0 - 600_000).toISOString(),
  last_activity_at: new Date(T0).toISOString(),
};

test("a browser is idle only after three quiet minutes since its last activity", () => {
  const idleMs = cloudBrowserIdleMs({});
  assert.equal(idleMs, 180_000);
  assert.equal(isIdleCloudBrowser(base, T0 + 179_000, idleMs), false);
  assert.equal(isIdleCloudBrowser(base, T0 + 180_000, idleMs), true);
});

test("closed sessions are never idle-closed again", () => {
  assert.equal(isIdleCloudBrowser({ ...base, status: "closed" }, T0 + 3_600_000, 180_000), false);
});

test("older sessions without an activity time fall back to when they started", () => {
  assert.equal(lastActivityMs({ ...base, last_activity_at: null }), T0 - 600_000);
  assert.equal(lastActivityMs({ ...base, last_activity_at: undefined }), T0 - 600_000);
});

test("the idle window is configurable within sane bounds", () => {
  assert.equal(cloudBrowserIdleMs({ CLOUD_BROWSER_IDLE_MINUTES: "5" }), 300_000);
  assert.equal(cloudBrowserIdleMs({ CLOUD_BROWSER_IDLE_MINUTES: "0" }), 180_000);
  assert.equal(cloudBrowserIdleMs({ CLOUD_BROWSER_IDLE_MINUTES: "999" }), 180_000);
});
