import assert from "node:assert/strict";
import test from "node:test";
import type { NotchCard } from "../notch-cards";
import { compactText } from "./island-registry";
import {
  approvalAdapter,
  computerTaskAdapter,
  dictationAdapter,
  meetingAdapter,
  reminderAdapter,
  voiceAdapter,
  type ComputerTaskInput,
} from "./island-sources";
import { parseIslandSnapshot, parseNativeActivities, safeHref } from "./island-wire";
import { scopeActivitiesToAccount, selectIslandActivity } from "./island-activity";

const NOW = Date.parse("2026-10-03T12:00:00Z");
const ctx = { now: NOW, userId: "u1" };

const draft: NotchCard = {
  kind: "email-compose", id: "m", accountName: "W", fromEmail: "a@b.c", availableFrom: [], to: ["d@e.f"], cc: [], bcc: [],
  subject: "Hi", body: "Hi", references: [], canSend: true, canDraft: true, warning: null,
};
const list: NotchCard = { kind: "file-list", id: "f", title: "Files", source: "device", items: [], total: 0 };

test("voice: listening, replying and working map to the documented titles", () => {
  const base = { utterance: "", answer: "", pointing: false, hasResultCards: false };
  const title = (status: Parameters<typeof voiceAdapter.derive>[0]["status"]) =>
    voiceAdapter.derive({ ...base, status }, ctx)[0]?.title;
  assert.equal(title("listening"), "Listening…");
  assert.equal(title("speaking"), "Maria is replying");
  assert.equal(title("thinking"), "Maria is working");
  assert.equal(voiceAdapter.derive({ ...base, status: "idle" }, ctx).length, 0);
  const lingering = voiceAdapter.derive({ ...base, status: "idle", answer: "Done." }, ctx)[0];
  assert.equal(lingering.title, "Maria replied");
  assert.deepEqual(lingering.actions.map((a) => a.id), ["dismiss"]);
  const live = voiceAdapter.derive({ ...base, status: "listening", utterance: "hello" }, ctx)[0];
  assert.deepEqual(live.actions.map((a) => a.id), ["stop"]);
  assert.equal(live.transcript, "hello");
});

test("dictation: elapsed time counts from the real start, and processing has no fake progress", () => {
  const recording = dictationAdapter.derive({ phase: "recording", startedAt: NOW - 18_000 }, ctx)[0];
  assert.equal(compactText(recording, NOW), "Recording · 00:18");
  assert.deepEqual(recording.actions.map((a) => a.id), ["stop"]);
  const processing = dictationAdapter.derive({ phase: "transcribing", startedAt: NOW - 18_000 }, ctx)[0];
  assert.equal(processing.progress, undefined);
  assert.equal(processing.clock, undefined);
  assert.equal(processing.actions.length, 0);
  assert.equal(dictationAdapter.derive({ phase: "done", startedAt: null }, ctx).length, 0);
});

test("meeting notes: recording clock follows the desktop app's elapsed time and freezes when not live", () => {
  const live = meetingAdapter.derive(
    { prompt: null, recordingReceivedAt: NOW - 4_000, recording: { state: "recording", app: "Zoom", elapsedMs: 750_000, level: 0.4, detail: null } },
    ctx
  )[0];
  assert.equal(compactText(live, NOW), "Meeting notes · 12:34");
  assert.deepEqual(live.actions.map((a) => a.id), ["stop-save"]);

  const stopped = meetingAdapter.derive(
    { prompt: null, recordingReceivedAt: NOW, recording: { state: "stopped", app: "Zoom", elapsedMs: 750_000, level: 0, detail: null } },
    ctx
  )[0];
  assert.equal(stopped.title, "Notes saved");
  assert.deepEqual(stopped.actions.map((a) => a.id), ["open-notes"]);

  const failed = meetingAdapter.derive(
    { prompt: null, recordingReceivedAt: NOW, recording: { state: "failed", app: "Zoom", elapsedMs: 0, level: 0, detail: "No audio device" } },
    ctx
  )[0];
  assert.equal(failed.status, "failed");
  assert.equal(failed.title, "No audio device");
});

test("meeting prompt waits for the user and the recording can run beside it", () => {
  const both = meetingAdapter.derive(
    { prompt: { app: "Teams" }, recordingReceivedAt: NOW, recording: { state: "recording", app: "Zoom", elapsedMs: 0, level: 0, detail: null } },
    ctx
  );
  assert.equal(both.length, 2);
  const prompt = both.find((a) => a.id === "meeting:prompt");
  assert.equal(prompt?.status, "waiting");
  assert.deepEqual(prompt?.actions.map((a) => a.id), ["start-notetaker", "start-copilot", "not-now"]);
});

