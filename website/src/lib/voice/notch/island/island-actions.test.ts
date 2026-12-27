import assert from "node:assert/strict";
import test from "node:test";
import type { IslandActionId, IslandActivity } from "./island-activity";
import { routeIslandAction, type IslandActionDeps } from "./island-actions";
import {
  computerTaskAdapter,
  dictationAdapter,
  meetingAdapter,
  reminderAdapter,
  voiceAdapter,
} from "./island-sources";
import { parseNativeActivities } from "./island-wire";

const NOW = Date.parse("2026-10-03T12:00:00Z");
const ctx = { now: NOW, userId: "u1" };

function recorder() {
  const calls: string[] = [];
  const deps: IslandActionDeps = {
    voice: { stop: () => calls.push("voice.stop"), dismiss: () => calls.push("voice.dismiss") },
    dictation: { stop: () => calls.push("dictation.stop") },
    meeting: {
      start: () => calls.push("meeting.start"), startCopilot: () => calls.push("meeting.startCopilot"), snooze: () => calls.push("meeting.snooze"),
      stopAndSave: () => calls.push("meeting.stopAndSave"), openNotes: () => calls.push("meeting.openNotes"),
    },
    reminder: { snooze: (id) => calls.push(`reminder.snooze:${id}`), complete: (id) => calls.push(`reminder.complete:${id}`) },
    computerTask: { control: (a) => calls.push(`task.${a}`), openReview: () => calls.push("task.review") },
    evidence: { open: (a, id) => calls.push(`evidence:${a.id}:${id}`) },
    suggestion: { resolve: (a, r) => calls.push(`suggestion.${r}:${a.id}`) },
    native: { run: (id, action) => calls.push(`native:${id}:${action}`) },
  };
  return { calls, deps };
}

const run = (activity: IslandActivity, action: IslandActionId) => {
  const { calls, deps } = recorder();
  routeIslandAction(activity, action, deps);
  return calls;
};

test("talking to Maria: Stop stops the session and clears the panel", () => {
  const [voice] = voiceAdapter.derive({ status: "listening", utterance: "", answer: "", pointing: false, hasResultCards: false }, ctx);
  assert.deepEqual(run(voice, "stop"), ["voice.stop", "voice.dismiss"]);
});

test("a finished reply is only closed, never stopped", () => {
  const [voice] = voiceAdapter.derive({ status: "idle", utterance: "hi", answer: "Hello.", pointing: false, hasResultCards: false }, ctx);
  assert.deepEqual(run(voice, "dismiss"), ["voice.dismiss"]);
});

test("dictation: Stop ends the recording", () => {
  const [dictation] = dictationAdapter.derive({ phase: "recording", startedAt: NOW - 5000 }, ctx);
  assert.deepEqual(run(dictation, "stop"), ["dictation.stop"]);
});

test("meeting notes: Start and Not now answer the prompt; Stop and save and Open notes reach the notetaker", () => {
  const prompt = meetingAdapter.derive({ prompt: { app: "Zoom" }, recording: null, recordingReceivedAt: NOW }, ctx)[0];
  assert.deepEqual(run(prompt, "start-notetaker"), ["meeting.start"]);
  assert.deepEqual(run(prompt, "start-copilot"), ["meeting.startCopilot"]);
  assert.deepEqual(run(prompt, "not-now"), ["meeting.snooze"]);
  const live = meetingAdapter.derive({ prompt: null, recordingReceivedAt: NOW, recording: { state: "recording", app: "Zoom", elapsedMs: 1000, level: 0, detail: null } }, ctx)[0];
  assert.deepEqual(run(live, "stop-save"), ["meeting.stopAndSave"]);
  const done = meetingAdapter.derive({ prompt: null, recordingReceivedAt: NOW, recording: { state: "stopped", app: "Zoom", elapsedMs: 1000, level: 0, detail: null } }, ctx)[0];
  assert.deepEqual(run(done, "open-notes"), ["meeting.openNotes"]);
});

test("reminders: snooze and completion use the reminder's own id", () => {
  const [reminder] = reminderAdapter.derive({ skewMs: 0, due: [{ id: "r9", text: "Call", remindIso: new Date(NOW - 1).toISOString() }], upcoming: [] }, ctx);
  assert.deepEqual(run(reminder, "snooze"), ["reminder.snooze:r9"]);
  assert.deepEqual(run(reminder, "complete"), ["reminder.complete:r9"]);
});

