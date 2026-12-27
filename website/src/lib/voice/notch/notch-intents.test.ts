import assert from "node:assert/strict";
import test from "node:test";
import { isActivityPanelRequest, isPointingRequest, isScreenQuestion, matchCardVoiceCommand } from "./notch-intents";
import type { NotchCard } from "./notch-cards";

const email: NotchCard = {
  kind: "email-compose",
  id: "mail1",
  accountName: "Work",
  fromEmail: "me@company.com",
  availableFrom: ["me@company.com"],
  to: ["david@company.com"],
  cc: [],
  bcc: [],
  subject: "Hello",
  body: "Hi",
  references: [],
  canSend: true,
  canDraft: true,
  warning: null,
};

const event: NotchCard = {
  kind: "calendar-event",
  id: "cal1",
  heading: "New Event",
  status: "pending",
  approvalId: "ap1",
  title: "Design review",
  startIso: null,
  endIso: null,
  location: null,
  attendees: [],
  meet: false,
  htmlLink: null,
  message: null,
};

test("saying send confirms the one email on screen", () => {
  for (const phrase of ["send it", "Send.", "okay send it", "yes, send it", "go ahead and send it", "send the email", "send it now please", "Maria, send it"]) {
    assert.deepEqual(matchCardVoiceCommand(phrase, [email]), { type: "confirm", cardId: "mail1" }, phrase);
  }
});

test("a bare yes never sends an email", () => {
  for (const phrase of ["yes", "ok", "sounds good", "go ahead", "do it", "confirm"]) {
    assert.equal(matchCardVoiceCommand(phrase, [email]), null, phrase);
  }
});

test("a bare yes confirms a lone calendar event", () => {
  for (const phrase of ["yes", "yes please", "create it", "book it", "confirm", "looks good", "schedule it"]) {
    assert.deepEqual(matchCardVoiceCommand(phrase, [event]), { type: "confirm", cardId: "cal1" }, phrase);
  }
});

test("with an email and an event both waiting, send picks the email and yes picks the event", () => {
  assert.deepEqual(matchCardVoiceCommand("send it", [email, event]), { type: "confirm", cardId: "mail1" });
  assert.deepEqual(matchCardVoiceCommand("create it", [email, event]), { type: "confirm", cardId: "cal1" });
});

test("two events waiting makes a bare confirmation ambiguous", () => {
  assert.equal(matchCardVoiceCommand("yes", [event, { ...event, id: "cal2" }]), null);
});

test("cancel words dismiss; nothing matches without an actionable card", () => {
  for (const phrase of ["cancel", "never mind", "discard", "don't send", "scratch that", "no cancel it"]) {
    assert.deepEqual(matchCardVoiceCommand(phrase, [email]), { type: "dismiss" }, phrase);
  }
  assert.equal(matchCardVoiceCommand("send it", []), null);
  assert.equal(matchCardVoiceCommand("yes", [{ ...event, status: "created", approvalId: null }]), null);
});

test("long or unrelated speech is not a card command", () => {
  assert.equal(matchCardVoiceCommand("send it to david and also cc maya on the thread", [email]), null);
  assert.equal(matchCardVoiceCommand("what is the weather", [email, event]), null);
  assert.equal(matchCardVoiceCommand("", [email]), null);
});

test("an email that cannot be sent is not confirmed by saying send", () => {
  assert.equal(matchCardVoiceCommand("send it", [{ ...email, canSend: false, canDraft: true } as NotchCard]), null);
});

test("pointing requests are recognised", () => {
  for (const phrase of [
    "Can you find and open this person's LinkedIn?",
    "what is this",
    "What's that",
    "summarize this page",
    "reply to this",
    "translate this",
    "who is this guy",
    "what does this mean",
    "the word under my cursor",
    "I'm pointing at the invoice",
    "explain this error",
  ]) {
    assert.equal(isPointingRequest(phrase), true, phrase);
  }
});

