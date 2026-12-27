import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  AGENT_BETA_ALLOWANCE,
  AGENT_PLATFORM_MONTHLY_CEILING_CENTS,
  getAgentPlatformConfig,
  type AgentPlatformConfig,
} from "./agent-config";
import { AgentLimitError } from "./agent-errors";
import {
  agentUsageDocumentId,
  getAgentPlatformUsageReport,
  getAgentUsageSummary,
  reserveAgentUsage,
  settleAgentUsage,
  sweepStaleAgentReservations,
} from "./agent-usage-ledger";
import { InMemoryFirestore } from "./in-memory-firestore";

const NOW = "2026-09-10T12:00:00.000Z";
const CONFIG: AgentPlatformConfig = getAgentPlatformConfig({});

function runRequest(userId: string, key: string, now = NOW) {
  return {
    userId,
    key,
    kind: "background_run" as const,
    units: 1,
    allowance: AGENT_BETA_ALLOWANCE,
    subject: { kind: "cycle" as const, id: key },
    now,
    config: CONFIG,
  };
}

function userDocument(fake: InMemoryFirestore, userId: string, month = "2026-09") {
  return fake.read(COLLECTIONS.WORK_AGENT_USAGE, agentUsageDocumentId(userId, month));
}

test("a reservation is counted against the user and the platform in one transaction", async () => {
  const fake = new InMemoryFirestore();
  const outcome = await reserveAgentUsage(fake.asFirestore(), runRequest("alice", "cycle:1"));

  assert.equal(outcome.status, "granted");
  assert.deepEqual((userDocument(fake, "alice")?.used as Record<string, number>).background_run, 1);
  assert.equal(userDocument(fake, "alice")?.reserved_cents, 20);
  const platform = fake.read(COLLECTIONS.WORK_PLATFORM_USAGE, "2026-09");
  assert.equal(platform?.reserved_cents, 20);
  assert.equal(platform?.reservation_count, 1);
});

test("the same key never charges twice, however often it is delivered", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();

  const first = await reserveAgentUsage(db, runRequest("alice", "cycle:dup"));
  const second = await reserveAgentUsage(db, runRequest("alice", "cycle:dup"));
  const third = await reserveAgentUsage(db, runRequest("alice", "cycle:dup"));

  assert.equal(first.status === "granted" && first.reused, false);
  assert.equal(second.status === "granted" && second.reused, true);
  assert.equal(third.status === "granted" && third.reused, true);
  assert.equal((userDocument(fake, "alice")?.used as Record<string, number>).background_run, 1);
});

test("the thirty-first run in a month is refused with the reset date", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  for (let index = 0; index < 30; index += 1) {
    const outcome = await reserveAgentUsage(db, runRequest("alice", `cycle:${index}`));
    assert.equal(outcome.status, "granted");
  }

  const refused = await reserveAgentUsage(db, runRequest("alice", "cycle:31"));

  assert.equal(refused.status, "denied");
  assert.ok(refused.status === "denied" && refused.error instanceof AgentLimitError);
  if (refused.status === "denied") {
    assert.equal(refused.error.code, "monthly_limit");
    assert.equal(refused.error.resetsAt, "2026-10-01T00:00:00.000Z");
    assert.match(refused.error.message, /2026-10-01/);
    assert.equal(refused.error.httpStatus, 429);
  }
  assert.equal((userDocument(fake, "alice")?.used as Record<string, number>).background_run, 30);
});

test("the allowance is per user: one account exhausting it leaves another untouched", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  for (let index = 0; index < 30; index += 1) {
    await reserveAgentUsage(db, runRequest("alice", `cycle:${index}`));
  }

  const bob = await reserveAgentUsage(db, runRequest("bob", "cycle:0"));

  assert.equal(bob.status, "granted");
  assert.equal(userDocument(fake, "bob")?.user_id, "bob");
});

