import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_PLAN,
  ENTERPRISE_PLAN,
  getPlanDefinition,
  hasProAccess,
  normalizeSubscriptionPlan,
} from "./plans";

test("Rearvy is enterprise only: every account has full access", () => {
  assert.equal(DEFAULT_PLAN, "pro");
  assert.equal(ENTERPRISE_PLAN.name, "Rearvy Enterprise");
  for (const stored of [DEFAULT_PLAN, "free", "pro", "business", "enterprise", null, undefined]) {
    assert.equal(normalizeSubscriptionPlan(stored), "pro", String(stored));
    assert.equal(hasProAccess(stored), true, String(stored));
    assert.equal(getPlanDefinition(stored), ENTERPRISE_PLAN, String(stored));
  }
});

test("the enterprise plan advertises no price and no ads", () => {
  assert.equal("price" in ENTERPRISE_PLAN, false);
  assert.ok(ENTERPRISE_PLAN.features.includes("No ads"));
});
