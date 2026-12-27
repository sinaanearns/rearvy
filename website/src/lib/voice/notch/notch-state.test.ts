import assert from "node:assert/strict";
import test from "node:test";
import type { NotchCard } from "./notch-cards";
import {
  initialNotchState,
  isNotchInteractive,
  isNotchPanelVisible,
  notchReducer,
  pendingCards,
  type NotchAction,
  type NotchState,
} from "./notch-state";

const draft: NotchCard = {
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
const list: NotchCard = { kind: "file-list", id: "files1", title: "Files", source: "device", items: [], total: 0 };

const run = (...actions: NotchAction[]): NotchState => actions.reduce(notchReducer, initialNotchState);

test("a quiet notch shows no panel and nothing clickable", () => {
  assert.equal(isNotchPanelVisible(initialNotchState), false);
  assert.equal(isNotchInteractive(initialNotchState), false);
});

test("waking Maria opens the panel in the listening state", () => {
  const state = run({ type: "session-start" });
  assert.equal(state.open, true);
  assert.equal(state.status, "listening");
  assert.equal(isNotchPanelVisible(state), true);
});

test("voice states map onto the notch's status", () => {
  const status = (voice: "idle" | "connecting" | "listening" | "speaking" | "working") =>
    run({ type: "voice", state: voice }).status;
  assert.equal(status("connecting"), "listening");
  assert.equal(status("listening"), "listening");
  assert.equal(status("working"), "thinking");
  assert.equal(status("speaking"), "speaking");
  assert.equal(status("idle"), "idle");
});

test("speech shows as the first line and replaces the last answer", () => {
  const state = run(
    { type: "result", answer: "old answer", cards: [] },
    { type: "utterance", text: "Can you list last year's tax returns?" }
  );
  assert.equal(state.utterance, "Can you list last year's tax returns?");
  assert.equal(state.answer, "");
});

test("thinking records whether Maria is reading the screen", () => {
  assert.equal(run({ type: "thinking", pointing: true }).pointing, true);
  const done = run({ type: "thinking", pointing: true }, { type: "result", answer: "It is Kai.", cards: [] });
  assert.equal(done.pointing, false);
  assert.equal(done.answer, "It is Kai.");
});

test("a reply with cards replaces the earlier cards", () => {
  const state = run({ type: "result", answer: "", cards: [list] }, { type: "result", answer: "", cards: [draft] });
  assert.deepEqual(state.cards.map((card) => card.id), ["mail1"]);
});

test("a reply without cards must not discard a draft that is still waiting", () => {
  const state = run({ type: "result", answer: "", cards: [draft] }, { type: "result", answer: "It is 3 PM.", cards: [] });
  assert.deepEqual(state.cards.map((card) => card.id), ["mail1"]);
  assert.equal(state.answer, "It is 3 PM.");
});

test("a reply without cards does clear finished, non-actionable cards", () => {
  const state = run({ type: "result", answer: "", cards: [list] }, { type: "result", answer: "Done.", cards: [] });
  assert.deepEqual(state.cards, []);
});

test("waking again keeps a pending draft so the user can say send it", () => {
  const state = run(
    { type: "result", answer: "", cards: [draft, list] },
    { type: "session-start" }
  );
  assert.deepEqual(state.cards.map((card) => card.id), ["mail1"]);
  assert.equal(state.utterance, "");
});

test("completing a card removes it and shows the confirmation toast", () => {
  const state = run(
    { type: "result", answer: "", cards: [draft] },
    { type: "card-busy", cardId: "mail1" },
    { type: "card-complete", cardId: "mail1", toast: { kind: "email-sent", label: "Email sent" } }
  );
  assert.deepEqual(state.cards, []);
  assert.equal(state.busyCardId, null);
  assert.deepEqual(state.toast, { id: 1, kind: "email-sent", label: "Email sent" });
});

test("finishing the last card clears its old draft text so the confirmation uses a compact notch", () => {
  const state = run(
    { type: "voice", state: "working" },
    { type: "utterance", text: "Email David" },
    { type: "result", answer: "Your draft is ready for review.", cards: [draft] },
    { type: "card-complete", cardId: draft.id, toast: { kind: "email-sent", label: "Email sent" } },
  );
  assert.equal(state.utterance, "");
  assert.equal(state.answer, "");
  assert.equal(state.status, "idle");
  assert.equal(state.open, false);
  assert.equal(isNotchPanelVisible(state), true, "the globe stays visible while the confirmation is displayed");
  assert.equal(isNotchPanelVisible(notchReducer(state, { type: "toast-clear", id: state.toast!.id })), false);
});

test("a confirmation preserves the active voice session and any other pending draft", () => {
  const anotherDraft = { ...draft, id: "mail2" };
  const state = run(
    { type: "voice", state: "listening" },
    { type: "result", answer: "Review your drafts.", cards: [draft, anotherDraft] },
    { type: "card-complete", cardId: draft.id, toast: { kind: "email-sent", label: "Email sent" } },
  );
  assert.equal(state.status, "listening");
  assert.equal(state.open, true);
  assert.equal(state.answer, "Review your drafts.");
  assert.deepEqual(pendingCards(state).map((card) => card.id), ["mail2"]);
  const lastDone = notchReducer(state, {
    type: "card-complete", cardId: "mail2", toast: { kind: "draft-saved", label: "Draft saved" },
  });
  assert.equal(lastDone.status, "listening");
  assert.equal(isNotchPanelVisible(notchReducer(lastDone, { type: "toast-clear", id: lastDone.toast!.id })), true);
});

test("a failed card action keeps the card and records the error against it", () => {
  const state = run(
    { type: "result", answer: "", cards: [draft] },
    { type: "card-busy", cardId: "mail1" },
    { type: "card-error", cardId: "mail1", message: "Reconnect Gmail." }
  );
  assert.equal(state.cards.length, 1);
  assert.equal(state.busyCardId, null);
  assert.deepEqual(state.cardError, { cardId: "mail1", message: "Reconnect Gmail." });
  assert.equal(notchReducer(state, { type: "card-busy", cardId: "mail1" }).cardError, null, "retrying clears the error");
});

test("a stale toast timer cannot clear a newer toast", () => {
  const first = run({ type: "toast", kind: "done", label: "A" });
  const second = notchReducer(first, { type: "toast", kind: "done", label: "B" });
  assert.equal(notchReducer(second, { type: "toast-clear", id: first.toast!.id }).toast?.label, "B");
  assert.equal(notchReducer(second, { type: "toast-clear", id: second.toast!.id }).toast, null);
});

test("clearing the answer closes an empty panel but leaves cards in place", () => {
  const closed = run({ type: "utterance", text: "hi" }, { type: "result", answer: "Hello", cards: [] }, { type: "answer-clear" });
  assert.equal(closed.open, false);
  assert.equal(closed.utterance, "");
  assert.equal(isNotchPanelVisible(closed), false);

  const withCard = run({ type: "result", answer: "Here", cards: [list] }, { type: "answer-clear" });
  assert.equal(withCard.cards.length, 1);
  assert.equal(withCard.answer, "");
});

test("dismissing closes the panel and drops every card, but keeps waiting reminders", () => {
  const state = run(
    { type: "reminder-due", reminder: { id: "r1", text: "Send Maya the deck", remindIso: "2026-10-04T09:00:00.000Z" } },
    { type: "result", answer: "x", cards: [draft] },
    { type: "dismiss" }
  );
  assert.equal(isNotchPanelVisible(state), false);
  assert.deepEqual(state.cards, []);
  assert.equal(state.reminders.length, 1);
  assert.equal(isNotchInteractive(state), true);
});

test("a reminder is listed once, capped, and cleared by id", () => {
  const reminder = (id: string) => ({ id, text: id, remindIso: "2026-10-04T09:00:00.000Z" });
  const twice = run({ type: "reminder-due", reminder: reminder("r1") }, { type: "reminder-due", reminder: reminder("r1") });
  assert.equal(twice.reminders.length, 1);

  const many = run(...["a", "b", "c", "d", "e", "f", "g"].map((id) => ({ type: "reminder-due", reminder: reminder(id) }) as const));
  assert.equal(many.reminders.length, 5);

  assert.deepEqual(notchReducer(twice, { type: "reminder-clear", id: "r1" }).reminders, []);
});

test("pendingCards lists only cards that still wait for the user", () => {
  const state = run({ type: "result", answer: "", cards: [draft, list] });
  assert.deepEqual(pendingCards(state).map((card) => card.id), ["mail1"]);
});

test("a detected meeting opens the panel until it is answered", () => {
  let state = notchReducer(initialNotchState, { type: "meeting-detected", app: "Zoom" });
  assert.deepEqual(state.meeting, { app: "Zoom" });
  assert.equal(isNotchPanelVisible(state), true);
  state = notchReducer(state, { type: "meeting-clear" });
  assert.equal(state.meeting, null);
  assert.equal(isNotchPanelVisible(state), false);
});

test("a running recording keeps the notch clickable without opening Maria's panel", () => {
  const state = notchReducer(initialNotchState, {
    type: "recording-update",
    recording: { state: "recording", app: "Zoom", elapsedMs: 5000, level: 0.4, detail: null },
  });
  assert.equal(isNotchInteractive(state), true);
  assert.equal(isNotchPanelVisible(state), false);
  assert.equal(isNotchInteractive(notchReducer(state, { type: "recording-update", recording: null })), false);
});