test("the allowance rolls over on the first UTC instant of the next month", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  for (let index = 0; index < 30; index += 1) {
    await reserveAgentUsage(db, runRequest("alice", `cycle:${index}`, "2026-09-30T23:59:59.999Z"));
  }
  const lastSecond = await reserveAgentUsage(
    db,
    runRequest("alice", "cycle:late", "2026-09-30T23:59:59.999Z")
  );
  const nextMonth = await reserveAgentUsage(
    db,
    runRequest("alice", "cycle:october", "2026-10-01T00:00:00.000Z")
  );

  assert.equal(lastSecond.status, "denied");
  assert.equal(nextMonth.status, "granted");
  assert.equal((userDocument(fake, "alice", "2026-10")?.used as Record<string, number>).background_run, 1);
});

test("the shared platform ceiling stops new sponsored work before it can be exceeded", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  // 500 runs at 20 cents exactly fills the $100 ceiling.
  fake.asFirestore();
  await db
    .collection(COLLECTIONS.WORK_PLATFORM_USAGE)
    .doc("2026-09")
    .set({
      month: "2026-09",
      reserved_cents: AGENT_PLATFORM_MONTHLY_CEILING_CENTS - 20,
      reservation_count: 499,
      updated_at: NOW,
    });

  const last = await reserveAgentUsage(db, runRequest("alice", "cycle:last"));
  const overflow = await reserveAgentUsage(db, runRequest("bob", "cycle:overflow"));

  assert.equal(last.status, "granted");
  assert.equal(overflow.status, "denied");
  if (overflow.status === "denied") {
    assert.equal(overflow.error.code, "platform_ceiling");
    assert.match(overflow.error.message, /review, pause, export, or reset/);
  }
  const report = await getAgentPlatformUsageReport(db, { now: NOW, config: CONFIG });
  assert.equal(report.reservedCents, AGENT_PLATFORM_MONTHLY_CEILING_CENTS);
  assert.equal(report.remainingCents, 0);
  assert.equal(userDocument(fake, "bob"), undefined, "a refused claim leaves no trace");
});

test("an operator can lower the ceiling but never raise it", () => {
  assert.equal(
    getAgentPlatformConfig({ AGENT_PLATFORM_MONTHLY_CEILING_CENTS: "2500" }).ceilingCents,
    2_500
  );
  assert.equal(
    getAgentPlatformConfig({ AGENT_PLATFORM_MONTHLY_CEILING_CENTS: "999999" }).ceilingCents,
    AGENT_PLATFORM_MONTHLY_CEILING_CENTS
  );
  assert.equal(
    getAgentPlatformConfig({ AGENT_PLATFORM_MONTHLY_CEILING_CENTS: "not-a-number" }).ceilingCents,
    AGENT_PLATFORM_MONTHLY_CEILING_CENTS
  );
});

test("a mistyped unit price falls back to the conservative default, never to free", () => {
  const config = getAgentPlatformConfig({
    AGENT_RUN_COST_CENTS: "0",
    AGENT_BROWSER_MINUTE_COST_CENTS: "-3",
    AGENT_CODING_MINUTE_COST_CENTS: "cheap",
  });

  assert.deepEqual(config.unitCosts, {
    backgroundRunCents: 20,
    browserMinuteCents: 2,
    codingMinuteCents: 3,
  });
});

test("releasing an unstarted run refunds both the user and the platform", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await reserveAgentUsage(db, runRequest("alice", "cycle:refund"));

  const released = await settleAgentUsage(db, {
    userId: "alice",
    key: "cycle:refund",
    outcome: "release",
    now: NOW,
    config: CONFIG,
  });

  assert.deepEqual(released, { status: "released", changed: true });
  assert.equal((userDocument(fake, "alice")?.used as Record<string, number>).background_run, 0);
  assert.equal(userDocument(fake, "alice")?.reserved_cents, 0);
  assert.equal(fake.read(COLLECTIONS.WORK_PLATFORM_USAGE, "2026-09")?.reserved_cents, 0);
});

