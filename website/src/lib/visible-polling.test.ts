import assert from "node:assert/strict";
import test from "node:test";
import { startVisiblePolling, type PollingEnvironment, type PollSnapshot } from "./visible-polling";

function harness() {
  let visible = true;
  let now = 0;
  let visibleCallback: (() => void) | undefined;
  let refreshCallback: (() => void) | undefined;
  const timers = new Set<{ at: number; callback: () => void }>();
  const environment: PollingEnvironment = {
    now: () => now,
    isVisible: () => visible,
    schedule: (callback, delay) => {
      const timer = { at: now + delay, callback };
      timers.add(timer);
      return () => { timers.delete(timer); };
    },
    onVisible: (callback) => {
      visibleCallback = callback;
      return () => { visibleCallback = undefined; };
    },
    onRefresh: (_, callback) => {
      refreshCallback = callback;
      return () => { refreshCallback = undefined; };
    },
  };
  const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  return {
    environment, flush,
    visibility(value: boolean) { visible = value; visibleCallback?.(); },
    refresh() { refreshCallback?.(); },
    nextDelay() { return Math.min(...Array.from(timers, (timer) => timer.at - now)); },
    async advance(ms: number) {
      const target = now + ms;
      while (true) {
        const next = [...timers].sort((a, b) => a.at - b.at)[0];
        if (!next || next.at > target) break;
        timers.delete(next);
        now = next.at;
        next.callback();
        await flush();
      }
      now = target;
      await flush();
    },
  };
}

test("unchanged idle data backs off to five minutes; active work keeps fast updates", async () => {
  const h = harness();
  let snapshot: PollSnapshot = { fingerprint: "idle" };
  const stop = startVisiblePolling({ environment: h.environment, intervalMs: 2_500, poll: async () => snapshot });
  await h.flush();
  assert.equal(h.nextDelay(), 60_000);
  await h.advance(60_000);
  assert.equal(h.nextDelay(), 120_000);
  await h.advance(120_000);
  assert.equal(h.nextDelay(), 240_000);
  await h.advance(240_000);
  assert.equal(h.nextDelay(), 300_000);
  snapshot = { fingerprint: "running", active: true };
  await h.advance(300_000);
  assert.equal(h.nextDelay(), 2_500);
  await h.advance(2_500);
  assert.equal(h.nextDelay(), 2_500);
  stop();
});

test("hidden pages do zero reads, resuming immediately on visibility", async () => {
  const h = harness();
  h.visibility(false);
  let reads = 0;
  const stop = startVisiblePolling({ environment: h.environment, intervalMs: 10_000, poll: async () => ({ fingerprint: String(++reads) }) });
  await h.advance(3_600_000);
  assert.equal(reads, 0);
  h.visibility(true);
  await h.flush();
  assert.equal(reads, 1);
  h.visibility(false);
  await h.advance(3_600_000);
  assert.equal(reads, 1);
  stop();
});

test("mutation events refresh immediately and cleanup stops all requests", async () => {
  const h = harness();
  let reads = 0;
  const stop = startVisiblePolling({ environment: h.environment, refreshEvent: "changed", intervalMs: 10_000, poll: async () => ({ fingerprint: String(++reads) }) });
  await h.flush();
  h.refresh();
  await h.flush();
  assert.equal(reads, 2);
  stop();
  h.refresh();
  h.visibility(false);
  h.visibility(true);
  await h.advance(3_600_000);
  assert.equal(reads, 2);
});

test("slow queries never overlap and multiple refresh events coalesce", async () => {
  const h = harness();
  let reads = 0;
  let resolve!: (snapshot: PollSnapshot) => void;
  const stop = startVisiblePolling({ environment: h.environment, refreshEvent: "changed", intervalMs: 2_500, poll: async () => { reads++; return new Promise<PollSnapshot>((done) => { resolve = done; }); } });
  await h.advance(60_000);
  h.refresh();
  h.refresh();
  assert.equal(reads, 1);
  resolve({ fingerprint: "done" });
  await h.flush();
  await h.advance(0);
  assert.equal(reads, 2);
  stop();
});

test("failures back off and server Retry-After is respected", async () => {
  const h = harness();
  let fail = true;
  const stop = startVisiblePolling({ environment: h.environment, intervalMs: 10_000, poll: async () => {
    if (fail) throw new Error("offline");
    return { fingerprint: "unavailable", retryAfterMs: 900_000 };
  } });
  await h.flush();
  assert.equal(h.nextDelay(), 120_000);
  fail = false;
  await h.advance(120_000);
  assert.equal(h.nextDelay(), 900_000);
  stop();
});

test("unchanged idle view uses at most fifteen reads in an hour instead of 1440", async () => {
  const h = harness();
  let reads = 0;
  const stop = startVisiblePolling({ environment: h.environment, intervalMs: 2_500, poll: async () => { reads++; return { fingerprint: "idle" }; } });
  await h.advance(3_600_000);
  assert.ok(reads <= 15, `Unexpected query count: ${reads}`);
  stop();
});

test("visibility and mutation events cannot bypass server Retry-After", async () => {
  const h = harness();
  let reads = 0;
  const stop = startVisiblePolling({ environment: h.environment, refreshEvent: "changed", intervalMs: 10_000, poll: async () => {
    reads++;
    return { fingerprint: "quota", retryAfterMs: 300_000 };
  } });
  await h.flush();
  h.visibility(false);
  h.visibility(true);
  h.refresh();
  await h.advance(299_999);
  assert.equal(reads, 1);
  await h.advance(1);
  assert.equal(reads, 2);
  stop();
});
