import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement, useEffect } from "react";
import type { User } from "firebase/auth";
import { auth } from "@/lib/firebase/client";
import type { DailyAiUsage } from "@/lib/chat/daily-ai-usage";
import { useDailyAiUsage } from "./use-daily-ai-usage";
import { withDom } from "./notch/notch-test-support";

const usage: DailyAiUsage = {
  status: "limited", unit: "requests", limit: 10, used: 3, remaining: 7,
  resetAt: Date.parse("2026-10-05T00:00:00Z"), measuredAt: Date.parse("2026-10-04T12:00:00Z"),
  exhaustedBy: null, sharedLimited: false, remainingTokens: null,
};

let latest: ReturnType<typeof useDailyAiUsage>;
function Harness({ userId }: { userId: string | null }) {
  const value = useDailyAiUsage(userId);
  useEffect(() => { latest = value; }, [value]);
  return createElement("output", null, JSON.stringify(value.state));
}

function setUser(userId: string | null) {
  Object.defineProperty(auth, "currentUser", { configurable: true, writable: true, value: userId ? {
    uid: userId, getIdToken: async () => `test-${userId}`,
  } as unknown as User : null });
}

test("resuming after reset hides an exhausted balance before a slow refresh completes", async t => {
  const previous = Object.getOwnPropertyDescriptor(auth, "currentUser");
  t.after(() => { if (previous) Object.defineProperty(auth, "currentUser", previous); });
  t.mock.method(auth, "authStateReady", async () => {});
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  let calls = 0;
  let resolveNext!: (response: Response) => void;
  t.mock.method(globalThis, "fetch", async () => ++calls === 1
    ? Response.json({ ...usage, used: 10, remaining: 0, exhaustedBy: "user", measuredAt: usage.resetAt - 120_000 })
    : new Promise<Response>(resolve => { resolveNext = resolve; }));
  await withDom(async ({ document, window, render }) => {
    setUser("a");
    await render(createElement(Harness, { userId: "a" }));
    assert.match(document.body.textContent, /"remaining":0/);
    elapsed = 120_001;
    await act(async () => { window.dispatchEvent(new window.Event("focus")); });
    assert.equal(calls, 2);
    assert.match(document.body.textContent, /loading/);
    assert.doesNotMatch(document.body.textContent, /remaining/);
    await act(async () => { resolveNext(Response.json({ ...usage, used: 0, remaining: 10 })); });
    assert.match(document.body.textContent, /"remaining":10/);
  });
});

test("the actual hook masks the previous account, rejects its late response, clears on logout, and aborts cleanup", async t => {
  const previous = Object.getOwnPropertyDescriptor(auth, "currentUser");
  t.after(() => { if (previous) Object.defineProperty(auth, "currentUser", previous); });
  t.mock.method(auth, "authStateReady", async () => {});
  const pending: { owner: string; signal: AbortSignal; resolve: (response: Response) => void }[] = [];
  t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, options?: RequestInit) => new Promise<Response>(resolve => {
    pending.push({ owner: (options?.headers as Record<string, string>).Authorization, signal: options!.signal!, resolve });
  }));
  await withDom(async ({ document, render }) => {
    setUser("a");
    await render(createElement(Harness, { userId: "a" }));
    assert.equal(pending.length, 1);
    setUser("b");
    await render(createElement(Harness, { userId: "b" }));
    assert.equal(pending[0].signal.aborted, true);
    assert.equal(pending[1].owner, "Bearer test-b");
    await act(async () => { pending[0].resolve(Response.json(usage)); });
    assert.match(document.body.textContent, /loading/);
    assert.doesNotMatch(document.body.textContent, /remaining/);
    await act(async () => { pending[1].resolve(Response.json({ ...usage, used: 8, remaining: 2 })); });
    assert.match(document.body.textContent, /"remaining":2/);
    setUser(null);
    await render(createElement(Harness, { userId: null }));
    assert.match(document.body.textContent, /signed-out/);
    assert.doesNotMatch(document.body.textContent, /remaining/);
    setUser("b");
    await render(createElement(Harness, { userId: "b" }));
    assert.match(document.body.textContent, /loading/);
    assert.doesNotMatch(document.body.textContent, /remaining/);
    assert.equal(pending.length, 3);
  });
  assert.equal(pending[2].signal.aborted, true);
});

