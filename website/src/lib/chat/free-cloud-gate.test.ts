import assert from "node:assert/strict";
import test from "node:test";
import { FreeAllowanceExhaustedError, assertFreeCloudAllowance, recordFreeCloudUsage } from "./free-cloud-gate.ts";

test("the gate does nothing when free mode is off, without a user, or for metered API calls", async () => {
  const previous = process.env.FREE_CLOUD_AI_ENABLED;
  try {
    process.env.FREE_CLOUD_AI_ENABLED = "0";
    await assertFreeCloudAllowance("user-1");
    process.env.FREE_CLOUD_AI_ENABLED = "1";
    await assertFreeCloudAllowance(null);
    await assertFreeCloudAllowance("user-1", { source: "public_api" });
    recordFreeCloudUsage(null, { totalTokens: 10 });
    recordFreeCloudUsage("user-1", { totalTokens: 10 }, { source: "public_api" });
  } finally {
    if (previous === undefined) delete process.env.FREE_CLOUD_AI_ENABLED;
    else process.env.FREE_CLOUD_AI_ENABLED = previous;
  }
});

test("the exhausted error tells the user which allowance ran out", () => {
  const user = new FreeAllowanceExhaustedError("user", 1_000);
  assert.match(user.message, /reached today's free AI allowance/);
  assert.equal(user.code, "free_allowance_exhausted");
  assert.equal(user.resetAt, 1_000);
  assert.match(new FreeAllowanceExhaustedError("shared", 1).message, /shared free AI allowance/);
});