test("approvals: only cards that still need a decision count, and the activity carries no actions of its own", () => {
  assert.equal(approvalAdapter.derive({ cards: [list] }, ctx).length, 0);
  const [approval] = approvalAdapter.derive({ cards: [list, draft] }, ctx);
  assert.equal(approval.title, "Your approval is needed");
  assert.equal(approval.status, "waiting");
  assert.equal(approval.actions.length, 0);
  assert.equal(approval.detail, "1 item is waiting for your decision.");
});

test("reminders: due ones demand attention, upcoming ones within the hour do not, later ones are hidden", () => {
  const out = reminderAdapter.derive(
    {
      skewMs: 0,
      due: [{ id: "r1", text: "Send Maya the deck", remindIso: new Date(NOW - 1000).toISOString() }],
      upcoming: [
        { id: "r1", text: "Send Maya the deck", remindAt: new Date(NOW - 1000).toISOString() },
        { id: "r2", text: "Supplier call", remindAt: new Date(NOW + 10 * 60_000).toISOString() },
        { id: "r3", text: "Tomorrow thing", remindAt: new Date(NOW + 3 * 3600_000).toISOString() },
      ],
    },
    ctx
  );
  assert.deepEqual(out.map((a) => a.id).sort(), ["reminder:r1", "reminder:r2"]);
  const upcoming = out.find((a) => a.id === "reminder:r2")!;
  assert.equal(upcoming.status, "active");
  assert.equal(compactText(upcoming, NOW), "Supplier call in 10 min");
  assert.deepEqual(upcoming.actions.map((a) => a.id), ["snooze", "complete"]);
  assert.equal(out.find((a) => a.id === "reminder:r1")!.status, "waiting");
});

test("reminders follow the server clock when this device's clock is wrong", () => {
  const skew = 5 * 60_000; // server is five minutes ahead of this device
  const [activity] = reminderAdapter.derive(
    { skewMs: skew, due: [], upcoming: [{ id: "r", text: "Call", remindAt: new Date(NOW + skew + 10 * 60_000).toISOString() }] },
    ctx
  );
  assert.equal(compactText(activity, NOW), "Call in 10 min");
});

function computerTask(partial: Partial<ComputerTaskInput> = {}): ComputerTaskInput {
  return {
    userId: "u1",
    sessionId: "s".repeat(64),
    state: "running",
    currentStepName: "Opening the supplier portal",
    completedSteps: ["Checked the runtime", { name: "Signed in" }],
    startedAt: new Date(NOW - 65_000).toISOString(),
    ...partial,
  };
}

test("computer task: shows the real step and elapsed time, and never the agent's placeholder step total", () => {
  const [work] = computerTaskAdapter.derive(computerTask(), ctx);
  assert.equal(work.kind, "ai-work");
  assert.equal(work.progress, undefined);
  assert.equal(compactText(work, NOW), "Working on your computer · 01:05");
  assert.deepEqual(work.steps?.map((s) => s.state), ["done", "done", "current"]);
  assert.deepEqual(work.actions.map((a) => a.id), ["pause", "stop"]);
});

test("computer task: paused offers Resume, an approval is an approval, failure carries the real error", () => {
  const paused = computerTaskAdapter.derive(computerTask({ state: "paused" }), ctx)[0];
  assert.equal(paused.status, "paused");
  assert.deepEqual(paused.actions.map((a) => a.id), ["resume", "stop"]);
  assert.equal(paused.clock?.running, false);

  const approval = computerTaskAdapter.derive(computerTask({ state: "pending-approval" }), ctx)[0];
  assert.equal(approval.kind, "approval");
  assert.equal(approval.status, "waiting");

  const failed = computerTaskAdapter.derive(computerTask({ state: "failed", error: "Display layout changed." }), ctx)[0];
  assert.equal(failed.status, "failed");
  assert.equal(failed.detail, "Display layout changed.");

  assert.equal(computerTaskAdapter.derive(computerTask({ state: "completed" }), ctx).length, 0);
  assert.equal(computerTaskAdapter.derive(null, ctx).length, 0);
});

test("computer task from another account never appears", () => {
  assert.equal(computerTaskAdapter.derive(computerTask({ userId: "u2" }), ctx).length, 0);
  assert.equal(computerTaskAdapter.derive(computerTask(), { now: NOW, userId: null }).length, 0);
});

