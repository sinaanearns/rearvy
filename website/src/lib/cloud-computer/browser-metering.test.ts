import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { seedPaidAccounts } from "@/lib/work/agent/agent-test-support";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { providerBudgetDocumentId } from "@/lib/work/agent/computer/providers/provider-budget";
import { beginBrowserMetering, finishBrowserMetering } from "./browser-metering";

const NOW = Date.parse("2026-10-08T12:00:00.000Z");
const ENV = {
  BROWSERBASE_API_KEY: "k",
  BROWSERBASE_PROJECT_ID: "p",
  BROWSERBASE_FREE_MONTHLY_SECONDS: "1000",
};

test("any signed-in user gets a cloud browser, with no plan or streak needed", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const outcome = await beginBrowserMetering(db, {
    userId: "brand-new-free-user",
    sessionKey: "s1",
    seconds: 900,
    defaultMaxActiveSessions: 1,
    env: ENV,
    now: NOW,
  });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.ok && outcome.maxActiveSessions, 1);
  assert.equal(outcome.ok && outcome.meter.usage_key, null, "a free user's session is not drawn from the agent allowance");
});

test("Pro accounts get the same browser limit as everyone", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await seedPaidAccounts(db, "payer");
  const outcome = await beginBrowserMetering(db, {
    userId: "payer",
    sessionKey: "s1",
    seconds: 60,
    defaultMaxActiveSessions: 1,
    // The old cap setting no longer raises anything.
    env: { ...ENV, COMPUTER_CAP_PRO: "3" },
    now: NOW,
  });
  assert.equal(outcome.ok && outcome.maxActiveSessions, 1);
});

test("when the free browser time is used up nobody starts one, and stopping refunds unused time", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const first = await beginBrowserMetering(db, {
    userId: "a",
    sessionKey: "s1",
    seconds: 900,
    defaultMaxActiveSessions: 1,
    env: ENV,
    now: NOW,
  });
  assert.ok(first.ok);
  const second = await beginBrowserMetering(db, {
    userId: "b",
    sessionKey: "s2",
    seconds: 900,
    defaultMaxActiveSessions: 1,
    env: ENV,
    now: NOW,
  });
  assert.equal(second.ok, false);
  assert.equal(!second.ok && second.code, 429);

  await finishBrowserMetering(db, first.meter, { now: NOW + 120_000 });
  const budget = fake.read(
    COLLECTIONS.WORK_COMPUTER_PROVIDER_BUDGET,
    providerBudgetDocumentId("browserbase", "2026-10")
  );
  assert.equal(budget?.used_seconds, 120);
  assert.equal(budget?.reserved_seconds, 0);
});

test("a spent AI allowance refuses a new browser and spends no free time", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const outcome = await beginBrowserMetering(db, {
    userId: "a",
    sessionKey: "s1",
    seconds: 900,
    defaultMaxActiveSessions: 1,
    env: ENV,
    now: NOW,
    aiAllowance: async () => ({ allowed: false, scope: "user", resetAt: null }),
  });
  assert.equal(outcome.ok, false);
  assert.equal(!outcome.ok && outcome.aiAllowanceSpent, true);
  assert.match(!outcome.ok ? outcome.error : "", /AI allowance/);
  assert.equal(
    fake.read(COLLECTIONS.WORK_COMPUTER_PROVIDER_BUDGET, providerBudgetDocumentId("browserbase", "2026-10")),
    undefined
  );
});