test("a successful lookup becomes unavailable on failure and simultaneous refreshes share one read", async t => {
  const previous = Object.getOwnPropertyDescriptor(auth, "currentUser");
  t.after(() => { if (previous) Object.defineProperty(auth, "currentUser", previous); });
  t.mock.method(auth, "authStateReady", async () => {});
  let calls = 0;
  let fail = false;
  t.mock.method(globalThis, "fetch", async () => { calls++; if (fail) throw new Error("offline"); return Response.json(usage); });
  await withDom(async ({ document, render }) => {
    setUser("a");
    await render(createElement(Harness, { userId: "a" }));
    assert.match(document.body.textContent, /"remaining":7/);
    fail = true;
    await act(async () => { await Promise.all([latest.refresh(), latest.refresh(), latest.refresh()]); });
    assert.equal(calls, 2);
    assert.match(document.body.textContent, /unavailable/);
    assert.doesNotMatch(document.body.textContent, /remaining/);
  });
});

test("midnight invalidates the old balance before a delayed new-day response arrives", async t => {
  const previous = Object.getOwnPropertyDescriptor(auth, "currentUser");
  t.after(() => { if (previous) Object.defineProperty(auth, "currentUser", previous); });
  t.mock.method(auth, "authStateReady", async () => {});
  let calls = 0;
  let resolveNext!: (response: Response) => void;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return calls === 1 ? Response.json({ ...usage, measuredAt: usage.resetAt - 400 }) :
      new Promise<Response>(resolve => { resolveNext = resolve; });
  });
  await withDom(async ({ document, render }) => {
    setUser("a");
    await render(createElement(Harness, { userId: "a" }));
    assert.match(document.body.textContent, /"remaining":7/);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
    assert.equal(calls, 2);
    assert.match(document.body.textContent, /loading/);
    assert.doesNotMatch(document.body.textContent, /remaining/);
    await act(async () => { resolveNext(Response.json({ ...usage, used: 0, remaining: 10 })); });
    assert.match(document.body.textContent, /"remaining":10/);
  });
});

test("a forced post-work refresh waits for a pre-work lookup and then rereads the new balance", async t => {
  const previous = Object.getOwnPropertyDescriptor(auth, "currentUser");
  t.after(() => { if (previous) Object.defineProperty(auth, "currentUser", previous); });
  t.mock.method(auth, "authStateReady", async () => {});
  let calls = 0;
  let resolveFirst!: (response: Response) => void;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return calls === 1 ? new Promise<Response>(resolve => { resolveFirst = resolve; }) : Response.json({ ...usage, used: 4, remaining: 6 });
  });
  await withDom(async ({ document, render }) => {
    setUser("a");
    await render(createElement(Harness, { userId: "a" }));
    await act(async () => {
      const afterWork = latest.refresh(true);
      resolveFirst(Response.json(usage));
      await afterWork;
    });
    assert.equal(calls, 2);
    assert.match(document.body.textContent, /"remaining":6/);
  });
});

test("waking the window after reset hides the old balance while the current lookup is delayed", async t => {
  const previous = Object.getOwnPropertyDescriptor(auth, "currentUser");
  t.after(() => { if (previous) Object.defineProperty(auth, "currentUser", previous); });
  t.mock.method(auth, "authStateReady", async () => {});
  let clock = 1000;
  t.mock.method(performance, "now", () => clock);
  let calls = 0;
  let resolveNext!: (response: Response) => void;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return calls === 1 ? Response.json({ ...usage, measuredAt: usage.resetAt - 120_000 }) :
      new Promise<Response>(resolve => { resolveNext = resolve; });
  });
  await withDom(async ({ document, window, render }) => {
    setUser("a");
    await render(createElement(Harness, { userId: "a" }));
    assert.match(document.body.textContent, /"remaining":7/);
    clock += 120_001;
    await act(async () => { window.dispatchEvent(new window.Event("focus")); });
    assert.equal(calls, 2);
    assert.match(document.body.textContent, /loading/);
    assert.doesNotMatch(document.body.textContent, /remaining/);
    await act(async () => { resolveNext(Response.json(usage)); });
    assert.match(document.body.textContent, /"remaining":7/);
  });
});
