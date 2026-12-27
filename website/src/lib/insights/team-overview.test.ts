import assert from "node:assert/strict";
import test from "node:test";

import { summarizeTeam, type TeamAssistant, type TeamMember, type TeamTask } from "./team-overview";

const NOW = new Date("2026-10-13T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

const members: TeamMember[] = [
  { id: "m1", employeeName: "Sam", role: "employee", status: "active" },
  { id: "m2", employeeName: "Priya", role: "employee", status: "active" },
  { id: "m3", employeeName: "Old Joe", role: "employee", status: "disabled" },
];
const assistants: TeamAssistant[] = [
  { id: "a1", name: "Sage", assigneeIds: ["m1"], status: "active", playbookCount: 3, role: { title: "Sales" } },
  { id: "a2", name: null, assigneeIds: ["m2"], status: "active", playbookCount: 0 },
];

function task(over: Partial<TeamTask>): TeamTask {
  return { assistantId: "a1", requestedBy: "m1", status: "done", createdAt: daysAgo(2), proposal: { ability: "send_text" }, ...over };
}

test("each person's assistant work is counted from real tasks in the window", () => {
  const tasks = [
    task({}), task({}), task({ status: "rejected" }), task({ status: "failed" }),
    task({ status: "awaiting-approval", origin: "assistant" }),
    task({ status: "done", escalation: "Not sure" }),
    task({ createdAt: daysAgo(60) }), // outside the window
  ];
  const result = summarizeTeam({ members, assistants, tasks, now: NOW });
  const sam = result.members.find((row) => row.memberId === "m1")!;
  assert.equal(sam.tasks, 6);
  assert.equal(sam.done, 3);
  assert.equal(sam.rejected, 1);
  assert.equal(sam.failed, 1);
  assert.equal(sam.waiting, 1);
  assert.equal(sam.selfStarted, 1);
  assert.equal(sam.heldForDecision, 1);
  assert.equal(sam.assistantName, "Sage");
  assert.equal(sam.assistantJob, "Sales");
  assert.equal(sam.playbooks, 3);
  assert.equal(sam.approvalRate, null, "fewer than five decisions says nothing");
});

test("an approval rate appears once there are enough decisions", () => {
  const tasks = [...Array(4).fill(0).map(() => task({})), task({ status: "rejected" })];
  assert.equal(summarizeTeam({ members, assistants, tasks, now: NOW }).members.find((row) => row.memberId === "m1")?.approvalRate, 80);
});

test("totals, waiting decisions and quiet people are reported", () => {
  const tasks = [task({ status: "awaiting-approval", createdAt: daysAgo(3) }), task({ status: "suggestion", createdAt: daysAgo(0.1) }), task({})];
  const result = summarizeTeam({ members, assistants, tasks, now: NOW });
  assert.deepEqual(result.totals, { people: 2, assistants: 2, tasks: 3, done: 1, waiting: 2, waitingOverADay: 1 });
  // Priya never used hers; Old Joe is disabled so he is not "quiet", he is gone.
  assert.deepEqual(result.quiet, ["Priya"]);
});

test("people with the most work come first, and a person with no assistant still appears", () => {
  const result = summarizeTeam({ members, assistants: [], tasks: [task({ requestedBy: "m2", assistantId: "x" })], now: NOW });
  assert.equal(result.members[0].memberId, "m2");
  assert.equal(result.members.find((row) => row.memberId === "m1")?.assistantName, null);
});
