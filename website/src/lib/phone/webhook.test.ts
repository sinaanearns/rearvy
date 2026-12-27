import assert from "node:assert/strict";
import test from "node:test";

import { computePlivoSignature, plivoSignedString } from "./plivo-signature";
import { isGenuinePlivoRequest, parseWebhookBody, publicWebhookUrl, webhookUrlFor } from "./webhook";

const env = { NEXT_PUBLIC_APP_URL: "https://app.rearvy.test/", PLIVO_AUTH_TOKEN: "token-abc" };

function request(headers: Record<string, string>, pathname = "/api/phone/plivo/voice/turn", search = "?cid=c1") {
  return {
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    nextUrl: { origin: "http://internal-proxy:3000", pathname, search },
  };
}

test("the signed URL uses the configured public origin, not the proxy's internal one", () => {
  assert.equal(publicWebhookUrl(request({}), env), "https://app.rearvy.test/api/phone/plivo/voice/turn?cid=c1");
  assert.equal(publicWebhookUrl(request({}), {}), "http://internal-proxy:3000/api/phone/plivo/voice/turn?cid=c1");
  assert.equal(webhookUrlFor(request({}), "/api/phone/plivo/voice/answer", "?cid=x y", env), "https://app.rearvy.test/api/phone/plivo/voice/answer?cid=x y");
});

test("form-encoded webhook bodies are parsed into parameters", () => {
  assert.deepEqual(parseWebhookBody("From=%2B919876543210&Speech=hello+there&InputType=speech"), {
    From: "+919876543210",
    Speech: "hello there",
    InputType: "speech",
  });
  assert.deepEqual(parseWebhookBody(""), {});
});

test("only a request signed by Plivo with our token is accepted", () => {
  const params = { CallUUID: "u1", Speech: "stop calling me", InputType: "speech" };
  const nonce = "n-123";
  const url = "https://app.rearvy.test/api/phone/plivo/voice/turn?cid=c1";
  const signature = computePlivoSignature("token-abc", plivoSignedString({ method: "POST", url, nonce, params }));
  const headers = { "x-plivo-signature-v3": signature, "x-plivo-signature-v3-nonce": nonce };

  assert.equal(isGenuinePlivoRequest(request(headers), params, env), true);
  assert.equal(isGenuinePlivoRequest(request({ "x-plivo-signature-ma-v3": signature, "x-plivo-signature-v3-nonce": nonce }), params, env), true, "the main-account header is accepted too");

  assert.equal(isGenuinePlivoRequest(request({}), params, env), false, "unsigned");
  assert.equal(isGenuinePlivoRequest(request(headers), { ...params, Speech: "please do not stop" }, env), false, "altered body");
  assert.equal(isGenuinePlivoRequest(request(headers, "/api/phone/plivo/voice/turn", "?cid=other"), params, env), false, "a different call ID");
  assert.equal(isGenuinePlivoRequest(request(headers), params, { ...env, PLIVO_AUTH_TOKEN: "other" }), false, "another token");
  assert.equal(isGenuinePlivoRequest(request(headers), params, { NEXT_PUBLIC_APP_URL: env.NEXT_PUBLIC_APP_URL }), false, "no token configured");
});
