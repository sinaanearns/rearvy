import assert from "node:assert/strict";
import test from "node:test";

import { detectBusinessSetupIntent, detectPlaybookIntent } from "./business-intent";

test("describing or setting up a business is recognised", () => {
  for (const text of [
    "I run a small specialty coffee roastery in Leeds. Please set up Rearvy for my business.",
    "We own a bakery in Karachi",
    "set up Rearvy for my business",
    "Can you manage my company for me?",
    "organise my online shop",
    "My agency sells social media packages",
    "i started a dental clinic last year",
  ]) {
    assert.equal(detectBusinessSetupIntent(text), true, text);
  }
});

test("ordinary requests are not mistaken for business setup", () => {
  for (const text of [
    "What is the weather in Leeds?",
    "Write a poem about coffee",
    "run the tests in my project",
    "find me a good roastery near me",
    "",
    null,
  ]) {
    assert.equal(detectBusinessSetupIntent(text), false, String(text));
  }
});

test("explaining how a job is done here is recognised as a playbook", () => {
  for (const text of [
    "Here's how we handle refund requests: first check the order",
    "Our process for new leads is to call within an hour",
    "Whenever a client complains we always apologise first",
    "teach you how we reply to wedding enquiries",
  ]) {
    assert.equal(detectPlaybookIntent(text), true, text);
  }
  assert.equal(detectPlaybookIntent("How do I handle a refund in Stripe?"), false);
  assert.equal(detectPlaybookIntent("What is our refund policy?"), false);
});
