import { dailyAiUsageSchema, type DailyAiUsage } from "./daily-ai-usage";
import { chatApi } from "./chat-api";

export type DailyAiUsageLoader = {
  userId: string;
  getHeaders: () => Promise<Record<string, string>>;
  getCurrentUserId: () => string | null;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
};

/** Reject stale credentials and responses when a desktop window changes accounts mid-request. */
export async function loadDailyAiUsage({ userId, getHeaders, getCurrentUserId, signal, fetcher = fetch }: DailyAiUsageLoader): Promise<DailyAiUsage> {
  const checkOwner = () => {
    signal?.throwIfAborted();
    if (!userId || getCurrentUserId() !== userId) throw new Error("Sign in again to check your AI usage.");
  };
  checkOwner();
  const headers = await getHeaders();
  checkOwner();
  const response = await fetcher(chatApi("/api/ai/usage"), { headers, cache: "no-store", signal });
  checkOwner();
  if (!response.ok) throw new Error(response.status === 401 ? "Sign in again to check your AI usage." : "Your daily AI usage is temporarily unavailable.");
  const payload: unknown = await response.json();
  checkOwner();
  const parsed = dailyAiUsageSchema.safeParse(payload);
  if (!parsed.success) throw new Error("Your daily AI usage could not be verified.");
  return parsed.data;
}

/**
 * Background refresh cadence. Each lookup reads two Firestore documents and the
 * ring runs in always-open windows, so it refreshes on focus, on demand and
 * after a reply rather than every minute.
 */
export const DAILY_AI_USAGE_REFRESH_MS = 300_000;

/** Use the server clock and elapsed request time, not the desktop's wall-clock date, for the reset. */
export function dailyAiUsageRefreshDelay(usage: DailyAiUsage, elapsedMs: number): number {
  if (usage.status === "unmetered") return DAILY_AI_USAGE_REFRESH_MS;
  return Math.max(0, Math.min(DAILY_AI_USAGE_REFRESH_MS, usage.resetAt - usage.measuredAt - Math.max(0, elapsedMs)));
}
