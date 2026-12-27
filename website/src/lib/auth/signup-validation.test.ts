import assert from "node:assert/strict";
import test from "node:test";

import { getSignupErrorMessage, validateSignupInput } from "./signup-validation";

test("normalizes valid sign-up input", () => {
  const result = validateSignupInput({ fullName: "  Jane   Smith ", email: " Jane@Example.COM ", password: "longenough" });
  assert.deepEqual(result, {
    ok: true,
    value: { fullName: "Jane Smith", email: "jane@example.com", password: "longenough" },
  });
});

test("rejects missing name, bad email, and short password", () => {
  assert.equal(validateSignupInput({ fullName: " ", email: "a@b.co", password: "longenough" }).ok, false);
  assert.equal(validateSignupInput({ fullName: "Jane", email: "not-an-email", password: "longenough" }).ok, false);
  assert.equal(validateSignupInput({ fullName: "Jane", email: "a@b.co", password: "short" }).ok, false);
  assert.equal(validateSignupInput({ fullName: 1, email: null, password: undefined }).ok, false);
});

test("blocks the reserved business member email domain", () => {
  const result = validateSignupInput({ fullName: "Sara", email: "acme-sara@members.rearvy.com", password: "longenough" });
  assert.equal(result.ok, false);
});

test("maps Firebase sign-up errors to friendly messages", () => {
  assert.match(getSignupErrorMessage({ code: "auth/email-already-in-use" }), /already exists/);
  assert.match(getSignupErrorMessage(new Error("boom")), /Unable to create/);
});
