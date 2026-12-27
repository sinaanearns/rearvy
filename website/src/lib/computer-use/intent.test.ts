import assert from "node:assert/strict";
import test from "node:test";
import { isComputerTaskIntent } from "./intent";

test("requests to work the computer are computer tasks", () => {
  for (const yes of [
    "Can you close, uh, the WhatsApp tab?",
    "close the WhatsApp tab",
    "Close Excel using my mouse.",
    "open Slack",
    "switch to the Chrome window",
    "click the Save button",
    "minimise this window",
    "go to the YouTube tab",
    "scroll down",
    "do it with my mouse",
  ]) assert.equal(isComputerTaskIntent(yes), true, yes);
});

test("questions and chat are not computer tasks", () => {
  for (const no of [
    "what is a browser tab",
    "explain how to close a window in Windows",
    "tell me about Excel",
    "how do I close a tab",
    "hello there",
    "what's the weather",
  ]) assert.equal(isComputerTaskIntent(no), false, no);
});
