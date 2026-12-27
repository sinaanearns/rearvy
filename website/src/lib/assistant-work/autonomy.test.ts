import assert from "node:assert/strict";
import test from "node:test";

import {
  WINDOW,
  callConfidence,
  handlingFor,
  levelOf,
  ownerAllowsAutonomy,
  ownerSetsLevel,
  predictedApproval,
  recordOutcome,
  startingRecord,
  type Ability,
  type AutonomyState,
  type Outcome,
} from "./autonomy";

const now = new Date("2026-10-13T09:00:00Z");

function feed(ability: Ability, outcomes: Outcome[], start: AutonomyState = {}) {
  let state = start;
  let last;
  for (const outcome of outcomes) {
    const result = recordOutcome(state, ability, outcome, now);
    state = result.state;
    last = result.decision;
  }
  return { state, decision: last };
}

test("every ability starts at suggest: the assistant prepares work and a person approves it", () => {
  assert.equal(levelOf({}, "place_call"), "suggest");
  assert.deepEqual(handlingFor("place_call", "suggest"), { kind: "needs-approval", approver: "user" });
});

test("fifteen clean approvals in a row earn review; a changed approval does not count as clean", () => {
  const almost = feed("send_text", [...Array(14).fill("approved"), "approved-edited"] as Outcome[]);
  assert.equal(levelOf(almost.state, "send_text"), "suggest", "an edit means it was not right as written");

  const earned = feed("send_text", Array(15).fill("approved") as Outcome[]);
  assert.equal(levelOf(earned.state, "send_text"), "review");
  assert.deepEqual(earned.decision?.change, { from: "suggest", to: "review", reason: "15 approvals in a row, none changed." });
  assert.deepEqual(earned.state.send_text?.history, [], "the new level is earned on its own results");
});

test("acting entirely alone needs 20 clean reviewed actions and the owner's explicit yes", () => {
  let state = feed("place_call", Array(15).fill("approved") as Outcome[]).state;
  assert.equal(levelOf(state, "place_call"), "review");

  const waiting = feed("place_call", Array(WINDOW).fill("approved") as Outcome[], state);
  assert.equal(levelOf(waiting.state, "place_call"), "review", "without the owner's yes it stays at review");
  assert.equal(waiting.decision?.pendingOwnerApproval, "autonomous", "and the owner is asked");

  state = ownerAllowsAutonomy(state, "place_call", now);
  const promoted = feed("place_call", Array(WINDOW).fill("approved") as Outcome[], state);
  assert.equal(levelOf(promoted.state, "place_call"), "autonomous");
  assert.deepEqual(handlingFor("place_call", "autonomous"), { kind: "execute" });
});

test("a flagged mistake drops one level at once and the climb starts again", () => {
  let state: AutonomyState = ownerAllowsAutonomy({}, "place_call", now);
  state = feed("place_call", Array(15).fill("approved") as Outcome[], state).state;
  state = feed("place_call", Array(WINDOW).fill("approved") as Outcome[], state).state;
  assert.equal(levelOf(state, "place_call"), "autonomous");

  const hit = recordOutcome(state, "place_call", "flagged", now);
  assert.equal(levelOf(hit.state, "place_call"), "review");
  assert.equal(hit.decision.change?.reason, "A mistake was flagged.");
  assert.equal(hit.state.place_call?.ownerApprovedLevel, "review", "the owner's agreement is cleared by a mistake");
});

test("three rejections in the last ten send it back to suggest", () => {
  const reviewed = feed("send_text", Array(15).fill("approved") as Outcome[]).state;
  assert.equal(levelOf(reviewed, "send_text"), "review");
  const bad = feed("send_text", ["rejected", "approved", "rejected", "approved", "rejected"], reviewed);
  assert.equal(levelOf(bad.state, "send_text"), "suggest");
  assert.equal(bad.decision?.change?.reason, "Three of the last ten were rejected.");
});

test("signing and paying are capped at suggest forever, and only the owner can approve them", () => {
  for (const ability of ["prepare_signature", "prepare_payment"] as const) {
    let state = ownerAllowsAutonomy({}, ability, now);
    state = feed(ability, Array(200).fill("approved") as Outcome[], state).state;
    assert.equal(levelOf(state, ability), "suggest", `${ability} never climbs`);
    assert.deepEqual(handlingFor(ability, "autonomous"), { kind: "needs-approval", approver: "owner" }, "even if it somehow had a higher level");
    assert.deepEqual(handlingFor(ability, "review"), { kind: "needs-approval", approver: "owner" });
  }
  // Setting a higher level by hand cannot lift the ceiling either.
  assert.equal(levelOf(ownerSetsLevel({}, "prepare_payment", "autonomous", now), "prepare_payment"), "suggest");
});

test("the owner can cap an ability lower than it earned, at once", () => {
  const earned = feed("send_text", Array(15).fill("approved") as Outcome[]).state;
  assert.equal(levelOf(earned, "send_text"), "review");
  const capped = ownerSetsLevel(earned, "send_text", "shadow", now);
  assert.equal(levelOf(capped, "send_text"), "shadow");
  assert.deepEqual(handlingFor("send_text", "shadow"), { kind: "suggest-only", approver: "none" });
});

test("shadow mode earns its way up through right suggestions", () => {
  const start = ownerSetsLevel({}, "take_note", "shadow", now);
  const result = feed("take_note", Array(10).fill("approved") as Outcome[], start);
  assert.equal(levelOf(result.state, "take_note"), "suggest");
});

test("each level maps to what happens to the work, and to how sure a phone call counts as", () => {
  assert.deepEqual(handlingFor("send_text", "review"), { kind: "execute-then-review" });
  assert.equal(callConfidence("shadow"), 0);
  assert.equal(callConfidence("suggest"), 0.5);
  assert.equal(callConfidence("review"), 0.75);
  assert.equal(callConfidence("autonomous"), 0.9);
  // Only review and above clear the 0.7 bar the call gate requires to go without the owner.
  assert.ok(callConfidence("suggest") < 0.7 && callConfidence("review") >= 0.7);
});

test("approval likelihood is only offered once there is a record, and edited approvals count as approved", () => {
  assert.equal(predictedApproval({}, "send_text"), null);
  const few = feed("send_text", ["approved", "approved"]);
  assert.equal(predictedApproval(few.state, "send_text"), null, "too little to say");
  const mixed = feed("send_text", ["approved", "approved-edited", "rejected", "approved", "approved"]);
  assert.equal(predictedApproval(mixed.state, "send_text"), 0.8);
  assert.equal(startingRecord(now).level, "suggest");
});
