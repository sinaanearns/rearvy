import assert from "node:assert/strict";
import test from "node:test";
import { isMariaGoodbyePhrase } from "./maria-session-commands";

test("recognizes natural end commands in a manually started Maria session", () => {
  for (const phrase of ["Bye Maria", "Goodbye, María.", "Good bye Maria", "Stop Maria", "Close Maria", "Maria, stop", "End Maria", "Cancel Maria"]) {
    assert.equal(isMariaGoodbyePhrase(phrase), true, phrase);
  }
});

test("ordinary questions and greetings do not end Maria's session", () => {
  for (const phrase of ["Hey Maria", "Hi Maria", "Maria, goodbye", "I sent Maria the report", "How is the business doing?"]) {
    assert.equal(isMariaGoodbyePhrase(phrase), false, phrase);
  }
});
