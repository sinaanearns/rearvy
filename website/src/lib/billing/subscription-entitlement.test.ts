import assert from "node:assert/strict";
import test from "node:test";

import {
  createSubscriptionEntitlement,
  parseSubscriptionEntitlement,
} from "@/lib/billing/subscription-entitlement";

test("creates a canonical Pro entitlement from current and legacy paid plans", () => {
  assert.deepEqual(createSubscriptionEntitlement("pro"), {
    plan: "pro",
    hasProAccess: true,
  });
  assert.deepEqual(createSubscriptionEntitlement("business"), {
    plan: "pro",
    hasProAccess: true,
  });
});

test("Rearvy is enterprise only: missing, free, or unknown stored plans still get full access", () => {
  for (const stored of [undefined, "free", "enterprise"]) {
    assert.deepEqual(createSubscriptionEntitlement(stored), {
      plan: "pro",
      hasProAccess: true,
    });
  }
});

test("rejects malformed or internally inconsistent entitlement responses", () => {
  assert.equal(parseSubscriptionEntitlement(null), null);
  assert.equal(parseSubscriptionEntitlement({ plan: "pro" }), null);
  assert.equal(
    parseSubscriptionEntitlement({ plan: "pro", hasProAccess: false }),
    null
  );
  assert.deepEqual(
    parseSubscriptionEntitlement({ plan: "pro", hasProAccess: true }),
    { plan: "pro", hasProAccess: true }
  );
});
