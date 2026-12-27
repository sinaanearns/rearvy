import assert from "node:assert/strict";
import test, { describe } from "node:test";
import {
  CONNECTOR_MAX_RESPONSE_BYTES,
  assertPublicHttpsEndpoint,
  attemptsForRisk,
  connectorFailure,
  connectorSignature,
  connectorSignatureMatches,
  readCappedBody,
} from "./webhook-executor";
import { connectorUserRef } from "./installation-store";

describe("Connector endpoint SSRF guard", () => {
  test("rejects plaintext HTTP", async () => {
    const verdict = await assertPublicHttpsEndpoint("http://api.example.com/tools");
    assert.equal(verdict.ok, false);
    if (!verdict.ok) assert.match(verdict.reason, /HTTPS/i);
  });

  test("rejects embedded credentials", async () => {
    const verdict = await assertPublicHttpsEndpoint("https://user:pw@api.example.com/tools");
    assert.equal(verdict.ok, false);
    if (!verdict.ok) assert.match(verdict.reason, /credentials/i);
  });

  test("rejects a malformed URL", async () => {
    const verdict = await assertPublicHttpsEndpoint("not-a-url");
    assert.equal(verdict.ok, false);
    if (!verdict.ok) assert.match(verdict.reason, /valid URL/i);
  });

  test("rejects loopback, private, and link-local literals before any DNS lookup", async () => {
    const targets = [
      "https://127.0.0.1/tools",
      "https://localhost/tools",
      "https://10.1.2.3/tools",
      "https://192.168.0.5/tools",
      "https://172.16.4.4/tools",
      // The cloud metadata endpoint is the payoff for most SSRF attempts.
      "https://169.254.169.254/latest/meta-data",
    ];

    for (const target of targets) {
      const verdict = await assertPublicHttpsEndpoint(target);
      assert.equal(verdict.ok, false, `${target} should be refused`);
      if (!verdict.ok) assert.match(verdict.reason, /local or private/i);
    }
  });

  test("rejects a hostname that cannot be resolved", async () => {
    const verdict = await assertPublicHttpsEndpoint(
      "https://connector-host-that-does-not-exist.invalid/tools"
    );
    assert.equal(verdict.ok, false);
    if (!verdict.ok) assert.match(verdict.reason, /resolved/i);
  });
});

describe("Connector request signing", () => {
  const secret = "signing-secret-value";
  const body = JSON.stringify({ capability_id: "xyz.create-invoice", arguments: { amount: 50 } });

  test("produces a stable sha256-prefixed digest", () => {
    const signature = connectorSignature(secret, 1_700_000_000, body);
    assert.match(signature, /^sha256=[0-9a-f]{64}$/);
    assert.equal(signature, connectorSignature(secret, 1_700_000_000, body));
  });

  test("binds the timestamp, so a captured request cannot be replayed later", () => {
    assert.notEqual(
      connectorSignature(secret, 1_700_000_000, body),
      connectorSignature(secret, 1_700_000_060, body)
    );
  });

  test("changes when the body changes", () => {
    assert.notEqual(
      connectorSignature(secret, 1_700_000_000, body),
      connectorSignature(secret, 1_700_000_000, `${body} `)
    );
  });

  test("changes when the signing secret changes", () => {
    assert.notEqual(
      connectorSignature(secret, 1_700_000_000, body),
      connectorSignature("other-secret", 1_700_000_000, body)
    );
  });

  test("matches only an identical signature", () => {
    const signature = connectorSignature(secret, 1_700_000_000, body);
    assert.equal(connectorSignatureMatches(signature, signature), true);
    assert.equal(connectorSignatureMatches(signature, `${signature}x`), false);
    assert.equal(connectorSignatureMatches(signature, "sha256=" + "0".repeat(64)), false);
  });
});

describe("Connector user reference", () => {
  test("is stable for one connector but uncorrelatable across connectors", () => {
    const first = connectorUserRef("secret-a", "user-123");
    const second = connectorUserRef("secret-a", "user-123");
    const otherConnector = connectorUserRef("secret-b", "user-123");

    assert.equal(first, second);
    assert.notEqual(first, otherConnector);
  });

  test("never contains the raw Rearvy user id", () => {
    const ref = connectorUserRef("secret-a", "user-123");
    assert.doesNotMatch(ref, /user-123/);
    assert.match(ref, /^[0-9a-f]{64}$/);
  });
});

describe("Retry policy", () => {
  test("retries reads once but never repeats a state-changing call", () => {
    assert.equal(attemptsForRisk("read"), 2);
    assert.equal(attemptsForRisk("write"), 1);
    assert.equal(attemptsForRisk("publish"), 1);
    assert.equal(attemptsForRisk("destructive"), 1);
  });
});

describe("Response cap", () => {
  function responseOf(body: string, headers: Record<string, string> = {}) {
    return new Response(body, { headers });
  }

  test("reads a normal body through", async () => {
    const result = await readCappedBody(responseOf('{"ok":true}'));
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.text, '{"ok":true}');
  });

  test("refuses a body larger than the cap", async () => {
    const oversized = "x".repeat(CONNECTOR_MAX_RESPONSE_BYTES + 1_024);
    const result = await readCappedBody(responseOf(oversized));
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.reason, /too large/i);
  });

  test("refuses on an oversized declared content-length without reading the body", async () => {
    const result = await readCappedBody(
      responseOf("small", { "content-length": String(CONNECTOR_MAX_RESPONSE_BYTES * 4) })
    );
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.reason, /too large/i);
  });

  test("handles an empty body", async () => {
    const result = await readCappedBody(new Response(null, { status: 204 }));
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.text, "");
  });
});

describe("Failure shape", () => {
  test("matches the MCP hub's error payload so the model reacts identically", () => {
    const failure = connectorFailure("XYZ Platform returned HTTP 500.");
    assert.equal(failure.isError, true);
    assert.equal(failure.content[0]?.type, "text");
    assert.match(failure.content[0]?.text ?? "", /HTTP 500/);
  });
});