test("computer task: Pause, Resume and Stop map to the task's controls; Review opens the approval", () => {
  const task = (state: string) => computerTaskAdapter.derive({ userId: "u1", sessionId: "a".repeat(64), state, chatId: "c1", currentStepName: "Step" }, ctx)[0];
  assert.deepEqual(run(task("running"), "pause"), ["task.pause"]);
  assert.deepEqual(run(task("running"), "stop"), ["task.stop"]);
  assert.deepEqual(run(task("paused"), "resume"), ["task.resume"]);
  assert.deepEqual(run(task("pending-approval"), "review"), ["task.review"]);
});

test("an action the activity does not offer is never run", () => {
  const [dictation] = dictationAdapter.derive({ phase: "transcribing", startedAt: NOW }, ctx);
  assert.deepEqual(run(dictation, "stop"), [], "processing has no Stop, so none runs");
  const [voice] = voiceAdapter.derive({ status: "idle", utterance: "x", answer: "y", pointing: false, hasResultCards: false }, ctx);
  assert.deepEqual(run(voice, "stop"), []);
  const task = computerTaskAdapter.derive({ userId: "u1", sessionId: "a".repeat(64), state: "failed", error: "x" }, ctx)[0];
  assert.deepEqual(run(task, "pause"), []);
});

test("suggestions: Review opens the first source; Start, Later and Dismiss go to the server flow", () => {
  const [item] = parseNativeActivities([], NOW);
  assert.equal(item, undefined);
  const suggestion: IslandActivity = {
    id: "alert:a1", kind: "suggestion", source: "alert", owner: { scope: "account", userId: "u1" }, status: "waiting",
    title: "t", detail: null, updatedAt: NOW, evidence: [{ id: "e1", kind: "email", label: "Mail", href: "/chat/c1", source: "Gmail" }],
    actions: [{ id: "review", label: "Review" }, { id: "start", label: "Start" }, { id: "later", label: "Later" }, { id: "dismiss", label: "Dismiss" }],
  };
  assert.deepEqual(run(suggestion, "review"), ["evidence:alert:a1:e1"]);
  assert.deepEqual(run(suggestion, "start"), ["suggestion.start:alert:a1"]);
  assert.deepEqual(run(suggestion, "later"), ["suggestion.later:alert:a1"]);
  assert.deepEqual(run(suggestion, "dismiss"), ["suggestion.dismiss:alert:a1"]);
  assert.deepEqual(run({ ...suggestion, evidence: [] }, "review"), [], "Review with nothing to open does nothing");
});

test("desktop activities run through the main process by activity id", () => {
  const [media] = parseNativeActivities([{ id: "media:session", kind: "media", source: "media", title: "Track", actions: [{ id: "play-pause", label: "Pause" }] }], NOW);
  assert.deepEqual(run(media, "play-pause"), ["native:media:session:play-pause"]);
  assert.deepEqual(run(media, "next"), [], "an unsupported control is never invoked");
  const [update] = parseNativeActivities([{ id: "update:download", kind: "download", source: "update", title: "Update ready", actions: [{ id: "install", label: "Restart" }] }], NOW);
  assert.deepEqual(run(update, "install"), ["native:update:download:install"]);
});

test("a 'Need a hand?' card is accepted from the desktop app and routes its three actions to it", () => {
  const [nudge] = parseNativeActivities(
    [{
      id: "help:nudge", kind: "assist", source: "help", status: "waiting", title: "Need a hand in Blender?",
      detail: "I only look at your screen if you press Help.",
      actions: [
        { id: "help", label: "Help", primary: true },
        { id: "not-now", label: "Not now" },
        { id: "never-here", label: "Don't ask in Blender" },
        { id: "review", label: "Not allowed" },
      ],
    }],
    NOW,
  );
  assert.equal(nudge.kind, "assist");
  assert.deepEqual(nudge.actions.map((action) => action.id), ["help", "not-now", "never-here"], "an action outside the whitelist is dropped");
  const ran: string[] = [];
  const deps = { native: { run: (id: string, action: string) => ran.push(`${id}/${action}`) } } as unknown as Parameters<typeof routeIslandAction>[2];
  routeIslandAction(nudge, "help", deps);
  routeIslandAction(nudge, "never-here", deps);
  routeIslandAction(nudge, "review", deps);
  assert.deepEqual(ran, ["help:nudge/help", "help:nudge/never-here"]);
});
