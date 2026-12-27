import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "../../in-memory-firestore";
import { e2bAllowedHosts } from "./e2b-driver";
import {
  getProviderBudgetStatus,
  hasFreeProviderCapacity,
  pickProvider,
  providerBudgetDocumentId,
  settleProviderSeconds,
} from "./provider-budget";
import { enabledProviders, readSecondsEnv } from "./provider-registry";

const NOW = Date.parse("2026-10-08T12:00:00.000Z");
const BOTH = {
  E2B_API_KEY: "e2b_test",
  E2B_FREE_MONTHLY_SECONDS: "100",
  VERCEL_TOKEN: "t",
  VERCEL_TEAM_ID: "team",
  VERCEL_PROJECT_ID: "proj",
  VERCEL_SANDBOX_FREE_MONTHLY_SECONDS: "50",
};

function setup() {
  const fake = new InMemoryFirestore();
  return { fake, db: fake.asFirestore() };
}

test("E2B comes first, and work moves to the next provider when its free seconds run out", async () => {
  const { db } = setup();
  const first = await pickProvider(db, "shell", 80, { env: BOTH, nowMs: NOW });
  assert.equal(first?.provider.id, "e2b");
  const second = await pickProvider(db, "shell", 40, { env: BOTH, nowMs: NOW });
  assert.equal(second?.provider.id, "vercel-sandbox", "80 + 40 does not fit E2B's 100");
  const third = await pickProvider(db, "shell", 40, { env: BOTH, nowMs: NOW });
  assert.equal(third, null, "every free tier is used: nothing is started, nothing is billed");
});

test("settling refunds the unused part of a reservation", async () => {
  const { db, fake } = setup();
  const pick = await pickProvider(db, "shell", 80, { env: BOTH, nowMs: NOW });
  assert.ok(pick);
  await settleProviderSeconds(db, pick.reservation, 10);
  const doc = fake.read(
    COLLECTIONS.WORK_COMPUTER_PROVIDER_BUDGET,
    providerBudgetDocumentId("e2b", "2026-10")
  );
  assert.equal(doc?.used_seconds, 10);
  assert.equal(doc?.reserved_seconds, 0);
  const again = await pickProvider(db, "shell", 80, { env: BOTH, nowMs: NOW });
  assert.equal(again?.provider.id, "e2b");
});

test("E2B without a stated free budget runs nothing", async () => {
  const { db } = setup();
  const env = { E2B_API_KEY: "e2b_test" };
  assert.equal(await pickProvider(db, "shell", 10, { env, nowMs: NOW }), null);
  assert.equal(await hasFreeProviderCapacity(db, "shell", 10, { env, now: new Date(NOW) }), false);
});

test("Vercel Sandbox stays uncapped when no budget is set, as it was before", async () => {
  const { db } = setup();
  const env = { VERCEL: "1" };
  const [status] = await getProviderBudgetStatus(db, "shell", { env, now: new Date(NOW) });
  assert.equal(status.provider, "vercel-sandbox");
  assert.equal(status.remainingSeconds, null);
  assert.equal((await pickProvider(db, "shell", 10_000, { env, nowMs: NOW }))?.provider.id, "vercel-sandbox");
});

test("the owner's saved computer is preferred so its files follow it", async () => {
  const { db } = setup();
  const pick = await pickProvider(db, "shell", 10, {
    env: BOTH,
    nowMs: NOW,
    preferred: "vercel-sandbox",
  });
  assert.equal(pick?.provider.id, "vercel-sandbox");
});

test("a provider at its concurrency limit is skipped", async () => {
  const { db } = setup();
  await db.collection(COLLECTIONS.WORK_AGENT_COMPUTER_LEASES).doc("someone").set({
    user_id: "someone",
    provider: "e2b",
    expires_at: new Date(NOW + 60_000).toISOString(),
  });
  const pick = await pickProvider(db, "shell", 10, {
    env: { ...BOTH, E2B_MAX_CONCURRENT: "1" },
    nowMs: NOW,
  });
  assert.equal(pick?.provider.id, "vercel-sandbox");
});

test("budgets reset each UTC month", async () => {
  const { db } = setup();
  assert.ok(await pickProvider(db, "shell", 100, { env: BOTH, nowMs: NOW }));
  const nextMonth = Date.parse("2026-11-01T00:00:01.000Z");
  assert.equal((await pickProvider(db, "shell", 100, { env: BOTH, nowMs: nextMonth }))?.provider.id, "e2b");
});

test("env parsing and provider discovery", () => {
  assert.equal(readSecondsEnv(" 30 ", null), 30);
  assert.equal(readSecondsEnv("-1", 5), 5);
  assert.equal(readSecondsEnv(undefined, null), null);
  assert.deepEqual(enabledProviders("shell", {}).map((p) => p.id), []);
  assert.deepEqual(
    enabledProviders("browser", { BROWSERBASE_API_KEY: "k", BROWSERBASE_PROJECT_ID: "p" }).map((p) => p.id),
    ["browserbase"]
  );
});

test("E2B egress expands wildcards to concrete package hosts", () => {
  const hosts = e2bAllowedHosts(["github.com", "*.githubusercontent.com", "*.npmjs.org"]);
  assert.deepEqual(hosts, [
    "github.com",
    "raw.githubusercontent.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "npmjs.org",
  ]);
});

test("the desktop host is not counted unless a monthly cap is set", async () => {
  const { db } = setup();
  const host = { ORACLE_DESKTOP_URL: "https://desktops.example.com", ORACLE_DESKTOP_TOKEN: "t".repeat(40) };
  const picked = await pickProvider(db, "desktop", 90, { env: host, nowMs: NOW });
  assert.equal(picked?.provider.id, "oracle-desktop");
  assert.equal(picked?.reservation.untracked, true);
  await settleProviderSeconds(db, picked!.reservation, 12);
  const doc = await db.collection(COLLECTIONS.WORK_COMPUTER_PROVIDER_BUDGET).doc(providerBudgetDocumentId("oracle-desktop", "2026-10")).get();
  assert.equal(doc.exists, false, "no database write for an uncapped host");

  // With a cap it is counted like every other provider.
  const capped = await pickProvider(db, "desktop", 90, { env: { ...host, ORACLE_FREE_MONTHLY_SECONDS: "1000" }, nowMs: NOW });
  assert.notEqual(capped?.reservation.untracked, true);
  const status = await getProviderBudgetStatus(db, "desktop", { env: { ...host, ORACLE_FREE_MONTHLY_SECONDS: "1000" }, now: new Date(NOW) });
  assert.equal(status[0].reservedSeconds, 90);
});
