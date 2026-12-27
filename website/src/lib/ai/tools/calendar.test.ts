import assert from "node:assert/strict";
import test from "node:test";
import { getCalendarEvents, createCalendarEvent, updateCalendarEvent, findFreeTime } from "./calendar";
import type { ToolContext } from "../types";

test("calendar tools exports are valid functions", () => {
  assert.equal(typeof getCalendarEvents, "function");
  assert.equal(typeof createCalendarEvent, "function");
  assert.equal(typeof updateCalendarEvent, "function");
  assert.equal(typeof findFreeTime, "function");
});

test("calendar mutations require explicit tool approval", () => {
  const context = {
    userId: "test-user",
    adminDb: {} as ToolContext["adminDb"],
  } satisfies ToolContext;

  assert.equal(createCalendarEvent(context).needsApproval, true);
  assert.equal(updateCalendarEvent(context).needsApproval, true);
  assert.equal(getCalendarEvents(context).needsApproval, undefined);
});
