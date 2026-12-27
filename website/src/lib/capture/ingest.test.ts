import assert from "node:assert/strict";
import test from "node:test";

import { MAX_EVENTS_PER_UPLOAD, ingestEvents } from "./ingest";

const now = new Date("2026-10-13T12:00:00Z");
const business = { enabled: true, noticeVersion: 1, excludedApps: ["Figma Personal"] };
const person = { acknowledgedNoticeVersion: 1 };

function event(overrides: Record<string, unknown> = {}) {
  return {
    id: "evt-00000001",
    kind: "app_focus",
    app: "excel",
    title: "Budget",
    capturedAt: "2026-10-13T11:00:00Z",
    durationMs: 30_000,
    ...overrides,
  };
}

function run(body: unknown, overrides: Record<string, unknown> = {}) {
  return ingestEvents({
    body,
    businessId: "acme",
    memberId: "acme__sam",
    business,
    person,
    now,
    ...overrides,
  } as Parameters<typeof ingestEvents>[0]);
}

test("valid events are stored with the business and member attached", () => {
  const result = run([event(), event({ id: "evt-00000002", app: "Word.EXE" })]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.rejected, 0);
  assert.deepEqual(result.accepted[0], {
    id: "evt-00000001",
    businessId: "acme",
    memberId: "acme__sam",
    kind: "app_focus",
    app: "excel",
    title: "Budget",
    capturedAt: "2026-10-13T11:00:00.000Z",
    durationMs: 30_000,
    receivedAt: now.toISOString(),
  });
  const second = result.accepted[1];
  assert.equal(second.kind === "app_focus" && second.app, "word");
});

test("nothing is accepted unless the business enabled capture and the person acknowledged the notice", () => {
  assert.deepEqual(run([event()], { business: undefined }), { ok: false, reason: "business-disabled" });
  assert.deepEqual(run([event()], { business: { ...business, enabled: false } }), { ok: false, reason: "business-disabled" });
  assert.deepEqual(run([event()], { person: undefined }), { ok: false, reason: "notice-not-acknowledged" });
  assert.deepEqual(run([event()], { person: { acknowledgedNoticeVersion: 0 } }), {
    ok: false,
    reason: "notice-not-acknowledged",
  });
});

test("events recorded before a pause are still accepted", () => {
  const result = run([event()], { person: { acknowledgedNoticeVersion: 1, pausedUntil: "2026-10-13T13:00:00Z" } });
  assert.equal(result.ok && result.accepted.length, 1);
});

test("sensitive and excluded apps are rejected even if the device sent them", () => {
  const result = run([
    event({ id: "evt-00000001", app: "1Password" }),
    event({ id: "evt-00000002", app: "WhatsApp" }),
    event({ id: "evt-00000003", app: "Figma Personal" }),
    event({ id: "evt-00000004", app: "excel" }),
  ]);
  assert.equal(result.ok && result.accepted.length, 1);
  assert.equal(result.ok && result.rejected, 3);
});

test("titles are masked again on the server", () => {
  const result = run([event({ title: "Login password=hunter2 card 4242 4242 4242 4242" })]);
  const [only] = result.ok ? result.accepted : [];
  assert.equal(only?.kind === "app_focus" && only.title, "Login password=[redacted] card [redacted]");
});

test("malformed, out-of-range, duplicate and future events are rejected one by one", () => {
  const result = run([
    event({ id: "evt-00000001" }),
    event({ id: "evt-00000001" }), // duplicate in the same upload
    event({ id: "x" }), // bad id
    event({ id: "evt-00000003", kind: "keystrokes" }),
    event({ id: "evt-00000004", durationMs: 100 }),
    event({ id: "evt-00000005", durationMs: 5 * 3_600_000 }),
    event({ id: "evt-00000006", durationMs: 1.5 }),
    event({ id: "evt-00000007", capturedAt: "2026-10-01T00:00:00Z" }), // older than 72 hours
    event({ id: "evt-00000008", capturedAt: "2026-10-14T00:00:00Z" }), // in the future
    event({ id: "evt-00000009", capturedAt: "garbage" }),
    null,
    "text",
  ]);
  assert.equal(result.ok && result.accepted.length, 1);
  assert.equal(result.ok && result.rejected, 11);
});

test("an upload that is not a list, or is too large, is refused whole", () => {
  assert.deepEqual(run({ events: [] }), { ok: false, reason: "invalid-body" });
  assert.deepEqual(run(Array.from({ length: MAX_EVENTS_PER_UPLOAD + 1 }, () => event())), { ok: false, reason: "too-many-events" });
});

function fileEvent(overrides: Record<string, unknown> = {}) {
  return { id: "file-0000001", kind: "file_activity", path: "C:/Users/dana/Documents/Invoices/acme.xlsx", capturedAt: "2026-10-13T11:00:00Z", ...overrides };
}

test("file activity is stored with the account name removed and never carries contents", () => {
  const result = run([fileEvent({ content: "secret text" })]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.accepted[0], {
    id: "file-0000001",
    businessId: "acme",
    memberId: "acme__sam",
    kind: "file_activity",
    path: "Documents/Invoices/acme.xlsx",
    capturedAt: "2026-10-13T11:00:00.000Z",
    receivedAt: now.toISOString(),
  });
  assert.equal("content" in result.accepted[0], false);
});

test("private locations and secret-looking files are rejected even if the device sent them", () => {
  const result = run([
    fileEvent({ id: "file-0000001", path: "C:/Users/dana/.ssh/id_rsa" }),
    fileEvent({ id: "file-0000002", path: "D:/work/prod.env" }),
    fileEvent({ id: "file-0000003", path: "" }),
    fileEvent({ id: "file-0000004", path: 42 }),
    fileEvent({ id: "file-0000005", capturedAt: "2026-10-01T00:00:00Z" }),
    fileEvent({ id: "file-0000006", path: "C:/Users/dana/Documents/notes.md" }),
  ]);
  assert.equal(result.ok && result.accepted.length, 1);
  assert.equal(result.ok && result.rejected, 5);
});

test("file events are subject to the same consent as everything else", () => {
  assert.deepEqual(run([fileEvent()], { business: { ...business, enabled: false } }), { ok: false, reason: "business-disabled" });
  assert.deepEqual(run([fileEvent()], { person: { acknowledgedNoticeVersion: null } }), { ok: false, reason: "notice-not-acknowledged" });
});
