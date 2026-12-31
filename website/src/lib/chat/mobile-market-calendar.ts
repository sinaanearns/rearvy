import { listCalendarEvents } from "@/lib/integrations/google-calendar/client";
import { fetchMarketCandlesForTimeframe } from "@/lib/trading/market-data";
import { createServerLogger } from "@/lib/server-logger";
import type { Timeframe } from "@/types/trading";
import { readScheduledCalendarEvent } from "@/lib/meetings/calendar-events";

type MobileChatIntent =
  | { kind: "market"; symbol: string | null; timeframe: Timeframe }
  | { kind: "calendar"; period: "today" | "tomorrow" | "upcoming"; immediate: boolean };

const log = createServerLogger("MobileChatCards");
const TICKER = /\b(?!(?:I|A|AN|THE|MY|IS|IT|DO|HOW|WHAT|YES|NO|USD|INR|ETF|US|UK|AI)\b)[A-Z][A-Z0-9._-]{0,15}\b/;
const MARKET_WORD = /\b(?:stocks?|shares|ticker|markets?|portfolio)\b/i;
const MARKET_READ = /\b(?:how|what|show|check|look up|going|doing|performance|performing|chart|price|quote)\b/i;
const MARKET_EXCLUSIONS = /\b(?:buy|sell|place|execute|cancel|order|backtest|recommend|trade signal|grocery|inventory|warehouse|in stock|stock (?:photo|room|footage))\b/i;
const CALENDAR_WRITE = /\b(?:book|create|add|move|reschedule|cancel|delete|invite|record|join|send|notify|remind|summarize|prepare)\b/i;
const DAY = 86_400_000;

function marketSymbol(text: string) {
  return text.match(/\$([A-Za-z][A-Za-z0-9._-]{0,15})\b/)?.[1]?.toUpperCase() ?? text.match(TICKER)?.[0] ?? null;
}

