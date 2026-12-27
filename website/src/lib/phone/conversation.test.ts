import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_CALL_MS,
  MAX_SILENCES,
  MAX_TURNS,
  cleanSpoken,
  disclosureLine,
  nextTurn,
  openingStep,
  stepToXml,
  systemPrompt,
  type ConversationState,
  type Generate,
} from "./conversation";

const now = new Date("2026-10-13T09:05:00Z");

function state(overrides: Partial<ConversationState> = {}): ConversationState {
  return {
    id: "call-1",
    businessId: "acme",
    businessName: "Acme",
    assistantId: "a1",
    assistantName: "Maya",
    direction: "outbound",
    country: "IN",
    counterpart: "+919876543210",
    objective: "your invoice from last week",
    recording: false,
    startedAt: "2026-10-13T09:00:00Z",
    turns: [],
    silences: 0,
    status: "active",
    endReason: null,
    needsCallback: false,
    optedOut: false,
    ...overrides,
  };
}

const model = (reply: string, endCall = false): Generate => async () => ({ reply, endCall });
const unusedModel: Generate = async () => {
  throw new Error("the model must not be called here");
};

test("every call opens by saying it is an AI, then why it is calling or how it can help", () => {
  assert.deepEqual(openingStep(state()), {
    action: "listen",
    say: "Hello, this is Maya, an AI assistant calling on behalf of Acme. I am calling about your invoice from last week. Is now a good time to talk?",
  });
  assert.equal(
    openingStep(state({ direction: "inbound", objective: "", recording: true })).say,
    "Hello, you have reached Acme. This is Maya, an AI assistant. This call is being recorded. How can I help you today?"
  );
  assert.match(disclosureLine({ assistantName: null, businessName: "Acme", recording: false, direction: "outbound" }), /an AI assistant calling on behalf of Acme/);
});

test("an ordinary turn goes to the model and keeps listening", async () => {
  const result = await nextTurn({ state: state(), callerSpeech: "Yes, go ahead.", now, generate: model("Great, it is about the unpaid amount of two hundred.") });
  assert.deepEqual(result.step, { action: "listen", say: "Great, it is about the unpaid amount of two hundred." });
  assert.deepEqual(result.state.turns.map((t) => t.role), ["caller", "assistant"]);
  assert.equal(result.state.status, "active");
});

test("the model can end the call, and then it hangs up", async () => {
  const result = await nextTurn({ state: state(), callerSpeech: "That is all, thanks.", now, generate: model("Thank you, goodbye.", true) });
  assert.equal(result.step.action, "hangup");
  assert.equal(result.state.status, "ended");
  assert.equal(result.state.endReason, "completed");
});

test("asking to stop calling ends the call at once and records the opt-out, without asking the model", async () => {
  for (const speech of ["Please stop calling me", "Don't call me again", "take me off your list", "I want to unsubscribe"]) {
    const result = await nextTurn({ state: state(), callerSpeech: speech, now, generate: unusedModel });
    assert.equal(result.step.action, "hangup", speech);
    assert.equal(result.state.optedOut, true, speech);
    assert.equal(result.state.endReason, "opted-out");
    assert.match(result.step.say, /not contacted again/);
  }
});

test("asking for a person becomes a callback request, never a pretence", async () => {
  for (const speech of ["Can I speak to a real person?", "I want a human", "Please transfer me to a manager", "get me someone"]) {
    const result = await nextTurn({ state: state(), callerSpeech: speech, now, generate: unusedModel });
    assert.equal(result.step.action, "hangup", speech);
    assert.equal(result.state.needsCallback, true, speech);
    assert.equal(result.state.endReason, "wants-human", speech);
    assert.match(result.step.say, /someone from Acme to call you back/);
  }
});

test("asked whether it is a robot, it always says it is an AI, in code, before anything the model says", async () => {
  for (const speech of ["Are you a robot?", "is this a real person", "Am I talking to a human?", "are you an AI"]) {
    const result = await nextTurn({ state: state(), callerSpeech: speech, now, generate: model("As I was saying, about your invoice.") });
    assert.match(result.step.say, /^Yes, I am an AI assistant for Acme, not a person\. As I was saying/, speech);
  }
});

