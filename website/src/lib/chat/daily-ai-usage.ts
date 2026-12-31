import { z } from "zod";

const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000);
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

/** Account allowance, not a model's context window or a provider's shared token balance. */
export const dailyAiUsageSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("limited"),
    unit: z.enum(["requests", "tokens"]),
    limit: count.min(1),
    used: count,
    remaining: count,
    resetAt: timestamp,
    measuredAt: timestamp,
    exhaustedBy: z.enum(["user", "shared"]).nullable(),
    sharedLimited: z.boolean(),
    remainingTokens: z.null(),
  }).refine(value => value.remaining <= Math.max(0, value.limit - value.used) &&
    value.resetAt > value.measuredAt && value.resetAt - value.measuredAt <= 86_400_000 &&
    (value.remaining === 0 ? value.exhaustedBy !== null : value.exhaustedBy === null)),
  z.object({
    status: z.literal("tracked"),
    unit: z.literal("requests"),
    used: count,
    measuredAt: timestamp,
    resetAt: timestamp,
    remainingTokens: z.null(),
  }).refine(value => value.resetAt > value.measuredAt && value.resetAt - value.measuredAt <= 86_400_000),
  z.object({
    status: z.literal("unmetered"),
    unit: z.literal("requests"),
    measuredAt: timestamp,
    resetAt: z.null(),
    remainingTokens: z.null(),
  }),
]);

export type DailyAiUsage = z.infer<typeof dailyAiUsageSchema>;

export type DailyAiUsageState =
  | { status: "loading" | "unavailable" | "signed-out" }
  | { status: "ready"; usage: DailyAiUsage };

export function dailyAiUsagePercent(usage: DailyAiUsage): number | null {
  return usage.status === "limited" ? Math.round(10_000 * usage.remaining / usage.limit) / 100 : null;
}

export function validUsageTimeZone(value: unknown): string {
  if (typeof value === "string" && value.length <= 100) {
    try {
      return new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone;
    } catch { /* A client timezone changes formatting only. Fall back to explicit UTC. */ }
  }
  return "UTC";
}

export function formatDailyAiReset(resetAt: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en", {
    timeZone: validUsageTimeZone(timeZone), month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  }).format(new Date(resetAt));
}

/** Used by both the voice answer and deterministic chat, including when the allowance is exhausted. */
export function formatDailyAiUsageAnswer(usage: DailyAiUsage, timeZone?: string): string {
  if (usage.status === "unmetered") {
    return "Rearvy is not applying its daily AI request allowance in this mode. A remaining daily token balance and daily reset are not tracked here.";
  }
  if (usage.status === "tracked") {
    return `Rearvy AI has handled ${usage.used.toLocaleString("en-US")} model ${usage.used === 1 ? "request" : "requests"} for you today. Your request count resets at ${formatDailyAiReset(usage.resetAt, timeZone)} (midnight UTC). Checking your usage does not use an AI request.`;
  }
  const available = `You have ${usage.remaining.toLocaleString("en-US")} of ${usage.limit.toLocaleString("en-US")} daily AI ${usage.unit} available (${dailyAiUsagePercent(usage)}% left).`;
  const reset = `Your next reset is ${formatDailyAiReset(usage.resetAt, timeZone)}; the allowance resets at midnight UTC.`;
  const shared = usage.sharedLimited ? " The shared free AI allowance is limiting availability." : "";
  return `${available} ${reset}${shared} ${usage.unit === "tokens" ? "This allowance counts the tokens your chats actually use." : "This allowance counts requests; a remaining daily token balance is not tracked."} Checking your usage does not use an AI request.`;
}

/** Keep a usage query narrow: instructions to do other work must still reach normal tools and approvals. */
export function isDailyAiUsageQuestion(text: string): boolean {
  const question = text.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
  if (!question || question.length > 280) return false;
  if (/^(?:rearvy )?(?:daily )?ai (?:usage|allowance|quota)[.!?]*$/.test(question)) return true;
  if (/\b(?:send|delete|create|schedule|book|move|merge|add|write|change|set|draft|summarize|analyse|analyze|find|search|open|execute|run|increase|decrease|remove|edit|reset my password)\b/.test(question)) return false;
  if (/\b(?:groq|openai|claude|codex|anthropic|assemblyai|provider|api key|billing|invoice|calendar|reminder)\b/.test(question)) return false;
  if (/\bwhat (?:is|are) (?:an? )?tokens?\b/.test(question)) return false;
  if (/\b(?:(?:access|refresh|csrf|oauth|authentication) tokens?|context window|last turn|this (?:chat|conversation|paragraph|prompt))\b/.test(question)) return false;
  const personalScope = /\b(?:my|our|i|today|daily|left|remain(?:s|ing)?|available|balance|quota)\b/.test(question);
  return /\b(?:(?:my|our|the) daily reset|my (?:daily|ai|token|tokens|usage|quota|allowance) (?:limit |budget )?reset)\b/.test(question) ||
    (/\b(?:when|what time)\b/.test(question) && /\bdaily reset\b/.test(question)) ||
    (personalScope &&
    (/\b(?:tokens?|ai (?:usage|requests?|allowance|limit)|daily (?:usage|allowance|limit)|quota)\b/.test(question) &&
      /\b(?:left|remain(?:s|ing)?|available|reset|used|much|many|percentage|percent|balance|check|show|what|when|how)\b/.test(question)));
}

/** A short trusted per-turn fact, so mixed questions can also get an accurate answer. */
export function dailyAiUsageSystemContext(usage: DailyAiUsage, timeZone?: string): string {
  const fact = usage.status === "limited"
    ? `Daily AI allowance as of ${new Date(usage.measuredAt).toISOString()}: ${usage.remaining}/${usage.limit} ${usage.unit} available (${dailyAiUsagePercent(usage)}% left), ${usage.used} ${usage.unit === "tokens" ? "used" : "started"} today; resets ${new Date(usage.resetAt).toISOString()} at midnight UTC (${formatDailyAiReset(usage.resetAt, timeZone)}).${usage.sharedLimited ? " Shared allowance limits availability." : ""} This includes the current started chat turn.`
    : usage.status === "tracked" ? formatDailyAiUsageAnswer(usage, timeZone)
    : "The Rearvy daily AI request allowance is disabled in this mode; a daily balance/reset is not tracked.";
  const tokenNote = usage.status === "limited" && usage.unit === "tokens"
    ? "The daily allowance is counted in tokens."
    : "A remaining daily token balance is not tracked.";
  return `${fact} ${tokenNote} Do not treat context-window tokens, a provider's account quota, or voice minutes as this daily allowance. Never invent a token balance or reset time.`;
}
