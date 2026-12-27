"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  MAX_RAW_AGE_HOURS,
  REDACTED,
  evaluateCapture,
  isExcludedApp,
  normalizeAppName,
  passesLuhn,
  rawEventsToDelete,
  redactText,
  sanitizeFilePath,
  sanitizeWindowTitle,
} = require("./work-capture-rules.cjs");

// These cases mirror website/src/lib/capture/capture.test.ts. Keep them in step.
const now = new Date("2026-10-13T12:00:00Z");
const business = { enabled: true, noticeVersion: 2, excludedApps: ["Figma Personal"] };
const person = { acknowledgedNoticeVersion: 2 };

test("capture runs only when the business enabled it and the person acknowledged the current notice", () => {
  assert.deepEqual(evaluateCapture({ business, person, appName: "Excel", now }), { capture: true });
  assert.deepEqual(evaluateCapture({ business: { ...business, enabled: false }, person, appName: "Excel", now }), {
    capture: false,
    reason: "business-disabled",
  });
  assert.deepEqual(evaluateCapture({ business, person: { acknowledgedNoticeVersion: null }, appName: "Excel", now }), {
    capture: false,
    reason: "notice-not-acknowledged",
  });
  assert.deepEqual(evaluateCapture({ business, person: { acknowledgedNoticeVersion: 1 }, appName: "Excel", now }), {
    capture: false,
    reason: "notice-not-acknowledged",
  });
  assert.deepEqual(evaluateCapture({ business: undefined, person, appName: "Excel", now }), {
    capture: false,
    reason: "business-disabled",
  });
});

test("pausing stops capture until the pause ends", () => {
  const paused = { ...person, pausedUntil: "2026-10-13T13:00:00Z" };
  assert.deepEqual(evaluateCapture({ business, person: paused, appName: "Excel", now }), { capture: false, reason: "paused" });
  assert.deepEqual(evaluateCapture({ business, person: paused, appName: "Excel", now: new Date("2026-10-13T13:00:01Z") }), {
    capture: true,
  });
});

test("sensitive apps are never captured, plus the person's and business's own exclusions", () => {
  for (const app of ["1Password.exe", "Bitwarden", "My Bank - Chrome", "WhatsApp", "Windows Security"]) {
    assert.equal(isExcludedApp(app), true, app);
  }
  assert.equal(isExcludedApp("Figma Personal", business.excludedApps), true);
  assert.equal(isExcludedApp("Notes", [], ["notes"]), true);
  assert.equal(isExcludedApp("Excel"), false);
  assert.equal(isExcludedApp(""), true);
  assert.equal(isExcludedApp(undefined), true);
  assert.equal(normalizeAppName("Code.EXE"), "code");
  assert.deepEqual(evaluateCapture({ business, person, appName: "Signal", now }), { capture: false, reason: "excluded-app" });
});

test("card numbers are masked only when they pass the Luhn check", () => {
  assert.equal(passesLuhn("4242424242424242"), true);
  assert.equal(passesLuhn("4242424242424241"), false);
  assert.equal(redactText("Card 4242 4242 4242 4242 expires soon"), `Card ${REDACTED} expires soon`);
  assert.equal(redactText("Order 1234567890123 shipped"), "Order 1234567890123 shipped");
  assert.equal(redactText("SSN 123-45-6789"), `SSN ${REDACTED}`);
});

test("passwords, tokens, keys and credentials in URLs are masked", () => {
  assert.equal(redactText("password=hunter2"), `password=${REDACTED}`);
  assert.equal(redactText('API_KEY: "abc123"'), `API_KEY: ${REDACTED}`);
  assert.equal(redactText("Authorization: Bearer abcdefghijklmnop1234"), `Authorization: Bearer ${REDACTED}`);
  assert.equal(redactText("key sk-abcdefghijklmnopqrstuv in use"), `key ${REDACTED} in use`);
  assert.equal(redactText("https://user:pa55@host.example/x"), `https://${REDACTED}@host.example/x`);
  assert.equal(redactText("https://x.example/cb?token=abc&page=2"), `https://x.example/cb?token=${REDACTED}&page=2`);
  assert.equal(redactText("-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----"), REDACTED);
  assert.equal(redactText("Quarterly report for the team"), "Quarterly report for the team");
  assert.equal(redactText(redactText("password=hunter2")), `password=${REDACTED}`);
});

test("file paths lose the account name, and private locations lose the file name", () => {
  assert.equal(sanitizeFilePath("C:\\Users\\dana\\Documents\\Invoices\\2026\\acme.xlsx"), "Documents/Invoices/2026/acme.xlsx");
  assert.equal(sanitizeFilePath("/home/dana/work/plan.md"), "work/plan.md");
  assert.equal(sanitizeFilePath("C:\\Users\\dana\\.ssh\\id_rsa"), "[private file]");
  assert.equal(sanitizeFilePath("C:\\Users\\dana\\AppData\\Local\\x.db"), "[private file]");
  assert.equal(sanitizeFilePath("D:\\Projects\\prod.env"), "[private file]");
  assert.equal(sanitizeFilePath("/home/dana"), "[private file]");
});

test("window titles are masked, flattened and shortened", () => {
  assert.equal(sanitizeWindowTitle("Report\n final   draft"), "Report final draft");
  assert.equal(sanitizeWindowTitle("Login password=abc123"), `Login password=${REDACTED}`);
  const long = sanitizeWindowTitle("x".repeat(500));
  assert.equal(long.length, 120);
  assert.ok(long.endsWith("…"));
});

test("raw events are deleted once distilled, and never kept past the maximum age", () => {
  const events = [
    { id: "old-undistilled", capturedAt: new Date(now.getTime() - (MAX_RAW_AGE_HOURS + 1) * 3_600_000).toISOString() },
    { id: "distilled", capturedAt: "2026-10-13T08:00:00Z" },
    { id: "at-watermark", capturedAt: "2026-10-13T09:00:00Z" },
    { id: "fresh", capturedAt: "2026-10-13T11:00:00Z" },
    { id: "bad-time", capturedAt: "not a date" },
  ];
  assert.deepEqual(rawEventsToDelete({ events, distilledThrough: "2026-10-13T09:00:00Z", now }).sort(), [
    "at-watermark",
    "bad-time",
    "distilled",
    "old-undistilled",
  ]);
  assert.deepEqual(rawEventsToDelete({ events, distilledThrough: null, now }).sort(), ["bad-time", "old-undistilled"]);
});
