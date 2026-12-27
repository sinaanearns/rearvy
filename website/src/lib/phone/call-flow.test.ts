import assert from "node:assert/strict";
import test from "node:test";

import { createCallFlow, TRANSCRIPT_RETENTION_DAYS, type CallStore } from "./call-flow";
import type { ConsentRecord, ContactStore, OptOutRecord } from "./contacts";
import type { ConversationState } from "./conversation";

const t0 = new Date("2026-10-13T09:00:00Z");

function setup(options: { generate?: () => Promise<unknown> } = {}) {
  const calls = new Map<string, ConversationState>();
  const store: CallStore = {
    get: async (id) => calls.get(id) ?? null,
    save: async (state) => void calls.set(state.id, state),
    listRecent: async (businessId, limit) =>
      [...calls.values()]
        .filter((state) => state.businessId === businessId)
        .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
        .slice(0, limit),
    deleteStartedBefore: async (cutoff) => {
      let removed = 0;
      for (const [id, state] of calls) {
        if (Date.parse(state.startedAt) < cutoff.getTime()) {
          calls.delete(id);
          removed += 1;
        }
      }
      return removed;
    },
  };
  const optOuts = new Map<string, OptOutRecord>();
  const contacts: ContactStore = {
    getConsent: async (): Promise<ConsentRecord | null> => null,
    saveConsent: async () => undefined,
    getOptOut: async (b, n) => optOuts.get(`${b}|${n}`) ?? null,
    saveOptOut: async (r) => void optOuts.set(`${r.businessId}|${r.number}`, r),
  };
  const alerts: string[] = [];
  let time = t0.getTime();
  const flow = createCallFlow({
    store,
    contacts,
    generate: (options.generate ?? (async () => ({ reply: "Understood, thank you.", endCall: false }))) as never,
    now: () => new Date(time),
    notifyOwner: async (state, reason) => void alerts.push(`${state.id}:${reason}`),
  });
  return { flow, calls, optOuts, alerts, advance: (ms: number) => void (time += ms) };
}

function outbound(overrides: Partial<ConversationState> = {}): ConversationState {
  return {
    id: "call-1",
    businessId: "acme",
    businessName: "Acme",
    assistantId: "a1",
    assistantName: "Maya",
    direction: "outbound",
    country: "IN",
    counterpart: "+919876543210",
    objective: "your invoice",
    recording: false,
    startedAt: "2026-10-13T08:00:00Z",
    turns: [],
    silences: 0,
    status: "active",
    endReason: null,
    needsCallback: false,
    optedOut: false,
    ...overrides,
  };
}

test("an answered outbound call opens with the AI disclosure and starts the transcript", async () => {
  const { flow, calls } = setup();
  calls.set("call-1", outbound());
  const result = await flow.answerOutbound({ id: "call-1", calledNumber: "919876543210" });
  assert.equal(result.step.action, "listen");
  assert.match(result.step.say, /^Hello, this is Maya, an AI assistant calling on behalf of Acme\. I am calling about your invoice/);
  assert.equal(calls.get("call-1")?.turns.length, 1);
  assert.equal(calls.get("call-1")?.startedAt, t0.toISOString(), "the clock starts when the call is answered");
});

test("a call to a different number than the one authorised never talks", async () => {
  const { flow, calls } = setup();
  calls.set("call-1", outbound());
  const wrong = await flow.answerOutbound({ id: "call-1", calledNumber: "+919999999999" });
  assert.equal(wrong.step.action, "hangup");
  assert.doesNotMatch(wrong.step.say, /AI assistant/);
  assert.equal(calls.get("call-1")?.turns.length, 0);
});

test("an unknown, inbound or already-started call context cannot be answered as outbound", async () => {
  const { flow, calls } = setup();
  assert.equal((await flow.answerOutbound({ id: "missing", calledNumber: "+919876543210" })).step.action, "hangup");
  calls.set("in", outbound({ id: "in", direction: "inbound" }));
  assert.equal((await flow.answerOutbound({ id: "in", calledNumber: "+919876543210" })).step.action, "hangup");
  calls.set("started", outbound({ id: "started", turns: [{ role: "assistant", text: "hi" }] }));
  assert.equal((await flow.answerOutbound({ id: "started", calledNumber: "+919876543210" })).step.say, "Goodbye.");
});

test("each spoken turn advances and saves the conversation", async () => {
  const { flow, calls } = setup();
  calls.set("call-1", outbound());
  await flow.answerOutbound({ id: "call-1", calledNumber: "+919876543210" });
  const result = await flow.turn({ id: "call-1", speech: "Yes, tell me." });
  assert.deepEqual(result.step, { action: "listen", say: "Understood, thank you." });
  assert.deepEqual(calls.get("call-1")?.turns.map((t) => t.role), ["assistant", "caller", "assistant"]);
});

test("saying stop calling hangs up and records an opt-out that blocks every later contact", async () => {
  const { flow, calls, optOuts } = setup();
  calls.set("call-1", outbound());
  await flow.answerOutbound({ id: "call-1", calledNumber: "+919876543210" });
  const result = await flow.turn({ id: "call-1", speech: "Please stop calling me." });
  assert.equal(result.step.action, "hangup");
  assert.equal(optOuts.get("acme|+919876543210")?.channel, "phone call");
  // The call is over: any further webhook just hangs up.
  assert.equal((await flow.turn({ id: "call-1", speech: "hello" })).step.action, "hangup");
});

test("a caller who asks for a person leaves a callback request for the business", async () => {
  const { flow, calls, alerts } = setup();
  calls.set("call-1", outbound());
  await flow.answerOutbound({ id: "call-1", calledNumber: "+919876543210" });
  await flow.turn({ id: "call-1", speech: "I want to speak to a manager" });
  assert.deepEqual(alerts, ["call-1:wants-human"]);
});

test("a model failure ends the call and tells the business, without breaking the response", async () => {
  const { flow, calls, alerts } = setup({
    generate: async () => {
      throw new Error("provider down");
    },
  });
  calls.set("call-1", outbound());
  await flow.answerOutbound({ id: "call-1", calledNumber: "+919876543210" });
  const result = await flow.turn({ id: "call-1", speech: "Yes" });
  assert.equal(result.step.action, "hangup");
  assert.deepEqual(alerts, ["call-1:error"]);
});

test("an inbound call opens with the greeting and the AI disclosure, and the caller's opt-out is honoured too", async () => {
  const { flow, calls, optOuts } = setup();
  const opened = await flow.answerInbound({
    id: "in-1",
    business: { id: "acme", name: "Acme" },
    assistant: { id: "a1", name: "Maya" },
    from: "919876500000",
    recording: true,
  });
  assert.equal(opened.step.say, "Hello, you have reached Acme. This is Maya, an AI assistant. This call is being recorded. How can I help you today?");
  assert.equal(calls.get("in-1")?.counterpart, "+919876500000");
  assert.equal(calls.get("in-1")?.country, "IN");

  await flow.turn({ id: "in-1", speech: "Don't call me again" });
  assert.ok(optOuts.has("acme|+919876500000"));
});

test("old transcripts are deleted after a week", async () => {
  const { flow, calls, advance } = setup();
  calls.set("old", outbound({ id: "old", startedAt: "2026-10-01T00:00:00Z" }));
  calls.set("recent", outbound({ id: "recent", startedAt: "2026-10-12T00:00:00Z" }));
  advance(0);
  assert.equal(await flow.prune(), 1);
  assert.deepEqual([...calls.keys()], ["recent"]);
  assert.equal(TRANSCRIPT_RETENTION_DAYS, 7);
});
