import assert from "node:assert/strict";
import test from "node:test";
import {
  formatClock,
  formatDue,
  isStale,
  isUrgentMariaActivity,
  mergeActivities,
  normalizeProgress,
  scopeActivitiesToAccount,
  selectIslandActivity,
  sortActivities,
  type IslandActivity,
} from "./island-activity";
import { compactParts, compactText } from "./island-registry";
import { initialIslandUiState, islandUiReducer, type IslandUiState } from "./island-state";

const NOW = Date.parse("2026-10-03T12:00:00Z");

function make(partial: Partial<IslandActivity> & Pick<IslandActivity, "id" | "kind">): IslandActivity {
  return {
    source: "work",
    owner: { scope: "account", userId: "u1" },
    status: "active",
    title: partial.id,
    detail: null,
    actions: [],
    updatedAt: NOW,
    evidence: [],
    ...partial,
  };
}

test("progress is accepted only when it is real", () => {
  assert.deepEqual(normalizeProgress({ kind: "steps", current: 3, total: 5 }), { kind: "steps", current: 3, total: 5 });
  assert.deepEqual(normalizeProgress({ kind: "percent", percent: 67.6 }), { kind: "percent", percent: 68 });
  assert.equal(normalizeProgress({ kind: "steps", current: 6, total: 5 }), undefined);
  assert.equal(normalizeProgress({ kind: "steps", current: 1, total: 0 }), undefined);
  assert.equal(normalizeProgress({ kind: "steps", current: 1.5, total: 3 }), undefined);
  assert.equal(normalizeProgress({ kind: "percent", percent: Number.NaN }), undefined);
  assert.equal(normalizeProgress({ kind: "percent", percent: 101 }), undefined);
  assert.equal(normalizeProgress({ kind: "percent", percent: -1 }), undefined);
  assert.equal(normalizeProgress("50%"), undefined);
  assert.equal(normalizeProgress(null), undefined);
});

test("compact text shows real progress, else elapsed time, never a made-up percentage", () => {
  const withSteps = make({ id: "a", kind: "ai-work", title: "Preparing your report", progress: { kind: "steps", current: 3, total: 5 } });
  assert.equal(compactText(withSteps, NOW), "Preparing your report · 3 of 5 steps");

  const unknown = make({
    id: "b",
    kind: "ai-work",
    title: "Preparing your report",
    clock: { elapsedMs: 18_000, asOf: NOW - 2_000, running: true },
  });
  assert.equal(compactText(unknown, NOW), "Preparing your report · 00:20");

  const bare = make({ id: "c", kind: "ai-work", title: "Preparing your report" });
  assert.equal(compactText(bare, NOW), "Preparing your report");

  const download = make({ id: "d", kind: "download", title: "Downloading update", progress: { kind: "percent", percent: 68 } });
  assert.equal(compactText(download, NOW), "Downloading update · 68%");
});

test("compact text for dictation, notes, reminders, media and a paused clock", () => {
  const dictation = make({ id: "d", kind: "dictation", title: "Recording", clock: { elapsedMs: 0, asOf: NOW - 18_000, running: true } });
  assert.equal(compactText(dictation, NOW), "Recording · 00:18");
  const frozen = make({ id: "n", kind: "meeting-notes", title: "Meeting notes", clock: { elapsedMs: 754_000, asOf: NOW - 90_000, running: false } });
  assert.equal(compactText(frozen, NOW), "Meeting notes · 12:34");
  const reminder = make({ id: "r", kind: "reminder", title: "Supplier call", dueAt: NOW + 10 * 60_000 });
  assert.equal(compactText(reminder, NOW), "Supplier call in 10 min");
  const media = make({ id: "m", kind: "media", title: "Blue in Green", detail: "Miles Davis", status: "paused" });
  assert.equal(compactText(media, NOW), "Blue in Green · Paused · Miles Davis");
});

test("formatting helpers", () => {
  assert.equal(formatClock(18_000), "00:18");
  assert.equal(formatClock(3_725_000), "1:02:05");
  assert.equal(formatClock(-5), "00:00");
  assert.equal(formatDue(NOW, NOW), "now");
  assert.equal(formatDue(NOW + 65 * 60_000, NOW), "in 1 h 5 min");
  assert.equal(formatDue(NOW - 5 * 60_000, NOW), "5 min ago");
});

test("several activities: the most important is main and the rest feed the +N badge", () => {
  const selection = selectIslandActivity(
    [
      make({ id: "suggestion:x", kind: "suggestion" }),
      make({ id: "ai", kind: "ai-work" }),
      make({ id: "voice", kind: "voice" }),
    ],
    null,
    NOW
  );
  assert.equal(selection.main?.id, "voice");
  assert.deepEqual(selection.others.map((a) => a.id), ["ai", "suggestion:x"]);
  assert.equal(selection.badge, 2);
});

