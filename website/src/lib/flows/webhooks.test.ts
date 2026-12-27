import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test, { beforeEach } from "node:test";

import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { createAutomationContext, saveAutomation, setActive, type AutomationContext } from "./api";
import { classifyNativeTool } from "./policy";
import { FlowRunner } from "./runner";
import { createSecretStore } from "./secrets";
import { createFakeServices } from "./test-support";
import { cleanWebhookHeaders, handleWebhook, localRateLimit, parseWebhookBody, resetWebhookRateLimits, type WebhookRequest } from "./webhooks";
import { getRunDoc, listRuns } from "./store";

beforeEach(() => {
  resetWebhookRateLimits();
  process.env.INTEGRATION_ENCRYPTION_KEY = "b".repeat(64);
});

async function setup(webhookParams: Record<string, unknown> = {}) {
  const mem = new InMemoryFirestore();
  const db = mem.asFirestore();
  const fake = createFakeServices();
  const runner = new FlowRunner({
    db,
    isPro: async () => true,
    createServices: ({ subFlows }) => ({ ...fake.services, flows: subFlows }),
    notify: () => ({ send: async () => ({ delivered: true, chatId: "c", messageId: "m" }) }),
  });
  const ctx: AutomationContext = createAutomationContext(db, "owner", null, { runner, classify: async () => (n) => classifyNativeTool(n), isPro: async () => true, baseUrl: "https://app.test" });
  const saved = await saveAutomation(ctx, {
    name: "Hook flow",
    nodes: [
      { name: "Hook", type: "trigger.webhook", parameters: { method: "POST", ...webhookParams } },
      { name: "Shape", type: "data.set", parameters: { keepOnlySet: true, fields: [{ name: "email", value: "{{ $json.body.email }}" }, { name: "ct", value: "{{ $json.headers['content-type'] }}" }] } },
    ],
    connections: [{ from: "Hook", to: "Shape" }],
  });
  assert.ok(saved.saved, saved.saved ? "" : saved.errors.join("|"));
  if (!saved.saved) throw new Error("unreachable");
  const active = await setActive(ctx, saved.id, true);
  const token = active.webhookUrls[0].url.split("/").pop() as string;
  return { mem, db, fake, runner, ctx, flowId: saved.id, token };
}

const request = (token: string, overrides: Partial<WebhookRequest> = {}): WebhookRequest => ({
  token,
  method: "POST",
  query: {},
  headers: { "content-type": "application/json" },
  rawBody: JSON.stringify({ email: "a@b.com" }),
  ip: "203.0.113.9",
  ...overrides,
});

test("unknown, malformed and inactive tokens look the same and reveal nothing", async () => {
  const { db, runner, ctx, flowId, token } = await setup();
  assert.deepEqual((await handleWebhook(db, runner, request("x".repeat(32)))).body, { error: "Not found" });
  assert.equal((await handleWebhook(db, runner, request("short"))).status, 404);
  await setActive(ctx, flowId, false);
  const paused = await handleWebhook(db, runner, request(token));
  assert.equal(paused.status, 409);
});

test("an accepted call queues a run immediately and finishes it after the response", async () => {
  const { db, runner, flowId, token } = await setup();
  const result = await handleWebhook(db, runner, request(token));
  assert.equal(result.status, 202);
  const runId = result.body.runId as string;
  assert.equal((await getRunDoc(db, runId))?.run.status, "queued");
  assert.ok(result.afterResponse);
  await result.afterResponse?.();
  const done = await getRunDoc(db, runId);
  assert.equal(done?.run.status, "success");
  assert.deepEqual(done?.run.result_preview, [{ email: "a@b.com", ct: "application/json" }]);
  assert.equal((await listRuns(db, "owner", { flowId })).length, 1);
});

test("the wrong method is refused and the body is parsed by content type", async () => {
  const { db, runner, token } = await setup();
  assert.equal((await handleWebhook(db, runner, request(token, { method: "GET" }))).status, 405);
  assert.deepEqual(parseWebhookBody('{"a":1}', "application/json"), { a: 1 });
  assert.deepEqual(parseWebhookBody("a=1&b=two", "application/x-www-form-urlencoded"), { a: "1", b: "two" });
  assert.equal(parseWebhookBody("{broken", "application/json"), "{broken");
  assert.equal(parseWebhookBody("", "text/plain"), null);
});