test("a run that reached the provider cannot be refunded", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await reserveAgentUsage(db, runRequest("alice", "cycle:spent"));
  const committed = await settleAgentUsage(db, {
    userId: "alice",
    key: "cycle:spent",
    outcome: "commit",
    now: NOW,
    config: CONFIG,
  });

  const refund = await settleAgentUsage(db, {
    userId: "alice",
    key: "cycle:spent",
    outcome: "release",
    now: NOW,
    config: CONFIG,
  });

  assert.deepEqual(committed, { status: "committed", changed: true });
  assert.equal(refund.status, "refused");
  assert.equal((userDocument(fake, "alice")?.used as Record<string, number>).background_run, 1);
});

test("settling twice is harmless", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await reserveAgentUsage(db, runRequest("alice", "cycle:twice"));
  const settle = (outcome: "commit" | "release") =>
    settleAgentUsage(db, { userId: "alice", key: "cycle:twice", outcome, now: NOW, config: CONFIG });

  assert.deepEqual(await settle("release"), { status: "released", changed: true });
  assert.deepEqual(await settle("release"), { status: "released", changed: false });
  assert.equal((await settle("commit")).status, "refused");
  assert.equal((userDocument(fake, "alice")?.used as Record<string, number>).background_run, 0);
  assert.equal((await settleAgentUsage(db, { userId: "alice", key: "never", outcome: "release", now: NOW })).status, "missing");
});

test("one user cannot settle another user's reservation", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await reserveAgentUsage(db, runRequest("alice", "cycle:mine"));

  const attempt = await settleAgentUsage(db, {
    userId: "mallory",
    key: "cycle:mine",
    outcome: "release",
    now: NOW,
  });

  assert.equal(attempt.status, "missing");
  assert.equal((userDocument(fake, "alice")?.used as Record<string, number>).background_run, 1);
});

test("browser time reserves the worst case and refunds what the session did not use", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const reserved = await reserveAgentUsage(db, {
    userId: "alice",
    key: "session:1",
    kind: "browser_seconds",
    units: 600,
    allowance: AGENT_BETA_ALLOWANCE,
    subject: { kind: "session", id: "session:1" },
    now: NOW,
    config: CONFIG,
  });
  assert.equal(reserved.status, "granted");
  assert.equal((userDocument(fake, "alice")?.used as Record<string, number>).browser_seconds, 600);

  const settled = await settleAgentUsage(db, {
    userId: "alice",
    key: "session:1",
    outcome: "commit",
    actualUnits: 240,
    now: NOW,
    config: CONFIG,
  });

  assert.equal(settled.status, "committed");
  assert.equal((userDocument(fake, "alice")?.used as Record<string, number>).browser_seconds, 240);
  const overrun = await reserveAgentUsage(db, {
    userId: "alice",
    key: "session:2",
    kind: "browser_seconds",
    units: 700,
    allowance: AGENT_BETA_ALLOWANCE,
    subject: { kind: "session", id: "session:2" },
    now: NOW,
    config: CONFIG,
  });
  assert.equal(overrun.status, "denied", "240 used + 700 exceeds the 900-second allowance");
});

test("cloud coding time is limited separately from browser time", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const request = (key: string, units: number) => ({
    userId: "alice",
    key,
    kind: "coding_seconds" as const,
    units,
    allowance: AGENT_BETA_ALLOWANCE,
    subject: { kind: "session" as const, id: key },
    now: NOW,
    config: CONFIG,
  });

  assert.equal((await reserveAgentUsage(db, request("code:1", 600))).status, "granted");
  const overflow = await reserveAgentUsage(db, request("code:2", 1));
  assert.equal(overflow.status, "denied");
  assert.equal(
    (await reserveAgentUsage(db, { ...request("browser:1", 900), kind: "browser_seconds" })).status,
    "granted"
  );
});