test("simultaneous activities: voice, recording, AI work and a waiting approval", () => {
  const all = [
    ...voiceAdapter.derive({ status: "listening", utterance: "", answer: "", pointing: false, hasResultCards: false }, ctx),
    ...dictationAdapter.derive({ phase: "idle", startedAt: null }, ctx),
    ...meetingAdapter.derive(
      { prompt: null, recordingReceivedAt: NOW, recording: { state: "recording", app: "Zoom", elapsedMs: 5000, level: 0, detail: null } },
      ctx
    ),
    ...computerTaskAdapter.derive(computerTask(), ctx),
    ...approvalAdapter.derive({ cards: [draft] }, ctx),
  ];
  const selection = selectIslandActivity(all, null, NOW);
  assert.equal(selection.main?.id, "approval:cards");
  assert.equal(selection.badge, 3);
  assert.deepEqual(selection.others.map((a) => a.kind), ["voice", "meeting-notes", "ai-work"]);
});

test("account switch: account-owned activities from the previous account are removed", () => {
  const first = computerTaskAdapter.derive(computerTask(), ctx);
  assert.equal(scopeActivitiesToAccount(first, "u1").length, 1);
  assert.equal(scopeActivitiesToAccount(first, "u2").length, 0);
  assert.equal(scopeActivitiesToAccount(first, null).length, 0);
});

// ---- Validation of data from outside the renderer -------------------------------------------

test("native activities: only media, power and update sources are accepted, with their own actions", () => {
  const out = parseNativeActivities(
    [
      { id: "media:session", kind: "media", source: "media", status: "active", title: "Blue in Green", detail: "Miles Davis",
        actions: [{ id: "play-pause", label: "Pause" }, { id: "stop", label: "Stop" }, { id: "next", label: "Next" }] },
      { id: "update:download", kind: "download", source: "update", title: "Downloading update", progress: { kind: "percent", percent: 68 },
        actions: [{ id: "install", label: "Restart" }] },
      { id: "power:battery", kind: "device", source: "power", status: "waiting", title: "Battery low · 14%", actions: [{ id: "stop", label: "x" }] },
      { id: "x", kind: "approval", source: "approval", title: "Approve everything", actions: [] },
      { id: "y", kind: "media", source: "work", title: "wrong source" },
      "not an object",
    ],
    NOW
  );
  assert.deepEqual(out.map((a) => a.id), ["media:session", "update:download", "power:battery"]);
  assert.deepEqual(out[0].actions.map((a) => a.id), ["play-pause", "next"]);
  assert.deepEqual(out[1].progress, { kind: "percent", percent: 68 });
  assert.equal(out[2].actions.length, 0);
  assert.deepEqual(out[0].owner, { scope: "device" });
});

test("native activities: fake progress, markup, control characters and future timestamps are neutralised", () => {
  const [item] = parseNativeActivities(
    [{ id: "update:download", kind: "download", source: "update", title: "  Down\u0000loading\n update ", detail: "x".repeat(2000),
       progress: { kind: "percent", percent: 250 }, updatedAt: NOW + 10 * 3600_000 }],
    NOW
  );
  assert.equal(item.title, "Down loading update");
  assert.equal(item.detail?.length, 400);
  assert.equal(item.progress, undefined);
  assert.equal(item.updatedAt, NOW);
});

test("native activities: unsupported or malformed payloads yield nothing", () => {
  assert.deepEqual(parseNativeActivities(undefined, NOW), []);
  assert.deepEqual(parseNativeActivities({}, NOW), []);
  assert.deepEqual(parseNativeActivities([{ kind: "media", source: "media" }], NOW), []);
});

const suggestion = {
  id: "alert:abc", kind: "suggestion", source: "alert", status: "waiting",
  title: "Supplier documents need review",
  detail: "Required registration document is missing from the records checked.",
  actions: [{ id: "review", label: "Review", primary: true }, { id: "start", label: "Start" }, { id: "later", label: "Later" }, { id: "dismiss", label: "Dismiss" }, { id: "stop", label: "Stop" }],
  evidence: [
    { id: "e1", kind: "email", label: "Supplier onboarding email", href: "/chat/c1", source: "Gmail" },
    { id: "e2", kind: "link", label: "Bad", href: "javascript:alert(1)", source: "x" },
  ],
  suggestion: {
    key: "supplier:acme", fingerprint: "f1", why: "Onboarding needs the registration document.",
    observed: ["No registration document in the records checked"], hypotheses: ["It may have been sent through another channel"],
    checked: ["Gmail: 12 messages", "Drive: Supplier folder"], nextStep: "Ask the supplier to send it.",
  },
};

