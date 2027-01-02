import assert from "node:assert/strict";
import test from "node:test";
import { startTestCheckout } from "./test-checkout";

const env = {
  REARVY_BILLING_TEST_UID: "tester",
  REARVY_STRIPE_TEST_PRICE: "price_example",
  REARVY_STRIPE_TEST_KEY: "sk_test_example",
};
const attempt = crypto.randomUUID();
const checkout = {
  id: "cs_test_example", livemode: false, mode: "subscription",
  url: "https://checkout.stripe.com/c/pay/cs_test_example#fragment",
};

test("sandbox rejects unconfigured, unauthorized, live and non-idempotent requests locally", async () => {
  let sent = 0;
  const send = async () => { sent++; return Response.json(checkout); };
  for (const config of [{}, { ...env, REARVY_STRIPE_TEST_KEY: "sk_live_example" },
    { ...env, REARVY_STRIPE_TEST_PRICE: "invalid" }]) {
    assert.equal((await startTestCheckout("tester", attempt, config, send)).status, 404);
  }
  assert.equal((await startTestCheckout("another", attempt, env, send)).status, 404);
  assert.equal((await startTestCheckout("tester", "", env, send)).status, 400);
  assert.equal(sent, 0);
});

test("sandbox pins price, tester and Stripe host across retries", async () => {
  const keys = new Set<string>();
  const send: typeof fetch = async (url, options) => {
    assert.equal(url, "https://api.stripe.com/v1/checkout/sessions");
    assert.equal(options?.redirect, "error");
    const body = options?.body as URLSearchParams;
    assert.equal(body.get("line_items[0][price]"), env.REARVY_STRIPE_TEST_PRICE);
    assert.equal(body.get("mode"), "subscription");
    keys.add(new Headers(options?.headers).get("Idempotency-Key")!);
    return Response.json(checkout);
  };
  for (let i = 0; i < 2; i++) {
    const result = await startTestCheckout("tester", attempt, env, send);
    assert.deepEqual(await result.json(), { url: checkout.url });
    assert.match(result.headers.get("Cache-Control")!, /no-store/);
  }
  assert.equal(keys.size, 1);
});

test("sandbox refuses live sessions, foreign URLs and provider errors", async () => {
  for (const response of [
    Response.json({ ...checkout, livemode: true }),
    Response.json({ ...checkout, id: "cs_live_example" }),
    Response.json({ ...checkout, url: "https://example.org/c/pay/cs_test_example" }),
    new Response("private", { status: 400 }),
  ]) {
    const result = await startTestCheckout("tester", attempt, env, async () => response);
    assert.equal(result.status, 502);
    assert.doesNotMatch(await result.text(), /private/);
  }
});
