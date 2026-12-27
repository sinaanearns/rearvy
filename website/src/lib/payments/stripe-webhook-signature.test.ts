import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import {
  parseStripeSignatureHeader,
  verifyStripeWebhookSignature,
} from "./stripe-webhook-signature";

const SECRET = "whsec_test_secret";
const BODY = JSON.stringify({ id: "evt_1", type: "invoice.paid" });
const NOW = 1_719_000_000;

function sign(body: string, timestamp: number, secret = SECRET): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`, "utf8").digest("hex");
}

test("a genuine Stripe signature verifies", () => {
  const header = `t=${NOW},v1=${sign(BODY, NOW)}`;
  assert.deepEqual(
    verifyStripeWebhookSignature({ rawBody: BODY, header, secret: SECRET, nowSeconds: NOW }),
    { verified: true }
  );
});

test("a forged or wrong-secret signature is rejected", () => {
  const forged = `t=${NOW},v1=${"a".repeat(64)}`;
  assert.deepEqual(
    verifyStripeWebhookSignature({ rawBody: BODY, header: forged, secret: SECRET, nowSeconds: NOW }),
    { verified: false, reason: "signature_mismatch" }
  );

  const wrongSecret = `t=${NOW},v1=${sign(BODY, NOW, "whsec_other")}`;
  assert.equal(
    verifyStripeWebhookSignature({
      rawBody: BODY,
      header: wrongSecret,
      secret: SECRET,
      nowSeconds: NOW,
    }).verified,
    false
  );
});

test("a tampered body no longer matches its signature", () => {
  const header = `t=${NOW},v1=${sign(BODY, NOW)}`;
  const tampered = JSON.stringify({ id: "evt_1", type: "invoice.paid", amount_due: 999999 });
  assert.equal(
    verifyStripeWebhookSignature({
      rawBody: tampered,
      header,
      secret: SECRET,
      nowSeconds: NOW,
    }).verified,
    false
  );
});

test("a captured request cannot be replayed outside the tolerance window", () => {
  const header = `t=${NOW},v1=${sign(BODY, NOW)}`;
  assert.deepEqual(
    verifyStripeWebhookSignature({
      rawBody: BODY,
      header,
      secret: SECRET,
      nowSeconds: NOW + 301,
    }),
    { verified: false, reason: "timestamp_outside_tolerance" }
  );
  // Inside the window it still verifies.
  assert.equal(
    verifyStripeWebhookSignature({
      rawBody: BODY,
      header,
      secret: SECRET,
      nowSeconds: NOW + 299,
    }).verified,
    true
  );
  // A future-dated timestamp is equally rejected.
  assert.equal(
    verifyStripeWebhookSignature({
      rawBody: BODY,
      header,
      secret: SECRET,
      nowSeconds: NOW - 600,
    }).verified,
    false
  );
});

test("malformed headers and a missing secret fail closed", () => {
  for (const header of [undefined, null, "", "garbage", `t=${NOW}`, `v1=${sign(BODY, NOW)}`, "t=abc,v1=x"]) {
    assert.equal(
      verifyStripeWebhookSignature({ rawBody: BODY, header, secret: SECRET, nowSeconds: NOW })
        .verified,
      false,
      `header ${String(header)} must not verify`
    );
  }

  assert.deepEqual(
    verifyStripeWebhookSignature({
      rawBody: BODY,
      header: `t=${NOW},v1=${sign(BODY, NOW)}`,
      secret: "",
      nowSeconds: NOW,
    }),
    { verified: false, reason: "missing_secret" }
  );
});

test("a rotated secret is accepted while both signatures are sent", () => {
  const header = `t=${NOW},v1=${sign(BODY, NOW, "whsec_old")},v1=${sign(BODY, NOW)}`;
  assert.equal(
    verifyStripeWebhookSignature({ rawBody: BODY, header, secret: SECRET, nowSeconds: NOW })
      .verified,
    true
  );
});

test("the signature header parses timestamps and every v1 value", () => {
  assert.deepEqual(parseStripeSignatureHeader("t=123,v1=aa,v1=bb"), {
    timestamp: 123,
    signatures: ["aa", "bb"],
  });
  assert.deepEqual(parseStripeSignatureHeader("t=0,v1=aa"), {
    timestamp: null,
    signatures: ["aa"],
  });
  assert.deepEqual(parseStripeSignatureHeader(42), { timestamp: null, signatures: [] });
});
