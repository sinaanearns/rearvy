import assert from "node:assert/strict";
import test from "node:test";
import { isPointingActionRequest } from "./pointer-intent";

test("cursor actions recognise singular/plural references, destinations and polite requests", () => {
  for (const text of [
    "Move this", "Merge those", "Add that", "move this to the right",
    "Please merge these cards into one", "Can you please add that to this document?",
    "Maria, move this over there.", "Hey Maria, could you merge those?", "Okay, please move this.",
    "I want you to add that", "I'd like you to move this", "go ahead and move that",
    "drag this here", "put that on the left", "combine these", "group those",
    "insert this into the slide", "attach that to the draft", "Ｍｏｖｅ　ｔｈｉｓ",
  ]) assert.equal(isPointingActionRequest(text), true, text);
});

test("ordinary tasks, temporal references, past/negative speech and quoted commands are not cursor actions", () => {
  for (const text of [
    "Add a reminder for tomorrow", "move our meeting to Friday", "merge the invoices",
    "add this week to the report", "move this Friday's meeting to Monday",
    "I moved this yesterday", "don't move this", "do not merge those",
    "please don't add that", "say move this", "\"move this\"", "explain what merge those means",
    "what's the weather", "send this email to David", "confirm", "add it", "",
  ]) assert.equal(isPointingActionRequest(text), false, text);
});

test("unbounded speech is never treated as a cursor action", () => {
  assert.equal(isPointingActionRequest(`move this ${"x".repeat(400)}`), false);
});
