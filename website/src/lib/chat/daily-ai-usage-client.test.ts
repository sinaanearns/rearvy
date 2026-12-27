import assert from "node:assert/strict";
import test from "node:test";
import { DAILY_AI_USAGE_REFRESH_MS, dailyAiUsageRefreshDelay, loadDailyAiUsage } from "./daily-ai-usage-client";
import type { DailyAiUsage } from "./daily-ai-usage";

const usage: DailyAiUsage = {
  status: "limited", unit: "requests", limit: 10, used: 10, remaining: 0,
  resetAt: Date.parse("2026-10-05T00:00:00Z"), measuredAt: Date.parse("2026-10-04T23:59:58Z"),
  exhaustedBy: "user", sharedLimited: false, remainingTokens: null,
};

test("the exhausted balance is fetched with auth, no cache, and no owner supplied by the caller", async () => {
  let calls = 0;
  const result = await loadDailyAiUsage({
    userId: "owner", getCurrentUserId: () => "owner", getHeaders: async () => ({ Authorization: "Bearer test-token" }),
    fetcher: async (url, init) => {
      calls++;
      assert.equal(url, "/api/ai/usage");
      assert.equal(init?.cache, "no-store");
      assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer test-token");
      return Response.json(usage);
    },
  });
  assert.deepEqual(result, usage);
  assert.equal(calls, 1);
});

test("switching accounts while refreshing credentials or reading JSON never leaks the old balance", async () => {
  let owner = "a";
  let requests = 0;
  const base = { userId: "a", getCurrentUserId: () => owner, getHeaders: async () => ({ Authorization: "Bearer test-token" }) };
  await assert.rejects(loadDailyAiUsage({ ...base,
    getHeaders: async () => { owner = "b"; return { Authorization: "Bearer test-token" }; },
    fetcher: async () => { requests++; return Response.json(usage); },
  }), /Sign in again/);
  assert.equal(requests, 0);
  owner = "a";
  await assert.rejects(loadDailyAiUsage({ ...base, fetcher: async () => ({
    ok: true, json: async () => { owner = "b"; return usage; },
  }) as Response }), /Sign in again/);
});

test("offline, unauthorized, corrupt, and aborted reads cannot fabricate 100 percent", async () => {
  const base = { userId: "a", getCurrentUserId: () => "a", getHeaders: async () => ({ Authorization: "Bearer test-token" }) };
  for (const fetcher of [
    async () => Response.json({ error: "Unauthorized" }, { status: 401 }),
    async () => Response.json({ remaining: 10 }),
    async () => { throw new Error("offline"); },
  ]) await assert.rejects(loadDailyAiUsage({ ...base, fetcher }));
  await assert.rejects(loadDailyAiUsage({ ...base, signal: AbortSignal.abort(), fetcher: async () => Response.json(usage) }), /abort/i);
});

test("reset refresh uses the server's remaining interval and network time, even with a wrong desktop clock", () => {
  assert.equal(dailyAiUsageRefreshDelay(usage, 500), 1500);
  assert.equal(dailyAiUsageRefreshDelay(usage, 3000), 0, "an old-day response must already be invalidated");
  assert.equal(dailyAiUsageRefreshDelay({ ...usage, measuredAt: usage.measuredAt - 120_000 }, 0), 122_000);
  assert.equal(dailyAiUsageRefreshDelay({ ...usage, measuredAt: usage.measuredAt - 600_000 }, 0), DAILY_AI_USAGE_REFRESH_MS);
  assert.equal(dailyAiUsageRefreshDelay({ status: "unmetered", unit: "requests", measuredAt: 0, resetAt: null, remainingTokens: null }, 0), DAILY_AI_USAGE_REFRESH_MS);
});