test("ordinary requests never attach the screen", () => {
  for (const phrase of [
    "send an email to David about Thursday",
    "send this email to David",
    "write this message to Maya",
    "remind me to send Maya the deck",
    "schedule a meeting with David at 2",
    "what's the weather today",
    "find that PDF",
    "list last year's tax returns",
    "",
  ]) {
    assert.equal(isPointingRequest(phrase), false, phrase);
  }
});

test("move, merge and add attach cursor context and keep the tool/approval route", () => {
  for (const phrase of [
    "Move this", "Merge those", "Add that", "please move this over there",
    "can you merge those and explain what changed?", "Maria, add that to my document",
  ]) {
    assert.equal(isPointingRequest(phrase), true, phrase);
    assert.equal(isScreenQuestion(phrase), false, phrase);
  }
});

test("pointing actions never approve a waiting card", () => {
  for (const phrase of ["Add that", "add this", "Move this", "Merge those", "please add these"]) {
    assert.equal(matchCardVoiceCommand(phrase, [event]), null, phrase);
    assert.equal(matchCardVoiceCommand(phrase, [email, event]), null, phrase);
  }
  assert.deepEqual(matchCardVoiceCommand("add it", [event]), { type: "confirm", cardId: "cal1" });
});

test("questions about the screen are answered directly, in the notch", () => {
  for (const phrase of [
    "What do you see on my screen right now?",
    "take a screenshot and analyze it",
    "analyze my screen",
    "describe the current window",
    "what is this error",
    "explain this error",
    "translate this",
    "what does this mean",
  ]) {
    assert.equal(isScreenQuestion(phrase), true, phrase);
  }
});

test("a screen request that acts on something, or only takes a picture, keeps the chat route", () => {
  for (const phrase of [
    "take a screenshot",
    "take a screenshot and send it to David",
    "reply to this",
    "forward this email to Maya",
    "fix this error",
    "send an email to David about Thursday",
    "what's the weather today",
    "",
  ]) {
    assert.equal(isScreenQuestion(phrase), false, phrase);
  }
});

test("asking to see what Maria did opens the activity panel", () => {
  for (const phrase of [
    "show me what you did",
    "Show my activity",
    "open the history",
    "what did you do today?",
    "what have you done so far",
    "pull up what Maria did",
  ]) {
    assert.equal(isActivityPanelRequest(phrase), true, phrase);
  }
});

test("other requests do not open the activity panel", () => {
  for (const phrase of [
    "what did David say in his email",
    "show me my calendar",
    "open my email",
    "what is the weather",
    "show the sales history for March",
    "",
  ]) {
    assert.equal(isActivityPanelRequest(phrase), false, phrase);
  }
});

test("show-me-where requests are screen questions that get the pointer", async () => {
  const { isGuidanceRequest } = await import("./notch-intents");
  for (const spoken of [
    "Where is the export button?",
    "where do I click to change my password",
    "Show me where the settings are",
    "walk me through this form",
    "which button sends the invoice",
    "How do I find the billing settings page",
  ]) {
    assert.equal(isGuidanceRequest(spoken), true, spoken);
    assert.equal(isScreenQuestion(spoken), true, spoken);
  }
  for (const spoken of ["How do I bake bread", "where is Paris", "send an email to David", "what's the weather"]) {
    assert.equal(isGuidanceRequest(spoken), false, spoken);
  }
});

test("saying the answer is on my screen attaches the screen even for an action verb", async () => {
  const { referencesScreen } = await import("./notch-intents");
  for (const spoken of ["From my screen. Change the model to Haiku", "look at my screen", "what's on the screen", "read this off my screen"]) {
    assert.equal(referencesScreen(spoken), true, spoken);
  }
  for (const spoken of ["Send an email to David", "turn the screen brightness down", "I want you to change Sonnet with Haiku"]) {
    assert.equal(referencesScreen(spoken), false, spoken);
  }
});

test("adverbs between the question word and 'this' still point at the screen", () => {
  for (const spoken of ["What exactly is this?", "Who even is that", "what the heck is this", "what does this actually mean", "what exactly does this do"]) {
    assert.equal(isPointingRequest(spoken), true, spoken);
    assert.equal(isScreenQuestion(spoken), true, spoken);
  }
  assert.equal(isPointingRequest("what exactly is a mortgage"), false);
});
