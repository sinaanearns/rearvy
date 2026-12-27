"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { cleanWorkCaptureSettings } = require("./work-capture-settings.cjs");

test("valid settings are normalized", () => {
  assert.deepEqual(
    cleanWorkCaptureSettings({
      business: { enabled: true, noticeVersion: 1, excludedApps: [" Figma ", "Figma", 7, ""] },
      person: { acknowledgedNoticeVersion: 1, pausedUntil: "2026-10-13T10:00:00Z", excludedApps: ["Notes"] },
    }),
    {
      business: { enabled: true, noticeVersion: 1, excludedApps: ["Figma"] },
      person: { acknowledgedNoticeVersion: 1, pausedUntil: "2026-10-13T10:00:00Z", excludedApps: ["Notes"] },
    }
  );
  assert.equal(
    cleanWorkCaptureSettings({ business: { enabled: false, noticeVersion: 3 }, person: { acknowledgedNoticeVersion: null } }).person
      .acknowledgedNoticeVersion,
    null
  );
});

test("anything malformed means no settings, never permission to record", () => {
  const good = { business: { enabled: true, noticeVersion: 1 }, person: { acknowledgedNoticeVersion: 1 } };
  assert.notEqual(cleanWorkCaptureSettings(good), null);
  for (const bad of [
    null,
    undefined,
    "on",
    {},
    { business: { enabled: "yes", noticeVersion: 1 }, person: { acknowledgedNoticeVersion: 1 } },
    { business: { enabled: true, noticeVersion: 0 }, person: { acknowledgedNoticeVersion: 1 } },
    { business: { enabled: true, noticeVersion: 1.5 }, person: { acknowledgedNoticeVersion: 1 } },
    { business: { enabled: true, noticeVersion: 1 }, person: { acknowledgedNoticeVersion: "1" } },
    { business: { enabled: true, noticeVersion: 1 }, person: null },
  ]) {
    assert.equal(cleanWorkCaptureSettings(bad), null, JSON.stringify(bad));
  }
  assert.equal(cleanWorkCaptureSettings({ ...good, person: { acknowledgedNoticeVersion: 1, pausedUntil: "garbage" } }).person.pausedUntil, null);
});
