import assert from "node:assert/strict";
import test from "node:test";
import { explicitlyRequestsWorkerSchedule, resolveWorkerSendMode } from "./coworker-scheduling";

test("scheduling controls unlock only for an explicit scheduling or recurring command", () => {
  for (const request of [
    "Schedule this report", "Please schedule it", "Can you schedule competitor research?",
    "I want you to schedule this task", "Set up a recurring competitor check",
    "Check competitor prices every day", "Monitor sales each morning",
    "Run the report every 30 minutes", "Please check competitors daily at 9",
    "Draft a report weekly.", "Repeat this task every Monday",
    "Schedule this report; never send it without approval.",
    "Check prices every day until I stop you.",
  ]) assert.equal(explicitlyRequestsWorkerSchedule(request), true, request);
});

test("ordinary work, questions, quoted examples and withheld permission do not unlock schedules", () => {
  for (const request of [
    "", "hi", "Research my competitors", "Keep working on finding leads",
    "Write a weekly newsletter about our launch", "Review the daily schedule",
    "What can you schedule?", "How do I check prices every day?",
    'Explain "Schedule this report"', 'Research the phrase "check prices every day"',
    "Imagine checking prices every day", "Don't schedule this task",
    "Please do not schedule it", "Schedule it only after I approve",
    "Schedule it if I say yes", "Stop checking prices every day",
    "Check prices every day? No, do not schedule it.",
  ]) assert.equal(explicitlyRequestsWorkerSchedule(request), false, request);
});

test("a stale interval selection falls back to chat, while an explicit request preserves the selected mode", () => {
  for (const request of ["", "Research competitors", "Don't schedule this task"]) {
    assert.equal(resolveWorkerSendMode("interval", request), "chat", request);
  }
  assert.equal(resolveWorkerSendMode("interval", "Check prices every day"), "interval");
  for (const mode of ["chat", "manual", "continuous"] as const) {
    assert.equal(resolveWorkerSendMode(mode, "Schedule this report"), mode, "requesting a schedule never selects it automatically");
    assert.equal(resolveWorkerSendMode(mode, "Research competitors"), mode);
  }
});
