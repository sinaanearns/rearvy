import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test, { after, before, beforeEach, describe } from "node:test";

import { connectorSignature, connectorSignatureMatches } from "../webhook-executor";
import {
  requestServiceHealth,
  requestServiceInvoke,
  requestServiceLinkStart,
  requestServicePreflight,
  requestServiceStatus,
  type ServiceTarget,
} from "./service-client";

/**
 * The service half of `rearvy.service/1`, implemented the way the setup prompt
 * tells a business to: verify the timestamp and HMAC over the raw body, check
 * the dedicated API key in the declared header, then answer per operation.
 */

const SIGNING_SECRET = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const API_KEY = "rk_live_4f9a2c7e1b8d3f6a0c5e9b2d7f1a4c8e";
const USER_REF = "a".repeat(64);

type Received = { headers: Record<string, string | string[] | undefined>; body: Record<string, unknown> };

let server: Server;
let baseUrl: string;
let received: Received[] = [];
let respond: (body: Record<string, unknown>) => {
  status: number;
  body: string;
  headers?: Record<string, string>;
  delayMs?: number;
} = () => ({ status: 200, body: "{}" });

before(async () => {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const timestamp = String(request.headers["x-rearvy-timestamp"] ?? "");
      const signature = String(request.headers["x-rearvy-signature"] ?? "");
      const fresh = Math.abs(Date.now() / 1_000 - Number(timestamp)) <= 300;
      const signed =
        fresh && connectorSignatureMatches(connectorSignature(SIGNING_SECRET, Number(timestamp), raw), signature);
      const keyed = request.headers["x-api-key"] === `Key ${API_KEY}`;

      if (!signed || !keyed) {
        response.writeHead(401, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ error: { code: "unauthorized" } }));
        return;
      }

      const body = JSON.parse(raw) as Record<string, unknown>;
      received.push({ headers: request.headers, body });
      const reply = respond(body);
      setTimeout(() => {
        response.writeHead(reply.status, { "Content-Type": "application/json", ...(reply.headers ?? {}) });
        response.end(reply.body);
      }, reply.delayMs ?? 0);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

beforeEach(() => {
  received = [];
});

function target(overrides: Partial<ServiceTarget> = {}): ServiceTarget {
  return {
    serviceId: "listing_123",
    serviceName: "Acme Docs",
    url: new URL(`${baseUrl}/rearvy`),
    authHeader: "X-Api-Key",
    authScheme: "Key",
    apiKey: API_KEY,
    signingSecret: SIGNING_SECRET,
    timeoutMs: 2_000,
    ...overrides,
  };
}

const RECEIPT = {
  invocation_id: "inv_1",
  access: "free",
  charged: null,
  balance_after: { allowance_remaining: 6 },
  charged_at: "2026-09-25T10:00:05Z",
};

