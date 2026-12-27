import assert from "node:assert/strict";
import test from "node:test";
import {
  findToolPartByApprovalId,
  isFinalToolState,
  latestAssistantParts,
  toNotchAnswer,
  waitForApprovalOutcome,
} from "./notch-chat";

const assistant = (parts: Array<Record<string, unknown>>) => ({ role: "assistant", parts: parts as Array<{ type: string }> });
const user = { role: "user", parts: [{ type: "text" }] };

test("the latest assistant parts are the newest assistant message's", () => {
  const messages = [assistant([{ type: "text" }]), user, assistant([{ type: "tool-x" }, { type: "text" }]), user];
  assert.deepEqual(latestAssistantParts(messages).map((part) => part.type), ["tool-x", "text"]);
  assert.deepEqual(latestAssistantParts([user]), []);
});

test("a tool part is found by its approval id, newest message first", () => {
  const messages = [
    assistant([{ type: "tool-a", state: "approval-requested", approval: { id: "ap1" } }]),
    assistant([{ type: "tool-a", state: "output-available", approval: { id: "ap1" } }]),
  ];
  assert.equal(findToolPartByApprovalId(messages, "ap1")?.state, "output-available");
  assert.equal(findToolPartByApprovalId(messages, "nope"), null);
});

test("only terminal tool states count as final", () => {
  for (const state of ["output-available", "output-error", "output-denied"]) assert.equal(isFinalToolState(state), true);
  for (const state of ["approval-requested", "approval-responded", "input-available", undefined]) {
    assert.equal(isFinalToolState(state), false);
  }
});

test("waiting returns as soon as the approved tool reaches a final state", async () => {
  let polls = 0;
  const messages = () => {
    polls += 1;
    return [assistant([{ type: "tool-createCalendarEvent", state: polls < 4 ? "approval-responded" : "output-available", approval: { id: "ap1", approved: true } }])];
  };
  const outcome = await waitForApprovalOutcome(messages, "ap1", { sleep: async () => undefined });
  assert.equal(outcome.status, "finished");
  assert.equal(polls, 4);
});

test("waiting gives up at the deadline and reports the last part it saw", async () => {
  let clock = 0;
  const messages = () => [assistant([{ type: "tool-x", state: "approval-responded", approval: { id: "ap1" } }])];
  const outcome = await waitForApprovalOutcome(messages, "ap1", {
    timeoutMs: 1000,
    intervalMs: 300,
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
  });
  assert.equal(outcome.status, "timeout");
  assert.equal(outcome.part?.state, "approval-responded");
});

test("waiting copes with the part not existing yet", async () => {
  let clock = 0;
  const outcome = await waitForApprovalOutcome(() => [], "ap1", {
    timeoutMs: 500,
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
  });
  assert.deepEqual(outcome, { status: "timeout", part: null });
});

test("the on-screen answer is the first paragraph without markdown, trimmed at a word", () => {
  assert.equal(toNotchAnswer("I've drafted the email to **David**.\n\nHere is more detail."), "I've drafted the email to David.");
  const long = "word ".repeat(100);
  const answer = toNotchAnswer(long, 60);
  assert.ok(answer.endsWith("…"));
  assert.ok(answer.length <= 61);
  assert.equal(toNotchAnswer(""), "");
});
