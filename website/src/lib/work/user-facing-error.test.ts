import assert from "node:assert/strict";
import test from "node:test";
import { toUserFacingError } from "./user-facing-error.ts";

const RAW =
  "I couldn't finish Get collections overview for the last month: 9 FAILED_PRECONDITION: The query requires an index. You can create it here: https://console.firebase.google.com/v1/r/project/demo-rearvy-dev/firestore/indexes?create_composite=ClZwcm9qZWN0cy9yZWFydnktNzRjNTAvZGF0YWJhc2VzLyhkZWZhdWx0KS9jb2xsZWN0aW9uR3JvdXBzL29yZGVycw.";

test("a missing-index error becomes a plain sentence with no console link", () => {
  const out = toUserFacingError(RAW);
  assert.ok(!/console\.firebase|FAILED_PRECONDITION|demo-rearvy-dev|create_composite/.test(out), out);
  assert.match(out, /^I couldn't finish Get collections overview for the last month: A database index this lookup needs is still being set up/);
  assert.match(out, /Try again in a few minutes\.$/);
});

test("any other cloud console link is removed", () => {
  assert.equal(toUserFacingError("Quota hit, see https://console.cloud.google.com/apis/dashboard?project=x for details"), "Quota hit, see for details");
});

test("ordinary errors and normal links are left alone", () => {
  assert.equal(toUserFacingError("The site returned 404 for https://example.com/missing."), "The site returned 404 for https://example.com/missing.");
  assert.equal(toUserFacingError(""), "");
});

test("tool input errors retain the task title but hide raw SDK validation details", () => {
  const raw = 'I couldn\'t finish Get collections overview (last 30 days): Tool input validation failed: Type validation failed: Value: {}. Error message: [{"expected":"string","code":"invalid_type","path":["periodStart"]}]';
  const summary = toUserFacingError(raw);
  assert.match(summary, /^I couldn't finish Get collections overview \(last 30 days\): Rearvy prepared this step/);
  assert.match(summary, /stopped before running/);
  assert.ok(!/Type validation|invalid_type|periodStart|Value:|\{\}/.test(summary));
});