export function detectMobileMarketCalendarIntent(text: string, previousUserText = ""): MobileChatIntent | null {
  if (/\b(?:meetings?|calendar|appointments?|my events|next event|upcoming events)\b/i.test(text) &&
    /\b(?:what|when|list|show|check|next|upcoming|today|tomorrow|this week|coming up|do i have)\b/i.test(text) &&
    !CALENDAR_WRITE.test(text) && !/\b(?:yesterday|past|last week|last month)\b/i.test(text)) {
    return {
      kind: "calendar",
      period: /\btomorrow\b/i.test(text) ? "tomorrow" : /\btoday\b/i.test(text) ? "today" : "upcoming",
      immediate: /\bnext\s+(?:meeting|event|appointment)\b/i.test(text),
    };
  }
  if (MARKET_EXCLUSIONS.test(text) || /\b[A-Z]{2,10}\s*[/-]\s*[A-Z]{2,10}\b/i.test(text)) return null;
  const previousWasMarket = MARKET_WORD.test(previousUserText) && MARKET_READ.test(previousUserText) &&
    !MARKET_EXCLUSIONS.test(previousUserText);
  const ticker = marketSymbol(text);
  const explicitFollowUp = (previousWasMarket || text.trim().startsWith("$")) &&
    /^\s*\$?[A-Za-z][A-Za-z0-9._-]{0,15}[?.!]?\s*$/.test(text) && ticker;
  const namedPerformance = ticker && /^(?:how(?:'s|’s| is)|what about)\s+\$?\w+(?:[.-]\w+)*(?:\s+(?:going|doing|performing))?[?.!]?\s*$/i.test(text.trim());
  const namedChart = ticker && /\b(?:chart|price|quote)\b/i.test(text);
  if (!explicitFollowUp && !namedPerformance && !namedChart && !(MARKET_WORD.test(text) && MARKET_READ.test(text))) return null;
  return {
    kind: "market",
    symbol: ticker ?? (previousWasMarket ? marketSymbol(previousUserText) : null),
    timeframe: /\b(?:weekly|1w)\b/i.test(text) ? "W1" : /\b(?:hourly|1h)\b/i.test(text) ? "H1" : "D1",
  };
}

type ChatCardReply =
  | { text: string; tool?: undefined }
  | { text: string; tool: { name: string; input: Record<string, unknown>; output: Record<string, unknown> } };

function localDateFormatter(timeZone: unknown) {
  const options = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
  try {
    return new Intl.DateTimeFormat("en-CA", { ...options, timeZone: typeof timeZone === "string" ? timeZone : "UTC" });
  } catch {
    return new Intl.DateTimeFormat("en-CA", { ...options, timeZone: "UTC" });
  }
}

function dateKey(formatter: Intl.DateTimeFormat, date: Date) {
  const fields = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

export async function loadMobileChatCard(
  intent: MobileChatIntent, userId: string, timeZone: unknown, now = new Date()
): Promise<ChatCardReply> {
  try {
    if (intent.kind === "market") {
      if (!intent.symbol) return { text: "Which ticker should I check? For example, AAPL or RELIANCE.NS." };
      const { symbol, timeframe } = intent;
      const { candles, sourceLabel } = await fetchMarketCandlesForTimeframe(symbol, timeframe);
      const latest = candles.at(-1);
      if (!latest || latest.close <= 0) return { text: `I couldn’t get market data for ${symbol}. Check the ticker or exchange and try again.` };
      const previous = candles.at(-2);
      const change = previous && previous.close > 0 ? (latest.close / previous.close - 1) * 100 : null;
      const move = change === null ? "" : ` (${change >= 0 ? "+" : ""}${change.toFixed(2)}% from the previous candle)`;
      const close = new Intl.NumberFormat("en", { maximumFractionDigits: latest.close < 1 ? 8 : 2 }).format(latest.close);
      return {
        text: `The latest ${symbol} close available from ${sourceLabel} is ${close}${move}.`,
        tool: { name: "getMarketChart", input: { symbol, timeframe }, output: { symbol, timeframe } },
      };
    }

    const formatter = localDateFormatter(timeZone);
    const today = dateKey(formatter, now);
    const [year, month, day] = today.split("-").map(Number);
    const nextDate = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
    const timeMin = new Date(now.getTime() - (intent.period === "today" ? DAY : 0));
    const timeMax = new Date(now.getTime() + (intent.period === "upcoming" ? 7 : 3) * DAY);
    const calendar = await listCalendarEvents({
      userId, timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), maxResults: 250,
      signal: AbortSignal.timeout(8_000),
    });
    const events = (Array.isArray(calendar?.items) ? calendar.items as unknown[] : [])
      .map(readScheduledCalendarEvent)
      .filter((event) => {
        if (!event) return false;
        const day = event.start.length === 10 ? event.start : dateKey(formatter, new Date(event.start));
        if (intent.period === "today") return day === today;
        if (intent.period === "tomorrow") return day === nextDate;
        return event.start.length === 10 ? day >= today : Date.parse(event.start) >= now.getTime();
      })
      .filter((event) => event !== null)
      .slice(0, intent.immediate ? 1 : 10)
      .map(({ summary, start }) => ({ summary, start }));
    return {
      text: events.length === 0 ? "" : intent.immediate ? "Here’s the next event on your calendar." : "",
      tool: { name: "getCalendarEvents", input: { period: intent.period }, output: { ok: true, events } },
    };
  } catch (error) {
    log.warn("Could not load a chat card", { kind: intent.kind });
    if (intent.kind === "calendar") {
      const disconnected = error instanceof Error && /not connected or authenticated/i.test(error.message);
      return { text: disconnected ? "Connect Google Calendar in Apps to see your upcoming meetings here." : "I couldn’t load your calendar right now. Try again in a moment." };
    }
    return { text: `I couldn’t load market data for ${intent.symbol}. Check the ticker or exchange and try again.` };
  }
}
