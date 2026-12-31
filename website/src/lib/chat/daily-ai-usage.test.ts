import assert from "node:assert/strict";
import test from "node:test";
import {
  dailyAiUsagePercent, dailyAiUsageSchema, dailyAiUsageSystemContext,
  formatDailyAiReset, formatDailyAiUsageAnswer, isDailyAiUsageQuestion, type DailyAiUsage,
} from "./daily-ai-usage";

const usage: DailyAiUsage = {
  status: "limited", unit: "requests", limit: 10, used: 3, remaining: 7,
  measuredAt: Date.parse("2026-10-04T12:00:00Z"), resetAt: Date.parse("2026-10-05T00:00:00Z"),
  exhaustedBy: null, sharedLimited: false, remainingTokens: null,
};

test("daily balance and reset answers use the enforced request allowance and the user's timezone", () => {
  assert.equal(dailyAiUsagePercent(usage), 70);
  assert.equal(dailyAiUsagePercent({ ...usage, limit: 10_000, used: 9999, remaining: 1 }), 0.01, "a small positive allowance must not look exhausted");
  const answer = formatDailyAiUsageAnswer(usage, "Asia/Calcutta");
  assert.match(answer, /7 of 10 daily AI requests available \(70% left\)/);
  assert.match(answer, /Oct 5, 2026, 5:30 AM/);
  assert.match(answer, /midnight UTC/);
  assert.match(answer, /remaining daily token balance is not tracked/);
  assert.match(answer, /does not use an AI request/);
  assert.match(formatDailyAiReset(usage.resetAt, "invalid-zone"), /UTC/);
});

test("exhaustion is zero, shared constraints are disclosed, and unmetered never becomes 100 percent", () => {
  const shared: DailyAiUsage = { ...usage, remaining: 0, exhaustedBy: "shared", sharedLimited: true };
  assert.equal(dailyAiUsagePercent(shared), 0);
  assert.match(formatDailyAiUsageAnswer(shared), /0 of 10.*shared free AI allowance/);
  const unmetered: DailyAiUsage = { status: "unmetered", unit: "requests", measuredAt: usage.measuredAt, resetAt: null, remainingTokens: null };
  assert.equal(dailyAiUsagePercent(unmetered), null);
  assert.match(formatDailyAiUsageAnswer(unmetered), /not applying.*not tracked/);
  assert.doesNotMatch(formatDailyAiUsageAnswer(unmetered), /100%|unlimited/);
});

test("invalid or inconsistent wire counters, dates, and token units cannot become a balance", () => {
  assert.ok(dailyAiUsageSchema.safeParse(usage).success);
  for (const change of [
    { remaining: 8 }, { remaining: -1 }, { used: -1 }, { limit: 0 }, { remaining: Number.NaN },
    { remaining: 0 }, { exhaustedBy: "user" }, { resetAt: usage.measuredAt },
    { resetAt: usage.measuredAt + 86_400_001 }, { unit: "minutes" }, { remainingTokens: 128_000 },
  ]) assert.equal(dailyAiUsageSchema.safeParse({ ...usage, ...change }).success, false, JSON.stringify(change));
});

test("usage-only questions bypass generation, while actions and other providers still take their normal path", () => {
  for (const question of [
    "When is my daily reset?", "When is the daily reset?", "How much daily token remains?",
    "How many AI requests do I have left?", "What's my daily AI usage?", "Check my quota",
    "How much of my daily allowance have I used?", "When will my tokens reset next?",
    "When is the next daily reset?",
  ]) assert.ok(isDailyAiUsageQuestion(question), question);
  for (const question of [
    "Send an email when my daily allowance resets", "Show my quota and delete the report",
    "When does the Groq provider quota reset?", "When is my daily calendar reminder?",
    "What are tokens in AI?", "Reset my password", "Schedule a token usage review",
    "Create an AI usage report", "How many invoice requests remain?",
    "How many tokens are in this paragraph?", "What is AI usage?", "When will my access token reset?",
    "How many tokens remain in this conversation?", "When is my daily reset and summarize my notes?",
  ]) assert.equal(isDailyAiUsageQuestion(question), false, question);
});

test("trusted model context includes this turn's balance and forbids guessing daily tokens", () => {
  const context = dailyAiUsageSystemContext(usage);
  assert.match(context, /7\/10 requests.*70%.*2026-10-05T00:00:00.000Z/);
  assert.match(context, /includes the current started chat turn/);
  assert.match(context, /Do not treat context-window tokens/);
  assert.match(context, /Never invent a token balance/);
});
test("hosted usage reports completed requests without inventing a remaining balance", () => {
  const snapshot = dailyAiUsageSchema.parse({
    status: "tracked", unit: "requests", used: 12, remainingTokens: null,
    measuredAt: Date.parse("2026-12-28T16:00:00Z"), resetAt: Date.parse("2026-12-29T00:00:00Z"),
  });
  assert.equal(dailyAiUsagePercent(snapshot), null);
  const answer = formatDailyAiUsageAnswer(snapshot, "UTC");
  assert.match(answer, /12 model requests/);
  assert.match(answer, /midnight UTC/);
  assert.doesNotMatch(answer, /% left|tokens left/);
  assert.equal(isDailyAiUsageQuestion("Rearvy AI usage"), true);
});