test("secret-header auth requires the stored secret and compares it safely", async () => {
  const { db, runner, ctx, token } = await setup({ auth: "secret_header", secretName: "HOOK_SECRET" });
  await createSecretStore(ctx.db, "owner").set("HOOK_SECRET", "s3cret-value");
  assert.equal((await handleWebhook(db, runner, request(token))).status, 401);
  assert.equal((await handleWebhook(db, runner, request(token, { headers: { "x-rearvy-secret": "wrong" } }))).status, 401);
  assert.equal((await handleWebhook(db, runner, request(token, { headers: { "x-rearvy-secret": "s3cret-value" } }))).status, 202);
});

test("HMAC auth verifies the signature over the exact body", async () => {
  const { db, runner, ctx, token } = await setup({ auth: "hmac_sha256", secretName: "SIGN" });
  await createSecretStore(ctx.db, "owner").set("SIGN", "shared-key");
  const body = JSON.stringify({ email: "a@b.com" });
  const sig = createHmac("sha256", "shared-key").update(body).digest("hex");
  assert.equal((await handleWebhook(db, runner, request(token, { rawBody: body, headers: { "x-signature": `sha256=${sig}` } }))).status, 202);
  assert.equal((await handleWebhook(db, runner, request(token, { rawBody: body + " ", headers: { "x-signature": sig } }))).status, 401, "a changed body fails");
  assert.equal((await handleWebhook(db, runner, request(token, { rawBody: body }))).status, 401, "a missing signature fails");
});

test("auth that cannot be checked fails closed", async () => {
  const { db, runner, token } = await setup({ auth: "secret_header", secretName: "NOT_STORED" });
  assert.equal((await handleWebhook(db, runner, request(token, { headers: { "x-rearvy-secret": "anything" } }))).status, 401);
});

test("an Idempotency-Key makes retries safe", async () => {
  const { db, runner, flowId, token } = await setup();
  const headers = { "content-type": "application/json", "idempotency-key": "order-1001" };
  const first = await handleWebhook(db, runner, request(token, { headers }));
  const second = await handleWebhook(db, runner, request(token, { headers }));
  assert.equal(first.status, 202);
  assert.equal(second.status, 200);
  assert.equal(second.body.duplicate, true);
  assert.equal(second.body.runId, first.body.runId);
  assert.equal((await listRuns(db, "owner", { flowId })).length, 1);
});

test("last_node mode answers with the automation's result", async () => {
  const { db, runner, token } = await setup({ responseMode: "last_node" });
  const result = await handleWebhook(db, runner, request(token));
  assert.equal(result.status, 200);
  assert.equal(result.body.email, "a@b.com");
  assert.ok(typeof result.body.runId === "string");
});

test("oversized bodies and floods are rejected before any work is done", async () => {
  const { db, runner, token } = await setup();
  const big = await handleWebhook(db, runner, request(token, { rawBody: "x".repeat(300 * 1024) }));
  assert.equal(big.status, 413);
  resetWebhookRateLimits();
  let tooMany = 0;
  for (let i = 0; i < 70; i += 1) if ((await handleWebhook(db, runner, request(token, { ip: null }))).status === 429) tooMany += 1;
  assert.ok(tooMany >= 9, `expected throttling, got ${tooMany}`);
});

test("the local limiter is a sliding window", () => {
  const t0 = 1_000_000;
  for (let i = 0; i < 5; i += 1) assert.equal(localRateLimit("k", 5, t0 + i), true);
  assert.equal(localRateLimit("k", 5, t0 + 10), false);
  assert.equal(localRateLimit("k", 5, t0 + 61_000), true);
});

test("sensitive and infrastructure headers never reach the automation", () => {
  const cleaned = cleanWebhookHeaders({
    Authorization: "Bearer x",
    Cookie: "a=b",
    "X-Rearvy-Secret": "s",
    "X-Signature": "sig",
    "X-Forwarded-For": "1.2.3.4",
    "X-Vercel-Id": "abc",
    "Content-Type": "application/json",
    "X-Order-Id": "42",
  });
  assert.deepEqual(cleaned, { "content-type": "application/json", "x-order-id": "42" });
});
