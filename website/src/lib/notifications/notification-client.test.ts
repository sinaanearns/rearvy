import assert from "node:assert/strict";
import test from "node:test";

import { createNotificationRequest, runNotificationCleanup } from "./notification-client";

test("device registration and removal carry bearer auth with the device token in the body", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const request = createNotificationRequest(async () => "test-id-token", async (url, init) => {
    calls.push({ url: String(url), init: init! });
    return Response.json({ removed: true });
  });
  const token = "test-device-token".repeat(4);
  for (const method of ["POST", "DELETE"]) {
    await request("/api/notifications/tokens", { method, body: JSON.stringify({ token }) });
  }
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.url, "/api/notifications/tokens");
    assert.equal(new Headers(call.init.headers).get("Authorization"), "Bearer test-id-token");
    assert.equal(new Headers(call.init.headers).get("Content-Type"), "application/json");
    assert.equal(call.init.cache, "no-store");
    assert.deepEqual(JSON.parse(String(call.init.body)), { token });
  }
});

test("a signed-out client and an external URL cannot send notification requests", async () => {
  let sent = false;
  const request = createNotificationRequest(async () => null, async () => {
    sent = true;
    return Response.json({});
  });
  await assert.rejects(request("/api/notifications/tokens"), /Sign in/);
  await assert.rejects(request("https://other.example/api/notifications/tokens"), /Invalid notification endpoint/);
  assert.equal(sent, false);
});

test("notification API failure is surfaced instead of reporting successful registration", async () => {
  const request = createNotificationRequest(async () => "test-id-token", async () =>
    Response.json({ error: "Device registration unavailable." }, { status: 503 })
  );
  await assert.rejects(request("/api/notifications/tokens"), /Device registration unavailable/);
});

test("push teardown cannot indefinitely delay sign-out and abandoned work is canceled", { timeout: 1_000 }, async () => {
  let observed: AbortSignal | undefined;
  await runNotificationCleanup((signal) => {
    observed = signal;
    return new Promise(() => {});
  }, 5);
  assert.equal(observed?.aborted, true);
  await assert.doesNotReject(runNotificationCleanup(async () => { throw new Error("Offline"); }));
});