describe("service wire contract", () => {
  test("health is signed, keyed, and carries the contract envelope", async () => {
    respond = () => ({
      status: 200,
      body: JSON.stringify({ ok: true, contract: "rearvy.service/1", tools: ["summarize"] }),
    });

    const outcome = await requestServiceHealth(target());
    assert.equal(outcome.ok, true, outcome.ok ? "" : JSON.stringify(outcome.failure));
    assert.deepEqual(outcome.ok && outcome.value.tools, ["summarize"]);

    const { headers, body } = received[0];
    assert.equal(headers["x-api-key"], `Key ${API_KEY}`);
    assert.equal(headers.authorization, undefined, "the key travels only in the declared header");
    assert.equal(body.contract, "rearvy.service/1");
    assert.equal(body.operation, "health");
    assert.equal(body.service_id, "listing_123");
    assert.equal(headers["idempotency-key"], body.request_id);
  });

  test("a wrong signing secret or API key is refused as an auth failure", async () => {
    const badSignature = await requestServiceHealth(target({ signingSecret: `${SIGNING_SECRET}x` }));
    assert.equal(!badSignature.ok && badSignature.failure.kind, "auth_failed");
    const badKey = await requestServiceHealth(target({ apiKey: "rk_live_revoked_000000000000000" }));
    assert.equal(!badKey.ok && badKey.failure.kind, "auth_failed");
    assert.equal(received.length, 0, "refused requests never reach the handler");
  });

  test("preflight sends the tool, arguments, and opaque user reference", async () => {
    respond = () => ({
      status: 200,
      body: JSON.stringify({
        available: true,
        plan: { id: "free", name: "Free" },
        access: "free",
        allowance: { remaining: 7, limit: 10, unit: "summaries", resets_at: "2026-09-26T00:00:00Z" },
      }),
    });

    const outcome = await requestServicePreflight(target(), {
      toolId: "summarize",
      arguments: { documentUrl: "https://files.example/a.pdf" },
      userRef: USER_REF,
    });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.ok && outcome.value.allowance?.remaining, 7);
    assert.deepEqual(received[0].body.arguments, { documentUrl: "https://files.example/a.pdf" });
    assert.equal(received[0].body.rearvy_user_ref, USER_REF);
  });

  test("invoke uses the invocation id as its idempotency key and forwards the quote", async () => {
    respond = () => ({
      status: 200,
      body: JSON.stringify({ status: "succeeded", output: { summary: "Three points." }, receipt: RECEIPT }),
    });

    const outcome = await requestServiceInvoke(target(), {
      toolId: "summarize",
      arguments: {},
      userRef: USER_REF,
      invocationId: "inv_1",
      quote: { id: "q_1", maxCost: { credits: 4 } },
    });
    assert.equal(outcome.ok, true);
    assert.equal(received[0].headers["idempotency-key"], "inv_1");
    assert.equal(received[0].body.invocation_id, "inv_1");
    assert.equal(received[0].body.quote_id, "q_1");
    assert.deepEqual(received[0].body.max_cost, { credits: 4 });
  });

  test("a free invoke carries no quote fields", async () => {
    respond = () => ({
      status: 200,
      body: JSON.stringify({ status: "succeeded", output: {}, receipt: RECEIPT }),
    });
    await requestServiceInvoke(target(), {
      toolId: "summarize",
      arguments: {},
      userRef: USER_REF,
      invocationId: "inv_1",
      quote: null,
    });
    assert.equal("quote_id" in received[0].body, false);
    assert.equal("max_cost" in received[0].body, false);
  });

  test("a long job answers 202 with a job to poll", async () => {
    respond = () => ({
      status: 202,
      body: JSON.stringify({ status: "pending", job: { id: "job_9", poll_after_seconds: 15 } }),
    });
    const outcome = await requestServiceInvoke(target(), {
      toolId: "clip",
      arguments: {},
      userRef: USER_REF,
      invocationId: "inv_2",
      quote: null,
    });
    assert.equal(outcome.ok && outcome.value.status, "pending");
    assert.equal(outcome.ok && outcome.value.status === "pending" && outcome.value.job.id, "job_9");
  });

  test("status asks about the original invocation", async () => {
    respond = () => ({ status: 200, body: JSON.stringify({ status: "not_found" }) });
    const outcome = await requestServiceStatus(target(), {
      userRef: USER_REF,
      targetInvocationId: "inv_1",
      jobId: null,
    });
    assert.equal(outcome.ok && outcome.value.status, "not_found");
    assert.equal(received[0].body.target_invocation_id, "inv_1");
    assert.notEqual(received[0].headers["idempotency-key"], "inv_1");
  });

  test("a 429 carries its reset so Rearvy can wait it out", async () => {
    respond = () => ({
      status: 429,
      headers: { "Retry-After": "45" },
      body: JSON.stringify({ error: { code: "rate_limited", scope: "service" } }),
    });
    const outcome = await requestServiceInvoke(target(), {
      toolId: "summarize",
      arguments: {},
      userRef: USER_REF,
      invocationId: "inv_3",
      quote: null,
    });
    assert.equal(outcome.ok, false);
    assert.equal(!outcome.ok && outcome.failure.kind, "rate_limited");
    assert.equal(!outcome.ok && outcome.failure.retryAfterSeconds, 45);
    assert.equal(!outcome.ok && outcome.failure.scope, "service");
    assert.equal(!outcome.ok && outcome.failure.executed, "no");
  });

  test("a 402 is a payment restriction, not an outage", async () => {
    respond = () => ({ status: 402, body: JSON.stringify({ error: { code: "credits_exhausted" } }) });
    const outcome = await requestServiceInvoke(target(), {
      toolId: "summarize",
      arguments: {},
      userRef: USER_REF,
      invocationId: "inv_4",
      quote: null,
    });
    assert.equal(!outcome.ok && outcome.failure.kind, "payment_required");
  });

  test("an unreadable 2xx on invoke is uncertain, on preflight a contract violation", async () => {
    respond = () => ({ status: 200, body: "<html>ok</html>" });
    const invoked = await requestServiceInvoke(target(), {
      toolId: "summarize",
      arguments: {},
      userRef: USER_REF,
      invocationId: "inv_5",
      quote: null,
    });
    assert.equal(!invoked.ok && invoked.failure.kind, "uncertain");

    const preflighted = await requestServicePreflight(target(), {
      toolId: "summarize",
      arguments: {},
      userRef: USER_REF,
    });
    assert.equal(!preflighted.ok && preflighted.failure.kind, "contract_violation");
  });

  test("an invoke that times out is uncertain", async () => {
    respond = () => ({ status: 200, body: JSON.stringify({ status: "succeeded", output: {}, receipt: RECEIPT }), delayMs: 1_500 });
    const outcome = await requestServiceInvoke(target({ timeoutMs: 200 }), {
      toolId: "summarize",
      arguments: {},
      userRef: USER_REF,
      invocationId: "inv_6",
      quote: null,
    });
    assert.equal(!outcome.ok && outcome.failure.kind, "uncertain");
    assert.equal(!outcome.ok && outcome.failure.executed, "unknown");
  });

  test("an endpoint that refuses connections is unavailable and provably did not run", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));

    const outcome = await requestServiceInvoke(target({ url: new URL(`http://127.0.0.1:${port}/rearvy`) }), {
      toolId: "summarize",
      arguments: {},
      userRef: USER_REF,
      invocationId: "inv_7",
      quote: null,
    });
    assert.equal(!outcome.ok && outcome.failure.kind, "unavailable");
    assert.equal(!outcome.ok && outcome.failure.executed, "no");
  });

  test("link_start must hand back an HTTPS link", async () => {
    respond = () => ({
      status: 200,
      body: JSON.stringify({ link_url: "http://acme.example/link", expires_at: "2026-09-25T10:10:00Z" }),
    });
    const insecure = await requestServiceLinkStart(target(), {
      userRef: USER_REF,
      returnUrl: "https://rearvy.com/apps",
    });
    assert.equal(!insecure.ok && insecure.failure.kind, "contract_violation");
  });
});
