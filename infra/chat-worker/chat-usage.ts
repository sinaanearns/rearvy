import type {DailyAiUsage} from "../../website/src/lib/chat/daily-ai-usage.ts";

const DAY_MS = 86_400_000;

export function edgeChatUsage(used: number, now = Date.now()): DailyAiUsage {
  return {
    status: "tracked", unit: "requests", used,
    resetAt: (Math.floor(now / DAY_MS) + 1) * DAY_MS, measuredAt: now,
    remainingTokens: null,
  };
}
