import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import { createServer, type Server } from "node:http";
import { AddressInfo } from "node:net";
import {
  CONNECTOR_MAX_RESPONSE_BYTES,
  connectorSignature,
  connectorSignatureMatches,
  performConnectorCall,
  type ConnectorCallPayload,
} from "./webhook-executor";

/**
 * Exercises the publisher-facing wire contract against a real HTTP server.
 *
 * A publisher implements the other half of this: verify `X-Rearvy-Signature`,
 * read the capability and arguments, answer with JSON. The stub below is a
 * minimal reference implementation of that half, so these tests fail if Rearvy
 * ever changes the contract in a way that would break a live connector.
 *
 * The SSRF guard deliberately refuses loopback addresses; it runs in
 * `invokeConnectorCapability` before the URL reaches `performConnectorCall`, and
 * is covered separately in `webhook-executor.test.ts`.
 */

const SIGNING_SECRET = "stub-connector-signing-secret";
const ACCESS_TOKEN = "stub-user-access-token";

type ReceivedRequest = {
  headers: Record<string, string | string[] | undefined>;
  body: string;
  signatureValid: boolean;
};

let server: Server;
let baseUrl: string;
let received: ReceivedRequest[] = [];

/** What the next stub response should be, set per test. */
let respond: (path: string) => {
  status: number;
  body: string;
  headers?: Record<string, string>;
} = () => ({ status: 200, body: JSON.stringify({ ok: true }) });

before(async () => {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");

      // The publisher's half of the contract: recompute the HMAC over
      // "<timestamp>.<raw body>" and compare in constant time.
      const timestamp = String(request.headers["x-rearvy-timestamp"] ?? "");
      const presented = String(request.headers["x-rearvy-signature"] ?? "");
      const expected = connectorSignature(SIGNING_SECRET, Number(timestamp), body);
      const signatureValid =
        Boolean(timestamp) &&
        Boolean(presented) &&
        connectorSignatureMatches(expected, presented);

      received.push({ headers: request.headers, body, signatureValid });

      const reply = respond(request.url ?? "/");
      response.writeHead(reply.status, {
        "Content-Type": "application/json",
        ...(reply.headers ?? {}),
      });
      response.end(reply.body);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
});

function payloadFor(capabilityId: string, args: Record<string, unknown> = {}): ConnectorCallPayload {
  return {
    connector_id: "xyz",
    connector_version: "1.2.0",
    capability_id: capabilityId,
    arguments: args,
    rearvy_user_ref: "a".repeat(64),
    invocation_id: "11111111-2222-3333-4444-555555555555",
  };
}

function callStub(
  payload: ConnectorCallPayload,
  overrides: Partial<Parameters<typeof performConnectorCall>[0]> = {}
) {
  return performConnectorCall({
    url: new URL(`${baseUrl}/rearvy/tools`),
    signingSecret: SIGNING_SECRET,
    accessToken: ACCESS_TOKEN,
    payload,
    platformName: "XYZ Platform",
    timeoutMs: 5_000,
    ...overrides,
  });
}

describe("Connector wire contract", () => {
  test("a publisher can verify the signature Rearvy sends", async () => {
    received = [];
    respond = () => ({ status: 200, body: JSON.stringify({ invoices: [], total: 0 }) });

    const output = await callStub(payloadFor("xyz.list-invoices", { limit: 10 }));

    assert.equal(received.length, 1);
    assert.equal(received[0].signatureValid, true, "stub must accept Rearvy's signature");
    assert.deepEqual(output, { invoices: [], total: 0 });
  });

  test("sends the bearer token, idempotency key, and timestamp", async () => {
    received = [];
    respond = () => ({ status: 200, body: "{}" });

    await callStub(payloadFor("xyz.list-invoices"));

    const headers = received[0].headers;
    assert.equal(headers.authorization, `Bearer ${ACCESS_TOKEN}`);
    assert.equal(headers["idempotency-key"], "11111111-2222-3333-4444-555555555555");
    assert.match(String(headers["x-rearvy-signature"]), /^sha256=[0-9a-f]{64}$/);
    assert.ok(Number(headers["x-rearvy-timestamp"]) > 0);
    assert.equal(headers["content-type"], "application/json");
  });

  test("sends the documented body shape and never the raw Rearvy user id", async () => {
    received = [];
    respond = () => ({ status: 200, body: "{}" });

    await callStub(payloadFor("xyz.create-invoice", { amount: 50, currency: "USD" }));

    const body = JSON.parse(received[0].body) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), [
      "arguments",
      "capability_id",
      "connector_id",
      "connector_version",
      "invocation_id",
      "rearvy_user_ref",
    ]);
    assert.deepEqual(body.arguments, { amount: 50, currency: "USD" });
    assert.equal(body.capability_id, "xyz.create-invoice");
    assert.match(String(body.rearvy_user_ref), /^[0-9a-f]{64}$/);
  });

  test("a signature computed with the wrong secret is rejected by the publisher", async () => {
    received = [];
    respond = () => ({ status: 200, body: "{}" });

    await callStub(payloadFor("xyz.list-invoices"), { signingSecret: "wrong-secret" });

    assert.equal(received[0].signatureValid, false);
  });

  test("surfaces an auth failure with reconnect guidance", async () => {
    received = [];
    respond = () => ({ status: 401, body: JSON.stringify({ error: "expired" }) });

    await assert.rejects(
      () => callStub(payloadFor("xyz.list-invoices")),
      /HTTP 401[\s\S]*[Rr]econnect/
    );
  });

  test("surfaces a server failure naming the platform", async () => {
    received = [];
    respond = () => ({ status: 500, body: "boom" });

    await assert.rejects(() => callStub(payloadFor("xyz.list-invoices")), /XYZ Platform.*HTTP 500/);
  });

  test("rejects a non-JSON success response", async () => {
    received = [];
    respond = () => ({ status: 200, body: "<html>not json</html>" });

    await assert.rejects(() => callStub(payloadFor("xyz.list-invoices")), /malformed JSON/i);
  });

  test("wraps a non-object JSON body rather than losing it", async () => {
    received = [];
    respond = () => ({ status: 200, body: JSON.stringify([1, 2, 3]) });

    const output = await callStub(payloadFor("xyz.list-invoices"));
    assert.deepEqual(output, { result: [1, 2, 3] });
  });

  test("refuses an oversized response instead of buffering it", async () => {
    received = [];
    respond = () => ({
      status: 200,
      body: JSON.stringify({ blob: "x".repeat(CONNECTOR_MAX_RESPONSE_BYTES + 4_096) }),
    });

    await assert.rejects(() => callStub(payloadFor("xyz.list-invoices")), /too large/i);
  });

  test("treats an empty 200 as an empty result", async () => {
    received = [];
    respond = () => ({ status: 200, body: "" });

    const output = await callStub(payloadFor("xyz.list-invoices"));
    assert.deepEqual(output, {});
  });
});
