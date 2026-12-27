import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { createProviderFetch, createQuotaAwareProviderFetch } from "./provider-fetch.ts";

test("header timeout does not abort a response after headers arrive", async () => {
  let signal: AbortSignal | null | undefined;
  const providerFetch = createProviderFetch(10, async (_input, init) => {
    signal = init?.signal;
    return Response.json({ ready: true });
  });
  const response = await providerFetch("http://provider.test");
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(signal?.aborted, false);
  assert.deepEqual(await response.json(), { ready: true });
});

test("short quota resets retry the same rejected inference once", async () => {
  const bodies: string[] = [];
  const delays: number[] = [];
  const providerFetch = createQuotaAwareProviderFetch(1000, async (_input, init) => {
    bodies.push(String(init?.body));
    return bodies.length === 1
      ? Response.json({ error: { message: "Rate limit reached. Please try again in 3.5s." } }, { status: 429 })
      : Response.json({ ready: true });
  }, async delayMs => { delays.push(delayMs); });
  const response = await providerFetch("http://provider.test", { body: '{"messages":["completed tool result"]}', method: "POST" });
  assert.equal(response.status, 200);
  assert.deepEqual(delays, [3600]);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0], bodies[1], "retry inference with existing results rather than repeat tools");
});

test("quota recovery consumes a real HTTP rejection and completes the retry", { timeout: 5000 }, async () => {
  let calls = 0;
  const server = createServer((_request, response) => {
    calls++;
    response.writeHead(calls === 1 ? 429 : 200, { "Content-Type": "application/json", "Connection": "close" });
    response.end(JSON.stringify(calls === 1 ? { error: { message: "Please try again in 0.01s." } } : { ready: true }));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const providerFetch = createQuotaAwareProviderFetch(1000);
    const response = await providerFetch(`http://127.0.0.1:${address.port}`, { method: "POST", body: "{}" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ready: true });
    assert.equal(calls, 2);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("daily quotas, oversized requests and repeated throttling remain bounded", async () => {
  for (const [status, reset, expectedCalls] of [[429, "86400", 1], [413, "1", 1], [429, "1", 2]] as const) {
    let calls = 0;
    const providerFetch = createQuotaAwareProviderFetch(1000, async () => {
      calls++;
      return Response.json({ error: { message: "Quota reached" } }, { status, headers: { "retry-after": reset } });
    }, async () => {});
    const response = await providerFetch("http://provider.test", { body: "{}", method: "POST" });
    assert.equal(response.status, status);
    assert.equal(calls, expectedCalls);
  }
});

test("Stop cancels a quota wait before another provider call", async () => {
  const controller = new AbortController();
  let calls = 0;
  let quotaWaitStarted!: () => void;
  const started = new Promise<void>(resolve => { quotaWaitStarted = resolve; });
  const providerFetch = createQuotaAwareProviderFetch(1000, async () => {
    calls++;
    quotaWaitStarted();
    return Response.json({ error: { message: "Quota reached" } }, { status: 429, headers: { "retry-after": "30" } });
  });
  const result = providerFetch("http://provider.test", { signal: controller.signal, body: "{}", method: "POST" });
  await started;
  controller.abort(new Error("User stopped"));
  await assert.rejects(result, /User stopped/);
  assert.equal(calls, 1);
});

test("user cancellation reaches the provider without waiting for the header deadline", async () => {
  const controller = new AbortController();
  controller.abort(new Error("User stopped"));
  const providerFetch = createProviderFetch(60_000, async (_input, init) => {
    init?.signal?.throwIfAborted();
    return Response.json({ unexpected: true });
  });
  await assert.rejects(providerFetch("http://provider.test", { signal: controller.signal }), /User stopped/);
});
