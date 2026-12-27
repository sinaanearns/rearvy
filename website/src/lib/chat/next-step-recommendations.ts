/**
 * "What to do next" suggestions shown under a finished reply. Each one points at a real Rearvy feature that
 * builds on what was just produced, and its button sends a ready-made prompt as the user, so nothing happens
 * until they press it. Only features that exist belong here: a recommendation for something Rearvy cannot do
 * is worse than none.
 */

export type NextStepIcon = "presentation" | "document" | "automation" | "monitor" | "reminder" | "social" | "search" | "worker";

export type NextStep = {
  id: string;
  icon: NextStepIcon;
  title: string;
  description: string;
  /** Button label. */
  cta: string;
  /** Sent as the user's next message when the button is pressed. It must make sense from the conversation alone. */
  prompt: string;
};

export type FinishedTool = { toolName: string; output: unknown };

type Rule = {
  tools: readonly string[];
  /** Further condition on the tool's output (for example "a finished deck, not an outline"). */
  when?: (output: Record<string, unknown>) => boolean;
  steps: readonly NextStep[];
};

const BUSINESS_DATA_TOOLS = [
  "getRevenue",
  "getRevenueBreakdown",
  "getOrders",
  "getTopProducts",
  "comparePerformance",
  "getCustomerMetrics",
  "getInventoryStatus",
  "getGoogleAnalyticsOverview",
  "getWebsiteOverview",
  "getTrafficSources",
  "getReviewSummary",
  "getYouTubeChannelStats",
  "getInstagramAccountStats",
] as const;

const WATCH_STEP = (id: string, what: string): NextStep => ({
  id,
  icon: "monitor",
  title: "Keep watching it",
  description: `Check ${what} on a schedule and get told when something meaningful changes.`,
  cta: "Set up a monitor",
  prompt: `Set up a monitor that checks ${what} every morning and tells me when something changes in a way that matters.`,
});

export const NEXT_STEP_RULES: readonly Rule[] = [
  {
    tools: ["generatePresentation", "revisePresentation"],
    when: (output) => output.stage === "deck",
    steps: [
      {
        id: "deck-automate",
        icon: "automation",
        title: "Keep this deck fresh automatically",
        description: "Rebuild it on a schedule from your latest data and have it arrive in your chat.",
        cta: "Set up an automation",
        prompt: "Create an automation that rebuilds this presentation every Monday morning from the latest data and posts it to my chat.",
      },
      {
        id: "deck-brief",
        icon: "document",
        title: "Send it with a summary",
        description: "Write a one-page brief to go with the deck, using only what is in it.",
        cta: "Write the brief",
        prompt: "Write a one-page executive summary to go with this presentation, using only what is in the deck.",
      },
    ],
  },
  {
    tools: ["generateDocument"],
    steps: [
      {
        id: "document-to-deck",
        icon: "presentation",
        title: "Present it",
        description: "Turn this document into a designed slide deck with speaker notes.",
        cta: "Make a presentation",
        prompt: "Turn the document you just wrote into a short slide presentation.",
      },
    ],
  },
  {
    tools: BUSINESS_DATA_TOOLS,
    steps: [
      {
        id: "data-to-deck",
        icon: "presentation",
        title: "Turn the numbers into a deck",
        description: "Build a short leadership presentation from these figures, with nothing added.",
        cta: "Make a presentation",
        prompt: "Turn the figures above into a short presentation for my leadership team. Use only these numbers.",
      },
      WATCH_STEP("data-watch", "these numbers"),
    ],
  },
  {
    tools: ["searchWeb", "fetchWebPage"],
    steps: [
      {
        id: "research-to-deck",
        icon: "presentation",
        title: "Turn the research into a deck",
        description: "Build slides from what was found, with each claim tied to its source.",
        cta: "Make a presentation",
        prompt: "Turn the research above into a presentation, using only what was found and keeping each claim tied to its source.",
      },
      WATCH_STEP("research-watch", "this topic for news"),
    ],
  },
  {
    tools: ["generateMap"],
    steps: [
      {
        id: "map-report",
        icon: "document",
        title: "Write it up",
        description: "Turn the map into a short report with the key takeaways.",
        cta: "Write the report",
        prompt: "Write a short report on the map above with the key takeaways.",
      },
    ],
  },
  {
    tools: ["prepareGmailMessage", "draftGmailReply"],
    steps: [
      {
        id: "email-followup",
        icon: "reminder",
        title: "Follow up on time",
        description: "Get a reminder to check for a reply so this does not go quiet.",
        cta: "Remind me",
        prompt: "Remind me to check for a reply to this email in 3 days.",
      },
    ],
  },
  {
    tools: ["clipVideo", "listClipLibrary"],
    steps: [
      {
        id: "clips-plan",
        icon: "social",
        title: "Plan the posts",
        description: "Write captions and a one-week posting plan for these clips.",
        cta: "Plan the week",
        prompt: "Write captions and a one-week posting plan for these clips.",
      },
    ],
  },
  {
    tools: ["analyzeMedia"],
    steps: [
      {
        id: "media-notes",
        icon: "document",
        title: "Keep the notes",
        description: "Turn this analysis into a one-page document with the key points.",
        cta: "Make the document",
        prompt: "Turn this analysis into a one-page document with the key points.",
      },
    ],
  },
  {
    tools: ["getCalendarEvents"],
    steps: [
      {
        id: "calendar-brief",
        icon: "document",
        title: "Prepare for it",
        description: "Get a briefing document for your next meeting.",
        cta: "Prepare a briefing",
        prompt: "Prepare a briefing document for my next meeting.",
      },
    ],
  },
  {
    tools: ["saveAutomation", "scheduleMonitor", "scheduleTask"],
    steps: [
      {
        id: "automation-try",
        icon: "automation",
        title: "See it work now",
        description: "Run it once right away so you can check the result before it runs on its own.",
        cta: "Run it once",
        prompt: "Run it once now so I can see the result.",
      },
    ],
  },
  {
    tools: ["assignToSlaves", "handOffToSlave"],
    steps: [
      {
        id: "worker-updates",
        icon: "worker",
        title: "Hear back without asking",
        description: "Have the worker send you a short progress update every morning.",
        cta: "Ask for daily updates",
        prompt: "Ask this worker to send me a short progress update every morning.",
      },
    ],
  },
];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function hashSeed(seed: string): number {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash;
}

/**
 * The suggestion for a finished reply, from the last feature it used. Failed or unfinished work gets none, and a
 * feature with several ideas rotates between them by `seed` so the same card is not always shown.
 */
export function pickNextStep(finished: readonly FinishedTool[], seed = ""): NextStep | null {
  for (let i = finished.length - 1; i >= 0; i -= 1) {
    const { toolName, output } = finished[i];
    const result = asRecord(output) ?? {};
    if (result.ok === false || result.type === "error") continue;
    const rule = NEXT_STEP_RULES.find((candidate) => candidate.tools.includes(toolName) && (candidate.when?.(result) ?? true));
    if (rule) return rule.steps[hashSeed(`${seed}:${toolName}`) % rule.steps.length];
  }
  return null;
}
