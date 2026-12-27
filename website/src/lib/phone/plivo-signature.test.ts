import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";

import { computePlivoSignature, plivoSignedString, verifyPlivoSignature } from "./plivo-signature";

// The worked example from Plivo's signature documentation.
const url = "https://example.com/abcd?foo=bar";
const nonce = "kjsdhfsd87sd7yisud2";
const params = { Digits: "1234", To: "+15555555555", From: "+15551111111", CallUUID: "4vbcpem8-0u46-x1ha-9af1-438vc92bf374" };
const token = "auth-token-123";

test("a POST is signed over the URL, the sorted name+value pairs, and the nonce", () => {
  assert.equal(
    plivoSignedString({ method: "POST", url, nonce, params }),
    "https://example.com/abcd?foo=bar.CallUUID4vbcpem8-0u46-x1ha-9af1-438vc92bf374Digits1234From+15551111111To+15555555555.kjsdhfsd87sd7yisud2"
  );
});

test("a GET is signed over the URL (parameters are already in its query) and the nonce", () => {
  assert.equal(plivoSignedString({ method: "GET", url: "https://example.com/a?x=1&y=2", nonce }), "https://example.com/a?x=1&y=2.kjsdhfsd87sd7yisud2");
});

test("parameter sorting is case-sensitive, so upper-case names sort before lower-case", () => {
  assert.equal(
    plivoSignedString({ method: "POST", url: "https://x.test/", nonce: "n", params: { b: "2", B: "1", a: "3" } }),
    "https://x.test/.B1a3b2.n"
  );
});

test("the signature is base64 HMAC-SHA256 under the auth token", () => {
  const signed = plivoSignedString({ method: "POST", url, nonce, params });
  assert.equal(computePlivoSignature(token, signed), createHmac("sha256", token).update(signed).digest("base64"));
});

test("a genuine signature verifies, including when several are listed", () => {
  const good = computePlivoSignature(token, plivoSignedString({ method: "POST", url, nonce, params }));
  assert.equal(verifyPlivoSignature({ authToken: token, method: "POST", url, nonce, signatureHeader: good, params }), true);
  assert.equal(
    verifyPlivoSignature({ authToken: token, method: "POST", url, nonce, signatureHeader: `AAAA, ${good}`, params }),
    true,
    "a comma-separated list passes if any entry matches"
  );
});

test("anything altered, missing or signed with another key is rejected", () => {
  const good = computePlivoSignature(token, plivoSignedString({ method: "POST", url, nonce, params }));
  const check = (overrides: Partial<Parameters<typeof verifyPlivoSignature>[0]>) =>
    verifyPlivoSignature({ authToken: token, method: "POST", url, nonce, signatureHeader: good, params, ...overrides });

  assert.equal(check({}), true);
  assert.equal(check({ params: { ...params, Text: "STOP" } }), false, "an added parameter");
  assert.equal(check({ params: { ...params, Digits: "9999" } }), false, "a changed value");
  assert.equal(check({ url: "https://evil.example/abcd?foo=bar" }), false, "a different URL");
  assert.equal(check({ nonce: "other" }), false, "a different nonce");
  assert.equal(check({ authToken: "another-token" }), false, "another key");
  assert.equal(check({ signatureHeader: null }), false);
  assert.equal(check({ signatureHeader: "" }), false);
  assert.equal(check({ nonce: null }), false);
  assert.equal(check({ authToken: "" }), false);
  assert.equal(check({ signatureHeader: good.slice(0, -2) }), false, "a truncated signature");
});
