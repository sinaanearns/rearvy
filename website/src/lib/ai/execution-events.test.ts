import assert from "node:assert/strict";
import test from "node:test";

import { executionEventsFromParts, toolLabel } from "./execution-events";
import { workAdapter } from "@/lib/voice/notch/island/island-sources";

const ctx = { now: 10_000, userId: "u1" };

test("tool names read as plain labels", () => {
  assert.equal(toolLabel("searchWeb"), "Search web");
  assert.equal(toolLabel("getGmailThread"), "Get gmail thread");
  assert.equal(toolLabel("!!"), "Working");
});

test("tool parts become one event per call in the order called", () => {
  const events = executionEventsFromParts([
    { type: "text" },
    { type: "tool-searchWeb", toolCallId: "a", state: "output-available", output: { ok: true } },
    { type: "tool-sendSlackMessage", toolCallId: "b", state: "approval-requested", approval: { id: "ap1" } },
    { type: "dynamic-tool", toolName: "mcpTool", toolCallId: "c", state: "input-available" },
    { type: "tool-readFile", toolCallId: "d", state: "output-error", errorText: "denied" },
    { type: "tool-getRevenue", toolCallId: "e", state: "output-available", output: { ok: false, error: "no data" } },
    { type: "tool-saveMemory", toolCallId: "f", state: "output-denied" },
  ]);
  assert.deepEqual(events.map((e) => e.type), [
    "completed", "approval_required", "tool_called", "failed", "failed", "failed",
  ]);
  const approval = events[1];
  assert.equal(approval.type === "approval_required" && approval.approvalId, "ap1");
  assert.equal(events[3].type === "failed" && events[3].message, "denied");
  assert.equal(events[4].type === "failed" && events[4].message, "no data");
});

test("the work activity shows the real current step and never invents progress", () => {
  const events = executionEventsFromParts([
    { type: "tool-searchWeb", toolCallId: "a", state: "output-available" },
    { type: "tool-fetchWebPage", toolCallId: "b", state: "input-available" },
  ]);
  const [activity] = workAdapter.derive({ events, startedAt: 4_000 }, ctx);
  assert.equal(activity.status, "active");
  assert.equal(activity.detail, "Fetch web page");
  assert.equal(activity.progress, undefined);
  assert.deepEqual(activity.steps?.map((s) => s.state), ["done", "current"]);
  assert.equal(activity.clock?.elapsedMs, 6_000);
});

test("no activity when nothing is running, or when an approval card owns the moment", () => {
  assert.deepEqual(workAdapter.derive(null, ctx), []);
  const done = executionEventsFromParts([{ type: "tool-searchWeb", toolCallId: "a", state: "output-available" }]);
  assert.deepEqual(workAdapter.derive({ events: done, startedAt: null }, ctx), []);
  const waiting = executionEventsFromParts([
    { type: "tool-searchWeb", toolCallId: "a", state: "input-available" },
    { type: "tool-sendSlackMessage", toolCallId: "b", state: "approval-requested", approval: { id: "x" } },
  ]);
  assert.deepEqual(workAdapter.derive({ events: waiting, startedAt: null }, ctx), []);
});

test("a failed step with nothing running is reported as failed", () => {
  const events = executionEventsFromParts([{ type: "tool-readFile", toolCallId: "a", state: "output-error", errorText: "blocked" }]);
  const [activity] = workAdapter.derive({ events, startedAt: null }, ctx);
  assert.equal(activity.status, "failed");
  assert.equal(activity.detail, "blocked");
});
