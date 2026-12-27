import assert from "node:assert/strict";
import test from "node:test";

import { TrialRateLimiter, buildTrialEmail, parseTrialRequest } from "./trial-request";

test("a complete request is accepted and tidied", () => {
  const result = parseTrialRequest({ businessName: "  Acme   Ltd ", email: " Boss@Acme.COM ", phone: "+91 98765-43210" });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.value, { businessName: "Acme Ltd", email: "boss@acme.com", phone: "+919876543210" });
  }
});

test("each field is checked and the first problem is named", () => {
  assert.deepEqual(parseTrialRequest({ businessName: "A", email: "x@y.co", phone: "5551234567" }), {
    ok: false, field: "businessName", error: "Enter your business name.",
  });
  const badEmail = parseTrialRequest({ businessName: "Acme", email: "not-an-email", phone: "5551234567" });
  assert.equal(badEmail.ok === false && badEmail.field, "email");
  const injected = parseTrialRequest({ businessName: "Acme", email: "a@b.co, evil@x.co", phone: "5551234567" });
  assert.equal(injected.ok, false, "a list of addresses is not an address");
  const badPhone = parseTrialRequest({ businessName: "Acme", email: "a@b.co", phone: "12ab" });
  assert.equal(badPhone.ok === false && badPhone.field, "phone");
  assert.equal(parseTrialRequest(null).ok, false);
});

test("the email carries all three details and nothing is evaluated", () => {
  const mail = buildTrialEmail({ businessName: "Acme", email: "a@b.co", phone: "+15551234567" }, new Date("2026-10-16T10:00:00Z"));
  assert.match(mail.subject, /Acme/);
  assert.match(mail.text, /Business email: a@b\.co/);
  assert.match(mail.text, /Phone: \+15551234567/);
});

test("the form is limited per address", () => {
  const limiter = new TrialRateLimiter(2, 1000);
  assert.equal(limiter.allow("a", 0), true);
  assert.equal(limiter.allow("a", 1), true);
  assert.equal(limiter.allow("a", 2), false);
  assert.equal(limiter.allow("b", 2), true);
  assert.equal(limiter.allow("a", 1500), true, "the window slides");
});
