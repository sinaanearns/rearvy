import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSimpleGreetingResponse,
  detectSimpleGreetingIntent,
} from "./simple-greeting.ts";

test("detects short English greeting variants", () => {
  assert.deepEqual(detectSimpleGreetingIntent("heyy"), { salutation: "hey" });
  assert.deepEqual(detectSimpleGreetingIntent("Hello!"), { salutation: "hello" });
  assert.deepEqual(detectSimpleGreetingIntent("hi there"), { salutation: "hi" });
  assert.deepEqual(detectSimpleGreetingIntent("good morning"), {
    salutation: "good-morning",
  });
});

test("does not hijack greeting-prefixed task requests", () => {
  assert.equal(detectSimpleGreetingIntent("hey open google"), null);
  assert.equal(detectSimpleGreetingIntent("hi can you send a gmail"), null);
  assert.equal(detectSimpleGreetingIntent("hello fix this bug"), null);
});

test("builds English-only greeting copy", () => {
  const intent = detectSimpleGreetingIntent("heyy");

  assert.equal(
    intent ? buildSimpleGreetingResponse(intent) : "",
    "Hey. What would you like to work on?"
  );
});

test("Maria's text greeting recognizes her name and uses casual wording", () => {
  assert.equal(detectSimpleGreetingIntent("Hey Maria"), null);
  assert.deepEqual(detectSimpleGreetingIntent("Hey Maria", true), { salutation: "hey" });
  assert.equal(detectSimpleGreetingIntent("Hey, how are you?", true), null);
  assert.equal(buildSimpleGreetingResponse({ salutation: "hey" }, true), "Hey!\n\nHow’s it going?");
});

test("Maria's greeting replies get more familiar after earlier conversations", () => {
  const intent = { salutation: "good-morning" } as const;
  assert.equal(buildSimpleGreetingResponse(intent, true, "returning"), "Good morning!\n\nHow’ve you been?");
  assert.equal(buildSimpleGreetingResponse(intent, true, "familiar"), "Good morning!\n\nHow’s your day shaping up?");
});
