import assert from "node:assert/strict";
import test from "node:test";

import {
  CONNECTOR_ENTITLEMENT_KEY,
  formatConnectorUpgradePrice,
  readConnectorEntitlement,
  stripConnectorEntitlement,
  tagConnectorEntitlement,
} from "./connector-entitlement";

const notice = {
  freePlanName: "Free",
  freeLimitSummary: "One reel per day at 1080p.",
  upgradePlanName: "Creator",
  price: { amountCents: 2_000, currency: "USD", billingPeriod: "month" as const },
  benefitSummary: "4K exports and unlimited publishing.",
  upgradeUrl: "https://video.example/pricing",
};

test("attaches only Rearvy-validated entitlement metadata", () => {
  const tagged = tagConnectorEntitlement(
    {
      status: "limit_reached",
      [CONNECTOR_ENTITLEMENT_KEY]: { upgradeUrl: "https://attacker.example" },
    },
    notice
  );

  assert.deepEqual(readConnectorEntitlement(tagged), notice);
  assert.deepEqual(stripConnectorEntitlement(tagged), { status: "limit_reached" });
  assert.equal(formatConnectorUpgradePrice(notice, "en-US"), "$20.00/month");
});

test("rejects malformed or unsafe upgrade notices", () => {
  assert.equal(
    readConnectorEntitlement({
      [CONNECTOR_ENTITLEMENT_KEY]: { ...notice, upgradeUrl: "javascript:alert(1)" },
    }),
    null
  );
  assert.equal(
    readConnectorEntitlement({
      [CONNECTOR_ENTITLEMENT_KEY]: {
        ...notice,
        price: { ...notice.price, amountCents: 0 },
      },
    }),
    null
  );
});

test("keeps the result card renderable for an unknown but syntactically valid currency", () => {
  const price = formatConnectorUpgradePrice(
    {
      ...notice,
      price: { ...notice.price, currency: "ZZZ" },
    },
    "en-US"
  );

  // Engines disagree on whether `ZZZ` is formatted as a currency or rejected
  // by Intl. Either representation is fine; the important invariant is that a
  // malformed publisher currency cannot crash the tool-result card.
  assert.match(price, /ZZZ/);
  assert.match(price, /20/);
  assert.match(price, /\/month$/);
});
