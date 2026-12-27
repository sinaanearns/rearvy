import assert from "node:assert/strict";
import test from "node:test";

import { groupActivities } from "./activity-groups";
import { describeToolActivity, toActivityRecord, type AiActivity } from "./ai-activity";

test("a drafted email reads as something a person would say", () => {
  const entry = describeToolActivity({ name: "prepareGmailMessage", args: { subject: "Invoice 42", to: "dana@acme.com", body: "SECRET BODY" }, result: { ok: true } });
  assert.deepEqual(entry, { kind: "email", title: "Prepared an email: Invoice 42", detail: "dana@acme.com", status: "done" });
  assert.equal(JSON.stringify(entry).includes("SECRET BODY"), false);
});

test("a calendar event, a failed call and a generic tool", () => {
  assert.equal(describeToolActivity({ name: "createCalendarEvent", args: { title: "Review" }, result: {} })?.title, "Created an event: Review");
  const failed = describeToolActivity({ name: "createCalendarEvent", args: {}, result: { error: "no access" } });
  assert.equal(failed?.status, "failed");
  assert.match(failed?.title ?? "", /didn't finish/);
  assert.equal(describeToolActivity({ name: "getTopProducts", args: {}, result: {} })?.title, "Checked top products");
  assert.equal(describeToolActivity({ name: "getCalendarEvents", args: {}, result: {} })?.kind, "calendar");
});

test("tools that run on every turn are not listed", () => {
  for (const name of ["getCurrentDate", "askUser", "searchMemories"]) {
    assert.equal(describeToolActivity({ name, args: {}, result: {} }), null, name);
  }
});

test("credential-looking arguments are redacted", () => {
  const entry = describeToolActivity({ name: "sendSlackMessage", args: { channel: "https://user:hunter2@example.com/hook" }, result: {} });
  assert.equal(JSON.stringify(entry).includes("hunter2"), false);
});

test("records with missing fields are dropped", () => {
  assert.equal(toActivityRecord("a", { kind: "email" }), null);
  assert.equal(toActivityRecord("a", { kind: "email", title: "x", created_at: "2026-10-03T00:00:00.000Z" })?.status, "done");
});

test("entries are grouped by hour with a Today / Yesterday heading in the viewer's zone", () => {
  const make = (created_at: string, title: string): AiActivity => ({ id: title, kind: "task", title, detail: null, status: "done", source: "chat", created_at });
  const now = new Date("2026-10-03T10:00:00Z");
  const groups = groupActivities(
    [make("2026-10-03T09:40:00Z", "a"), make("2026-10-03T09:05:00Z", "b"), make("2026-10-03T07:50:00Z", "c"), make("2026-10-02T09:00:00Z", "d")],
    now,
    "UTC"
  );
  assert.deepEqual(groups.map((group) => [group.label, group.items.map((item) => item.id)]), [
    ["Today, 9:40 AM", ["a", "b"]],
    ["Today, 7:50 AM", ["c"]],
    ["Yesterday, 9:00 AM", ["d"]],
  ]);
});