test("priority order: failures, approvals, due reminders, voice, recording, AI work, desktop, suggestions", () => {
  const sorted = sortActivities(
    [
      make({ id: "sugg", kind: "suggestion" }),
      make({ id: "media", kind: "media" }),
      make({ id: "dl", kind: "download" }),
      make({ id: "dev", kind: "device" }),
      make({ id: "ai", kind: "ai-work" }),
      make({ id: "rec", kind: "meeting-notes" }),
      make({ id: "voice", kind: "voice" }),
      make({ id: "due", kind: "reminder", dueAt: NOW - 1000, status: "waiting" }),
      make({ id: "appr", kind: "approval", status: "waiting" }),
      make({ id: "fail", kind: "ai-work", status: "failed" }),
      make({ id: "soon", kind: "reminder", dueAt: NOW + 600_000 }),
    ],
    NOW
  );
  assert.deepEqual(sorted.map((a) => a.id), ["fail", "appr", "due", "voice", "rec", "ai", "dev", "dl", "media", "soon", "sugg"]);
});

test("an upcoming commitment ranks above a suggestion but below running work", () => {
  const sorted = sortActivities(
    [make({ id: "s", kind: "suggestion" }), make({ id: "soon", kind: "reminder", dueAt: NOW + 600_000 }), make({ id: "ai", kind: "ai-work" })],
    NOW
  );
  assert.deepEqual(sorted.map((a) => a.id), ["ai", "soon", "s"]);
});

test("a pinned activity stays selected over higher priority work", () => {
  const list = [make({ id: "voice", kind: "voice" }), make({ id: "media", kind: "media" })];
  assert.equal(selectIslandActivity(list, "media", NOW).main?.id, "media");
});

test("a fresh urgent account alert outranks a pinned activity and loses urgency when stale", () => {
  const media = make({ id: "media", kind: "media" });
  const alert = make({ id: "alert:warning", kind: "suggestion", source: "alert", status: "waiting", urgent: true, staleAfterMs: 600 });
  assert.equal(isUrgentMariaActivity(alert, NOW), true);
  assert.equal(selectIslandActivity([media, alert], media.id, NOW).main?.id, alert.id);
  assert.equal(isUrgentMariaActivity(alert, NOW + 601), false);
  assert.equal(selectIslandActivity([media, alert], media.id, NOW + 601).main?.id, media.id);
  assert.equal(isUrgentMariaActivity({ ...alert, owner: { scope: "device" } }, NOW), false);
});

test("a pinned activity yields only to something that needs the user immediately", () => {
  const pinned = make({ id: "media", kind: "media" });
  assert.equal(
    selectIslandActivity([pinned, make({ id: "ai", kind: "ai-work" })], "media", NOW).main?.id,
    "media"
  );
  assert.equal(
    selectIslandActivity([pinned, make({ id: "appr", kind: "approval", status: "waiting" })], "media", NOW).main?.id,
    "appr"
  );
  assert.equal(
    selectIslandActivity([pinned, make({ id: "fail", kind: "ai-work", status: "failed" })], "media", NOW).main?.id,
    "fail"
  );
  assert.equal(
    selectIslandActivity([pinned, make({ id: "due", kind: "reminder", status: "waiting", dueAt: NOW - 1 })], "media", NOW).main?.id,
    "due"
  );
});

test("a pinned item that needs attention itself is not displaced by an equal one", () => {
  const pinned = make({ id: "appr", kind: "approval", status: "waiting" });
  const other = make({ id: "fail", kind: "ai-work", status: "failed" });
  assert.equal(selectIslandActivity([pinned, other], "appr", NOW).main?.id, "appr");
});

test("a pin for an activity that is gone falls back to priority", () => {
  assert.equal(selectIslandActivity([make({ id: "ai", kind: "ai-work" })], "gone", NOW).main?.id, "ai");
  assert.equal(selectIslandActivity([], "gone", NOW).main, null);
});

test("stale information is flagged and says so in the compact line", () => {
  const cloud = make({ id: "s", kind: "suggestion", title: "Supplier documents need review", updatedAt: NOW - 20 * 60_000, staleAfterMs: 10 * 60_000 });
  assert.equal(isStale(cloud, NOW), true);
  assert.equal(compactText(cloud, NOW), "Supplier documents need review · out of date");
  assert.equal(isStale({ ...cloud, updatedAt: NOW - 60_000 }, NOW), false);
  assert.equal(isStale(make({ id: "x", kind: "voice", updatedAt: 0 }), NOW), false);
});

test("account scoping drops another account's content and keeps device activities", () => {
  const list = [
    make({ id: "mine", kind: "ai-work", owner: { scope: "account", userId: "u1" } }),
    make({ id: "theirs", kind: "ai-work", owner: { scope: "account", userId: "u2" } }),
    make({ id: "device", kind: "media", owner: { scope: "device" } }),
  ];
  assert.deepEqual(scopeActivitiesToAccount(list, "u1").map((a) => a.id), ["mine", "device"]);
  assert.deepEqual(scopeActivitiesToAccount(list, "u2").map((a) => a.id), ["theirs", "device"]);
  assert.deepEqual(scopeActivitiesToAccount(list, null).map((a) => a.id), ["device"]);
});