test("racing claims cannot spend the same allowance twice", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();

  const results = await Promise.allSettled(
    Array.from({ length: 45 }, (_, index) =>
      reserveAgentUsage(db, runRequest("alice", `cycle:race:${index}`))
    )
  );

  const granted = results.filter(
    (result) => result.status === "fulfilled" && result.value.status === "granted"
  ).length;
  const used = (userDocument(fake, "alice")?.used as Record<string, number>).background_run;
  assert.ok(granted <= 30, `granted ${granted}, above the allowance`);
  assert.equal(used, granted, "the counter equals the reservations actually granted");
  assert.equal(Object.keys(fake.all(COLLECTIONS.WORK_AGENT_USAGE_RESERVATIONS)).length, granted);
});

test("racing duplicates of one key charge exactly once", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();

  await Promise.all(
    Array.from({ length: 20 }, () => reserveAgentUsage(db, runRequest("alice", "cycle:same")))
  );

  assert.equal((userDocument(fake, "alice")?.used as Record<string, number>).background_run, 1);
  assert.equal(fake.read(COLLECTIONS.WORK_PLATFORM_USAGE, "2026-09")?.reservation_count, 1);
});

test("the usage summary reports what is left and when it resets, without platform figures", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  for (let index = 0; index < 4; index += 1) {
    await reserveAgentUsage(db, runRequest("alice", `cycle:${index}`));
  }

  const summary = await getAgentUsageSummary(db, "alice", AGENT_BETA_ALLOWANCE, {
    now: NOW,
    config: CONFIG,
  });

  assert.equal(summary.used.background_run, 4);
  assert.equal(summary.remaining.background_run, 26);
  assert.equal(summary.remaining.browser_seconds, 900);
  assert.equal(summary.resetsAt, "2026-10-01T00:00:00.000Z");
  assert.equal(summary.platformCeilingReached, false);
  assert.equal("reservedCents" in summary, false);
});

test("the summary flags a platform ceiling that cannot fit another run", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await db.collection(COLLECTIONS.WORK_PLATFORM_USAGE).doc("2026-09").set({
    month: "2026-09",
    reserved_cents: AGENT_PLATFORM_MONTHLY_CEILING_CENTS - 5,
    reservation_count: 1,
    updated_at: NOW,
  });

  const summary = await getAgentUsageSummary(db, "alice", AGENT_BETA_ALLOWANCE, {
    now: NOW,
    config: CONFIG,
  });

  assert.equal(summary.platformCeilingReached, true);
});

test("the sweep refunds a run whose cycle never started and keeps one that did", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await reserveAgentUsage(db, runRequest("alice", "cycle:orphan", "2026-09-10T11:00:00.000Z"));
  await reserveAgentUsage(db, runRequest("alice", "cycle:ran", "2026-09-10T11:00:00.000Z"));
  await reserveAgentUsage(db, runRequest("alice", "cycle:fresh", "2026-09-10T11:58:00.000Z"));
  await db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc("cycle:orphan").set({
    status: "skipped",
    started_at: null,
  });
  await db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc("cycle:ran").set({
    status: "completed",
    started_at: "2026-09-10T11:01:00.000Z",
  });
  await db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc("cycle:fresh").set({
    status: "queued",
    started_at: null,
  });

  const result = await sweepStaleAgentReservations(db, { now: NOW });

  assert.equal(result.released, 1);
  assert.equal(result.committed, 1);
  assert.equal(result.skipped, 1, "a young reservation is left for its own worker");
  assert.equal((userDocument(fake, "alice")?.used as Record<string, number>).background_run, 2);
});

test("a reservation whose cycle record vanished is refunded rather than leaked", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await reserveAgentUsage(db, runRequest("alice", "cycle:gone", "2026-09-10T10:00:00.000Z"));

  const result = await sweepStaleAgentReservations(db, { now: NOW });

  assert.equal(result.released, 1);
  assert.equal((userDocument(fake, "alice")?.used as Record<string, number>).background_run, 0);
});
