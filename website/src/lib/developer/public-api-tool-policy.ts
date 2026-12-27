import type { WorkMissionRiskClass } from "@/lib/firebase/schema";
import { getNativeMissionToolRisk } from "@/lib/work/mission-policy";
import { calculateEmbeddingCreditCost } from "./api-credit-policy";

export type PublicApiToolMode = "chat" | "direct";

const PUBLIC_READ_TOOL_NAMES = [
  "getCurrentDate",
  "searchWeb",
  "getCollectionsOverview",
  "getCollectionsBreakdown",
  "getRevenue",
  "getRevenueBreakdown",
  "getOrders",
  "getOrderDetails",
  "getTopProducts",
  "getProductDetails",
  "getInventoryStatus",
  "comparePerformance",
  "getCustomerMetrics",
  "searchMemories",
  "getRecentInsights",
  "getIntegrationStatus",
  "getYouTubeChannelStats",
  "getTopYouTubeVideos",
  "getYouTubeVideoPerformance",
  "getYouTubeComments",
  "getInstagramAccountStats",
  "getTopInstagramPosts",
  "getInstagramPostPerformance",
  "getInstagramComments",
  "getProductReviews",
  "getReviewSummary",
  "getGoogleAnalyticsOverview",
  "getGoogleAnalyticsTopPages",
  "getGoogleAnalyticsTrafficSources",
  "getWebsiteOverview",
  "getTopPages",
  "getTrafficSources",
  "getGmailInboxSummary",
  "getRecentGmailMessages",
  "searchGmailMessages",
  "getGmailSettings",
  "getGmailThread",
  "runWhispernetAnalysis",
  "getTradingOpinion",
  "getBestTradeOpportunity",
  "getVerifiedTraderSignals",
  "analyzeMedia",
  "getClipJobStatus",
  "listClipLibrary",
  "listCloudFiles",
  "downloadCloudFile",
  "getCalendarEvents",
  "findFreeTime",
  "listSlackChannels",
  "readSlackChannel",
  "searchNotion",
  "searchGoogleDrive",
  "readGoogleDriveFile",
  "getRealEstateWorkspaces",
  "getRealEstateDailyBriefing",
  "searchRealEstateProperties",
  "getRealEstateContactBrief",
  "matchRealEstateProperties",
  "getRealEstateInquirySuggestions",
  "reviewRealEstateViewingConfirmation",
  "geocode",
] as const;

const PUBLIC_DRAFT_TOOL_NAMES = [
  "prepareGmailMessage",
  "draftGmailReply",
  "generateDocument",
  "generateSubtitles",
  "proposeRealEstateViewing",
] as const;

const READ_TOOLS = new Set<string>(PUBLIC_READ_TOOL_NAMES);
const DRAFT_TOOLS = new Set<string>(PUBLIC_DRAFT_TOOL_NAMES);

export const PUBLIC_API_CHAT_TOOL_NAMES = [
  ...PUBLIC_READ_TOOL_NAMES,
  ...PUBLIC_DRAFT_TOOL_NAMES,
] as const;

export const PUBLIC_API_DIRECT_TOOL_NAMES = [...PUBLIC_READ_TOOL_NAMES] as const;

/**
 * Credit held for one direct call of a tool that does paid work. The call's
 * usage meter refuses paid work beyond its ceiling, so each ceiling covers the
 * tool's normal worst case. A tool not listed does no paid work and holds
 * nothing; a paid call it attempted anyway would be refused, not given away.
 */
const SEARCH_MICROUSD = 8_000;
/** The trading research loads up to 9 search queries for one symbol. */
const TRADING_RESEARCH_SEARCHES = 9;
const TOOL_BUDGET_MARGIN_MICROUSD = 10_000;
const TRADING_DEFAULT_SYMBOLS = 6;
const TRADING_DEFAULT_TIMEFRAMES = 2;
/** The tool schema accepts at most this many candidates or symbols. */
const TRADING_MAX_LIST_LENGTH = 20;

const PUBLIC_API_TOOL_WORK_BUDGETS_MICROUSD: Readonly<Record<string, number>> = {
  // One web search at $8 per 1,000.
  searchWeb: SEARCH_MICROUSD,
  // One query embedding.
  searchMemories: 10_000,
  // One nested reasoning-model call (up to 1,200 output tokens) over fetched content.
  analyzeMedia: 250_000,
  // One symbol's research searches.
  getTradingOpinion: TRADING_RESEARCH_SEARCHES * SEARCH_MICROUSD + TOOL_BUDGET_MARGIN_MICROUSD,
};

/** Chat tools that may do paid work (web search, nested model calls, embeddings). */
const PUBLIC_API_PAID_TOOL_NAMES = new Set([
  ...Object.keys(PUBLIC_API_TOOL_WORK_BUDGETS_MICROUSD),
  "getBestTradeOpportunity",
  "generateDocument",
  "draftGmailReply",
]);

/** Arguments are unvalidated here, so a list is capped at the schema's limit. */
function arrayLength(value: unknown) {
  return Array.isArray(value) ? Math.min(value.length, TRADING_MAX_LIST_LENGTH) : 0;
}

/**
 * The ceiling for one direct call. getBestTradeOpportunity researches every
 * candidate it is given, so its ceiling follows the call's own arguments
 * instead of a fixed number that is too small for long lists and needlessly
 * large for short ones.
 */
export function getPublicApiToolWorkBudgetMicrousd(
  toolName: string,
  args: Record<string, unknown> = {}
) {
  if (toolName === "searchMemories") {
    // The embedder reserves one token per byte of the query.
    const query = typeof args.query === "string" ? args.query : "";
    return (
      calculateEmbeddingCreditCost({ inputTokens: Math.max(1, Buffer.byteLength(query, "utf8")) }) +
      TOOL_BUDGET_MARGIN_MICROUSD
    );
  }
  if (toolName === "getBestTradeOpportunity") {
    const candidates =
      arrayLength(args.candidates) ||
      (arrayLength(args.symbols) || TRADING_DEFAULT_SYMBOLS) *
        (args.timeframe ? 1 : TRADING_DEFAULT_TIMEFRAMES);
    return (
      candidates * TRADING_RESEARCH_SEARCHES * SEARCH_MICROUSD + TOOL_BUDGET_MARGIN_MICROUSD
    );
  }
  return PUBLIC_API_TOOL_WORK_BUDGETS_MICROUSD[toolName] ?? 0;
}

/** True when any of these chat tools can do paid work. */
export function includesPaidPublicApiTool(toolNames: Iterable<string>) {
  for (const name of toolNames) {
    if (PUBLIC_API_PAID_TOOL_NAMES.has(name)) return true;
  }
  return false;
}

export function getPublicApiToolAccess(
  toolName: string,
  mode: PublicApiToolMode
): { allowed: boolean; risk: WorkMissionRiskClass | null } {
  const risk = getNativeMissionToolRisk(toolName);
  const explicitlyAllowed =
    READ_TOOLS.has(toolName) || (mode === "chat" && DRAFT_TOOLS.has(toolName));
  const allowedRisk = risk === "read" || (mode === "chat" && risk === "draft");
  return { allowed: explicitlyAllowed && allowedRisk, risk };
}

export function filterPublicApiToolNames(
  requested: readonly string[] | null,
  mode: PublicApiToolMode
) {
  const candidates =
    requested ??
    (mode === "direct" ? PUBLIC_API_DIRECT_TOOL_NAMES : PUBLIC_API_CHAT_TOOL_NAMES);

  return Array.from(new Set(candidates)).filter(
    (toolName) => getPublicApiToolAccess(toolName, mode).allowed
  );
}