test("merging keeps the newest copy of a duplicate id", () => {
  const merged = mergeActivities(
    [make({ id: "a", kind: "ai-work", title: "old", updatedAt: 1 })],
    [make({ id: "a", kind: "ai-work", title: "new", updatedAt: 2 }), make({ id: "b", kind: "voice" })]
  );
  assert.equal(merged.length, 2);
  assert.equal(merged.find((a) => a.id === "a")?.title, "new");
});

function run(state: IslandUiState, ...actions: Parameters<typeof islandUiReducer>[1][]) {
  return actions.reduce(islandUiReducer, state);
}

test("island UI: clicking the centre expands; Escape collapses without losing the pin", () => {
  let state = run(initialIslandUiState, { type: "pin", id: "media" });
  state = run(state, { type: "collapse" });
  state = run(state, { type: "toggle" });
  assert.equal(state.expanded, true);
  state = run(state, { type: "escape" });
  assert.deepEqual(state, { expanded: false, listOpen: false, pinnedId: "media", focus: false });
});

test("island UI: the badge opens the list, selecting pins and closes it, Escape closes the list first", () => {
  let state = run(initialIslandUiState, { type: "toggle-list" });
  assert.deepEqual(state, { expanded: true, listOpen: true, pinnedId: null, focus: true });
  state = run(state, { type: "escape" });
  assert.deepEqual(state, { expanded: true, listOpen: false, pinnedId: null, focus: true });
  state = run(state, { type: "toggle-list" }, { type: "pin", id: "ai" });
  assert.deepEqual(state, { expanded: true, listOpen: false, pinnedId: "ai", focus: true });
  assert.equal(run(initialIslandUiState, { type: "escape" }), initialIslandUiState);
});

test("island UI: syncing drops a pin that disappeared and closes when nothing is left", () => {
  const pinned = run(initialIslandUiState, { type: "pin", id: "ai" });
  assert.equal(run(pinned, { type: "sync", ids: ["ai", "voice"] }), pinned);
  assert.equal(run(pinned, { type: "sync", ids: ["voice"] }).pinnedId, null);
  assert.deepEqual(run(pinned, { type: "sync", ids: [] }), initialIslandUiState);
});

test("island UI: reset clears the pin (sign-out or account change)", () => {
  assert.deepEqual(run(initialIslandUiState, { type: "pin", id: "x" }, { type: "reset" }), initialIslandUiState);
});

test("island UI: only a user-opened panel may take keyboard focus; an automatic open never does", () => {
  const automatic = run(initialIslandUiState, { type: "expand" });
  assert.deepEqual(automatic, { expanded: true, listOpen: false, pinnedId: null, focus: false });
  const byUser = run(initialIslandUiState, { type: "toggle" });
  assert.equal(byUser.focus, true);
  assert.equal(run(byUser, { type: "escape" }).focus, false, "Escape gives focus back");
  assert.equal(run(byUser, { type: "collapse" }).focus, false);
  assert.equal(run(automatic, { type: "toggle" }).focus, false, "closing never focuses");
  assert.equal(run(initialIslandUiState, { type: "toggle-list" }).focus, true);
  assert.equal(run(initialIslandUiState, { type: "pin", id: "x" }).focus, true);
  assert.equal(run(byUser, { type: "sync", ids: [] }).focus, false);
});

test("the compact view splits into a title and a second line", () => {
  const work = make({ id: "w", kind: "ai-work", title: "Preparing your report", progress: { kind: "steps", current: 3, total: 5 } });
  assert.deepEqual(compactParts(work, NOW), { title: "Preparing your report", secondary: "3 of 5 steps", separator: " · " });
  const bare = make({ id: "b", kind: "ai-work", title: "Working" });
  assert.equal(compactParts(bare, NOW).secondary, null);
  const stale = make({ id: "s", kind: "suggestion", title: "Check", updatedAt: NOW - 1e7, staleAfterMs: 1000 });
  assert.equal(compactParts(stale, NOW).secondary, "out of date");
  const reminder = make({ id: "r", kind: "reminder", title: "Supplier call", dueAt: NOW + 600_000 });
  assert.deepEqual(compactParts(reminder, NOW), { title: "Supplier call", secondary: "in 10 min", separator: " " });
});

test("another AI tool's notice passes the native policy, with Dismiss as its only action", async () => {
  const { parseNativeActivities } = await import("./island-wire");
  const now = Date.now();
  const [activity] = parseNativeActivities(
    [{ id: "agent:claude", kind: "agent", source: "agent", status: "active", title: "Claude finished the work", detail: "Refactor done", actions: [{ id: "dismiss", label: "Dismiss" }, { id: "review", label: "Review" }], updatedAt: now }],
    now,
  );
  assert.equal(activity.title, "Claude finished the work");
  assert.deepEqual(activity.actions.map((action) => action.id), ["dismiss"]);
  assert.equal(parseNativeActivities([{ id: "agent:x", kind: "agent", source: "unknown", title: "wrong source" }], now).length, 0);
});
