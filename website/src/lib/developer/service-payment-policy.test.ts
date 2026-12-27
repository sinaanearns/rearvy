import assert from "node:assert/strict";
import test from "node:test";

import {
  SERVICE_EARNINGS_HOLD_DAYS,
  SERVICE_PLATFORM_FEE_BPS,
  canHoldServicePayment,
  earningPayableAt,
  purchasedBalanceOf,
  purchasedShareOfAiCharge,
  splitServicePayment,
  usdToMicrousd,
} from "./service-payment-policy.ts";

test("prices convert to whole micro-dollars, rounded up so a hold covers the quote", () => {
  assert.equal(usdToMicrousd(0.25), 250_000);
  assert.equal(usdToMicrousd(0.1 + 0.2), 300_000, "binary float noise does not add a micro-dollar");
  assert.equal(usdToMicrousd(0.0000001), 1);
  assert.throws(() => usdToMicrousd(-1));
  assert.throws(() => usdToMicrousd(Number.NaN));
});

test("the platform fee is 15%, rounded in Rearvy's favour, and fee plus earning is the whole payment", () => {
  assert.equal(SERVICE_PLATFORM_FEE_BPS, 1_500);
  assert.deepEqual(splitServicePayment(1_000_000, false), { feeMicrousd: 150_000, netMicrousd: 850_000 });
  assert.deepEqual(splitServicePayment(7, false), { feeMicrousd: 2, netMicrousd: 5 });
  for (const gross of [0, 1, 3, 999, 123_457]) {
    const split = splitServicePayment(gross, false);
    assert.equal(split.feeMicrousd + split.netMicrousd, gross);
  }
});

test("a business paying for its own tool earns nothing", () => {
  assert.deepEqual(splitServicePayment(1_000_000, true), { feeMicrousd: 1_000_000, netMicrousd: 0 });
});

test("earnings wait 30 days before they can be paid out", () => {
  assert.equal(SERVICE_EARNINGS_HOLD_DAYS, 30);
  assert.equal(earningPayableAt(0), 30 * 86_400_000);
});

test("AI use spends free credit first, so purchased credit is kept for tools", () => {
  // $3 free + $5 purchased; a $2 AI charge takes nothing purchased.
  assert.equal(purchasedShareOfAiCharge({ chargedMicrousd: 2_000_000, balanceMicrousd: 8_000_000, purchasedMicrousd: 5_000_000 }), 0);
  // A $4 charge takes the $3 free and $1 purchased.
  assert.equal(purchasedShareOfAiCharge({ chargedMicrousd: 4_000_000, balanceMicrousd: 8_000_000, purchasedMicrousd: 5_000_000 }), 1_000_000);
  // Never more than the purchased pool.
  assert.equal(purchasedShareOfAiCharge({ chargedMicrousd: 99_000_000, balanceMicrousd: 8_000_000, purchasedMicrousd: 5_000_000 }), 5_000_000);
});

test("an account from before the pool existed is given the smaller of its balance and its purchases", () => {
  assert.equal(purchasedBalanceOf({ storedPurchasedMicrousd: undefined, balanceMicrousd: 3_000_000, totalPurchasedMicrousd: 10_000_000 }), 3_000_000);
  assert.equal(purchasedBalanceOf({ storedPurchasedMicrousd: undefined, balanceMicrousd: 9_000_000, totalPurchasedMicrousd: 4_000_000 }), 4_000_000);
  assert.equal(purchasedBalanceOf({ storedPurchasedMicrousd: 7_000_000, balanceMicrousd: 5_000_000, totalPurchasedMicrousd: 7_000_000 }), 5_000_000, "never above the balance");
});

test("free credit can never pay a tool, and a hold cannot overdraw the account", () => {
  const base = { balanceMicrousd: 5_000_000, reservedMicrousd: 0, purchasedMicrousd: 0, reservedPurchasedMicrousd: 0 };
  assert.equal(canHoldServicePayment({ ...base, amountMicrousd: 1 }), false, "only free credit: refused");
  assert.equal(canHoldServicePayment({ ...base, purchasedMicrousd: 2_000_000, amountMicrousd: 2_000_000 }), true);
  assert.equal(canHoldServicePayment({ ...base, purchasedMicrousd: 2_000_000, amountMicrousd: 2_000_001 }), false);
  // Purchased credit already held by an AI request cannot be held twice.
  assert.equal(
    canHoldServicePayment({ balanceMicrousd: 2_000_000, reservedMicrousd: 2_000_000, purchasedMicrousd: 2_000_000, reservedPurchasedMicrousd: 0, amountMicrousd: 1 }),
    false
  );
  assert.equal(canHoldServicePayment({ ...base, purchasedMicrousd: 2_000_000, amountMicrousd: 0 }), false);
});
