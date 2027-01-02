import assert from "node:assert/strict";
import test from "node:test";
import { introducedName, nameQuestion, personalName } from "./personal-name";

test("questions and commands do not become introductions", () => {
  for (const text of [
    "What is my name?",
    "Call me tomorrow",
    "Call me an Uber",
    "Call me at noon",
    "My name is Bob?",
    "Write a story where my name is Alice",
    "Call me +1 555 1234",
  ]) {
    assert.equal(introducedName(text), undefined, text);
  }
  assert.ok(nameQuestion("what is my name"));
  assert.equal(nameQuestion("What is my name and my job?"), false);
  assert.equal(
    introducedName("Please remember that my name is Ana María."),
    "Ana María",
  );
});

test("inactive and unrelated project names cannot override a personal name", () => {
  const notes = [
    { tags: ["identity"], content: "My name is Alice", project_id: "one" },
    { tags: ["identity"], content: "My name is Charlie", is_active: false },
  ];
  assert.equal(personalName(notes, "Sam", "Tony", "one"), "Alice");
  assert.equal(personalName(notes, "Sam", "Tony", "two"), "Sam");
  assert.equal(personalName(notes, "", "Tony"), "Tony");
  assert.equal(personalName(notes, "User", "person@example.org"), undefined);
});