test("silence is re-prompted once, then the call ends", async () => {
  const first = await nextTurn({ state: state(), callerSpeech: "", now, generate: unusedModel });
  assert.equal(first.step.action, "listen");
  assert.equal(first.state.silences, 1);
  const second = await nextTurn({ state: first.state, callerSpeech: "  ", now, generate: unusedModel });
  assert.equal(second.step.action, "hangup");
  assert.equal(second.state.endReason, "silence");
  assert.equal(MAX_SILENCES, 2);

  // Speaking again resets the silence count.
  const recovered = await nextTurn({ state: first.state, callerSpeech: "Hello?", now, generate: model("Hi there.") });
  assert.equal(recovered.state.silences, 0);
});

test("the call ends politely at the turn limit and the time limit", async () => {
  const many = state({ turns: Array.from({ length: MAX_TURNS }, () => ({ role: "assistant" as const, text: "x" })) });
  const turnLimit = await nextTurn({ state: many, callerSpeech: "And another thing", now, generate: unusedModel });
  assert.equal(turnLimit.state.endReason, "limit");

  const late = new Date(Date.parse("2026-10-13T09:00:00Z") + MAX_CALL_MS + 1_000);
  const timeLimit = await nextTurn({ state: state(), callerSpeech: "Tell me more", now: late, generate: unusedModel });
  assert.equal(timeLimit.state.endReason, "limit");
  assert.equal(timeLimit.step.action, "hangup");
});

test("a model failure or malformed reply ends the call gracefully and asks the business to follow up", async () => {
  for (const generate of [
    (async () => {
      throw new Error("provider down");
    }) as Generate,
    (async () => "not json") as Generate,
    (async () => ({ reply: "" })) as Generate,
    (async () => ({ reply: "x".repeat(500) })) as Generate,
  ]) {
    const result = await nextTurn({ state: state(), callerSpeech: "Yes", now, generate });
    assert.equal(result.step.action, "hangup");
    assert.equal(result.state.endReason, "error");
    assert.equal(result.state.needsCallback, true);
  }
});

test("a call that has ended stays ended", async () => {
  const result = await nextTurn({ state: state({ status: "ended", endReason: "completed" }), callerSpeech: "Hello?", now, generate: unusedModel });
  assert.equal(result.step.action, "hangup");
});

test("replies are cleaned for speech: no links or markup, bounded length", () => {
  assert.equal(cleanSpoken("Visit https://x.test/pay now, **please**.  [ok]"), "Visit now, please. ok");
  assert.equal(cleanSpoken("a".repeat(1000)).length, 420);
});

test("the instructions tell the model it is an AI, forbid secrets and promises, and ask for JSON", () => {
  const prompt = systemPrompt(state());
  assert.match(prompt, /AI assistant for Acme/);
  assert.match(prompt, /Never claim to be a human/);
  assert.match(prompt, /Never ask for passwords, card numbers/);
  assert.match(prompt, /"reply": string, "endCall": boolean/);
  assert.match(systemPrompt(state({ direction: "inbound" })), /A person has called Acme/);
});

test("steps become Plivo XML: listen with speech input, or speak and hang up, with text escaped", () => {
  const listen = stepToXml({ action: "listen", say: 'Is "now" ok & good <ready>?' }, { country: "IN", actionUrl: "https://app.test/turn?cid=1&x=2" });
  assert.match(listen, /^<\?xml version="1.0" encoding="UTF-8"\?><Response><GetInput action="https:\/\/app\.test\/turn\?cid=1&amp;x=2"/);
  assert.match(listen, /inputType="speech" language="en-IN" speechModel="phone_call"/);
  assert.match(listen, /<Speak language="en-IN">Is &quot;now&quot; ok &amp; good &lt;ready&gt;\?<\/Speak><\/GetInput>/);
  assert.match(listen, /<Redirect method="POST">https:\/\/app\.test\/turn\?cid=1&amp;x=2<\/Redirect><\/Response>$/);

  const hangup = stepToXml({ action: "hangup", say: "Goodbye." }, { country: "US", actionUrl: "https://app.test/turn" });
  assert.equal(hangup, '<?xml version="1.0" encoding="UTF-8"?><Response><Speak language="en-US">Goodbye.</Speak><Hangup/></Response>');
});