test("cloud snapshot: accepted for the signed-in account with only suggestion actions", () => {
  const parsed = parseIslandSnapshot({ userId: "u1", generatedAt: new Date(NOW - 1000).toISOString(), activities: [suggestion] }, "u1", NOW)!;
  assert.equal(parsed.activities.length, 1);
  const [item] = parsed.activities;
  assert.deepEqual(item.owner, { scope: "account", userId: "u1" });
  assert.deepEqual(item.actions.map((a) => a.id), ["review", "start", "later", "dismiss"]);
  assert.equal(item.evidence[1].href, null);
  assert.equal(item.suggestion?.hypotheses.length, 1);
  assert.equal(parsed.generatedAt, NOW - 1000);
});

test("cloud snapshot for a different account (late response after switching) is discarded", () => {
  assert.equal(parseIslandSnapshot({ userId: "u2", generatedAt: NOW, activities: [suggestion] }, "u1", NOW), null);
  assert.equal(parseIslandSnapshot({ userId: "u1", generatedAt: NOW, activities: [suggestion] }, null, NOW), null);
  assert.equal(parseIslandSnapshot({ generatedAt: NOW, activities: [suggestion] }, "u1", NOW), null);
});

test("cloud snapshot: a suggestion without an explanation and next step is not shown", () => {
  const bare = { ...suggestion, suggestion: { key: "k", fingerprint: "f", why: "", nextStep: "" } };
  const parsed = parseIslandSnapshot({ userId: "u1", generatedAt: NOW, activities: [bare] }, "u1", NOW)!;
  assert.equal(parsed.activities.length, 0);
});

test("cloud snapshot cannot inject device-only kinds or sources", () => {
  const parsed = parseIslandSnapshot(
    { userId: "u1", generatedAt: NOW, activities: [{ id: "m", kind: "media", source: "media", title: "x" }, { id: "a", kind: "approval", source: "approval", title: "y" }] },
    "u1",
    NOW
  )!;
  assert.equal(parsed.activities.length, 0);
});

test("evidence links: in-app paths and https only", () => {
  assert.equal(safeHref("/chat/abc"), "/chat/abc");
  assert.equal(safeHref("https://mail.google.com/x"), "https://mail.google.com/x");
  assert.equal(safeHref("//evil.example"), null);
  assert.equal(safeHref("http://insecure.example"), null);
  assert.equal(safeHref("javascript:alert(1)"), null);
  assert.equal(safeHref("file:///etc/passwd"), null);
  assert.equal(safeHref("/a\\b"), null);
  assert.equal(safeHref(5), null);
});

test("a snoozed or finished reminder that is still in the polled list never comes back as due", () => {
  const stale = { id: "r1", text: "Send the deck", remindAt: new Date(NOW - 5 * 60_000).toISOString() };
  assert.equal(reminderAdapter.derive({ skewMs: 0, due: [], upcoming: [stale] }, ctx).length, 0);
});

const JPEG = `data:image/jpeg;base64,/9j/${"A".repeat(200)}`;

test("native media may carry small JPEG cover art, and nothing else is accepted as an image", () => {
  const base = { id: "media:session", kind: "media", source: "media", title: "Tum Ho Toh" };
  assert.equal(parseNativeActivities([{ ...base, artwork: JPEG }], NOW)[0].artwork, JPEG);
  const rejected = [
    "https://tracker.example/pixel.jpg",
    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    "data:image/png;base64,iVBORw0KGgo=",
    "data:image/jpeg;base64,/9j/AAAA\" onerror=\"alert(1)",
    "data:text/html;base64,/9j/AAAA",
    `data:image/jpeg;base64,/9j/${"A".repeat(90_000)}`,
    42,
  ];
  for (const artwork of rejected) {
    const [item] = parseNativeActivities([{ ...base, artwork }], NOW);
    assert.equal(item.artwork, undefined, String(artwork).slice(0, 40));
    assert.equal(item.title, "Tum Ho Toh", "the track still shows without its art");
  }
  // Only the media kind has artwork.
  assert.equal(parseNativeActivities([{ id: "update:download", kind: "download", source: "update", title: "Update", artwork: JPEG }], NOW)[0].artwork, undefined);
});
