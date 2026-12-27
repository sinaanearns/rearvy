import assert from "node:assert/strict";
import test from "node:test";
import { summarizeEarnings } from "./service-earnings.ts";

test("earnings inside the hold period are not payable, and payouts come off what is", () => {
  assert.deepEqual(
    summarizeEarnings({ gross_microusd: 1_000, fee_microusd: 150, net_microusd: 850, paid_out_microusd: 100 }, 300),
    {
      gross_microusd: 1_000,
      fee_microusd: 150,
      net_microusd: 850,
      held_microusd: 300,
      payable_microusd: 450,
      paid_out_microusd: 100,
    }
  );
});

test("a business with no earnings has nothing to pay, and broken totals never go negative", () => {
  assert.equal(summarizeEarnings(undefined, 0).payable_microusd, 0);
  assert.equal(summarizeEarnings({ net_microusd: 100, paid_out_microusd: 500 }, 0).payable_microusd, 0);
  assert.equal(summarizeEarnings({ net_microusd: 100 }, 9_999).held_microusd, 100);
});
