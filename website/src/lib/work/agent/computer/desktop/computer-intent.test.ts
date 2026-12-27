import assert from "node:assert/strict";
import test from "node:test";

import { isComputerRequest } from "./computer-intent";

test("instructions to use the computer are recognised", () => {
  for (const text of [
    "open rearvy",
    "Open google",
    "please open instagram",
    "can you go to example.com",
    "download rearvy app",
    "search for cheap flights to goa",
    "log into instagram",
    "go to youtube and play lofi",
    "hey could you launch firefox",
    "check the price on the browser",
    "scroll down",
  ]) {
    assert.equal(isComputerRequest(text), true, text);
  }
});

test("questions and ordinary talk are left to the conversation", () => {
  for (const text of [
    "how do I open a new tab?",
    "what is rearvy",
    "why did the download fail",
    "write me a poem",
    "summarise my emails",
    "",
    "x".repeat(500),
  ]) {
    assert.equal(isComputerRequest(text), false, text.slice(0, 30));
  }
});
