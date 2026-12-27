import assert from "node:assert/strict";
import test from "node:test";

import { PAUSED_MESSAGE, createKillSwitch, withKillSwitch, type KillSwitchState, type KillSwitchStore } from "./kill-switch";
import type { SpendOutcome } from "../business-accounts/usage";

function memoryStore(initial?: KillSwitchState, options: { failReads?: boolean } = {}) {
  let state: KillSwitchState = initial ?? { paused: false, reason: "", changedAt: null };
  let reads = 0;
  const store: KillSwitchStore = {
    read: async () => {
      reads += 1;
      if (options.failReads) throw new Error("db down");
      return state;
    },
    write: async (next) => void (state = next),
  };
  return { store, reads: () => reads, current: () => state };
}

test("the switch is off by default and can be paused and resumed with a reason", async () => {
  const { store, current } = memoryStore();
  const killSwitch = createKillSwitch({ store, now: () => new Date("2026-10-13T09:00:00Z"), cacheMs: 0 });
  assert.equal((await killSwitch.status()).paused, false);

  const paused = await killSwitch.set({ paused: true, reason: "  Provider outage  " });
  assert.deepEqual(paused, { paused: true, reason: "Provider outage", changedAt: "2026-10-13T09:00:00.000Z" });
  assert.equal(current().paused, true);
  assert.equal((await killSwitch.status()).paused, true);

  const resumed = await killSwitch.set({ paused: false, reason: "ignored" });
  assert.equal(resumed.paused, false);
  assert.equal(resumed.reason, "", "a reason only applies while paused");
});

test("the state is cached for a few seconds, so paid actions do not each read the database", async () => {
  const { store, reads } = memoryStore();
  let now = new Date("2026-10-13T09:00:00Z").getTime();
  const killSwitch = createKillSwitch({ store, now: () => new Date(now), cacheMs: 5_000 });
  await killSwitch.status();
  await killSwitch.status();
  await killSwitch.status();
  assert.equal(reads(), 1);
  now += 6_000;
  await killSwitch.status();
  assert.equal(reads(), 2);
});

test("if the switch cannot be read, spending is treated as paused", async () => {
  const { store } = memoryStore(undefined, { failReads: true });
  const status = await createKillSwitch({ store, cacheMs: 0 }).status();
  assert.equal(status.paused, true);
  assert.match(status.reason, /unavailable/);
});

test("a paused platform refuses every charge but still lets refunds through", async () => {
  const { store } = memoryStore({ paused: true, reason: "x", changedAt: null });
  const killSwitch = createKillSwitch({ store, cacheMs: 0 });
  const calls: number[] = [];
  const inner = {
    async tryRecord(input: { request: { usd: number; resources?: Record<string, number> } }): Promise<SpendOutcome> {
      calls.push(input.request.usd);
      return { allowed: true, level: "ok", warnings: [] };
    },
  };
  const guard = withKillSwitch(inner, killSwitch);

  const refused = await guard.tryRecord({ request: { usd: 0.02 } });
  assert.deepEqual(refused, { allowed: false, level: "blocked", blockedBy: PAUSED_MESSAGE });
  assert.deepEqual(calls, [], "the real guard is not even called");

  // A refund (negative charge) must always go through, so a pause never leaves a charge stuck.
  assert.equal((await guard.tryRecord({ request: { usd: -0.02, resources: { phone_minutes: -3 } } })).allowed, true);
  assert.deepEqual(calls, [-0.02]);
});

test("when the platform is running, charges pass straight through", async () => {
  const { store } = memoryStore();
  const guard = withKillSwitch(
    { tryRecord: async (): Promise<SpendOutcome> => ({ allowed: true, level: "ok", warnings: [] }) },
    createKillSwitch({ store, cacheMs: 0 })
  );
  assert.equal((await guard.tryRecord({ request: { usd: 1 } })).allowed, true);
});
