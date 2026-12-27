import { OSINT_TOOL_NAMES } from "@/lib/ai/tools/osint-names";
/** The ability every task has: the owner can always be asked, and replies are always remembered. */
export const OWNER_CONTACT_ABILITY_ID = "owner-contact";

export const OWNER_CONTACT_TOOL_NAMES = [
  "askOwner",
  "checkSavedLogins",
  "findLoginInMemories",
  "prepareNewLogin",
  "recordReplyFeedback",
] as const;

export type BuiltInAbilityTemplate = {
  id: string;
  name: string;
  description: string;
  category: string;
  capabilities: string[];
  examples?: string[];
  availability?: "ready" | "desktop" | "configured";
};

export const BUILT_IN_ABILITY_TEMPLATES: BuiltInAbilityTemplate[] = [
  {
    id: "web-research",
    name: "Research Retrieval",
    description:
      "Search, fetch, compare, map, and summarize public web information with source context and specialized search modes.",
    category: "Research",
    availability: "ready",
    capabilities: ["searchWeb", "searchType", "fetchWebPage", "generateMap"],
    examples: [
      "Compare competitor offers and cite source pages.",
      "Map JPMorgan Chase major company locations as an interactive footprint.",
      "Extract facts from a public page before drafting a report.",
    ],
  },
  {
    id: "business-data",
    name: "Business Data",
    description: "Analyze revenue, orders, products, reviews, traffic, and synced social data.",
    category: "Analytics",
    availability: "configured",
    capabilities: ["revenue", "orders", "products", "reviews", "analytics"],
    examples: [
      "Explain the biggest traffic or revenue movement.",
      "Prepare a client-ready performance snapshot.",
    ],
  },
  {
    id: "browser-operator",
    name: "Browser Operator",
    description:
      "Run cloud or local browser sessions for navigation, page inspection, public web tasks, screenshots, and web app workflows.",
    category: "Execution",
    availability: "configured",
    capabilities: [
      "requestBrowserConnection",
      "runBrowserTask",
      "controlBrowserSession",
      "stopBrowserSession",
    ],
    examples: [
      "Open a website, gather evidence, and keep the session inspectable.",
      "Use cloud browser live view for public tasks; pause before passwords, CAPTCHA, payment, or one-time codes.",
    ],
  },

  {
    id: "terminal-files",
    name: "File And System Ops",
    description:
      "Inspect files, list directories, queue shell commands, and prepare safe desktop file workflows.",
    category: "Local execution",
    availability: "desktop",
    capabilities: ["listDirectory", "readFile", "runTerminalCommand", "planWorkflow"],
    examples: [
      "Read a local file or inspect a project folder.",
      "Plan write, append, replace, move, copy, reveal, or shell-command steps behind approval.",
    ],
  },
  {
    id: "cloud-computer",
    name: "Cloud Computer",
    description:
      "Give the agent its own isolated Linux computer to write and test code, run scripts, and process data, with files that persist between tasks. It cannot see your files or accounts.",
    category: "Execution",
    availability: "configured",
    capabilities: [
      "computerStatus",
      "computerRun",
      "computerDesktop",
      "windowsComputer",
      "computerWriteFile",
      "computerReadFile",
      "computerListFiles",
    ],
    examples: [
      "Write a script, run its tests, and report the results.",
      "Clean a spreadsheet's data and save the result for review.",
    ],
  },
  {
    id: "commerce-ops",
    name: "Commerce Ops",
    description: "Use existing Shopify, Gmail, Instagram, Facebook, YouTube, Excel, and GitHub data for operations work.",
    category: "Operations",
    availability: "configured",
    capabilities: ["integrations", "sync", "gmailDrafts"],
    examples: [
      "Summarize connected inbox, social, analytics, and store signals.",
      "Prepare review-before-send Gmail drafts.",
    ],
  },
  {
    id: "automation-scheduler",
    name: "Automation Scheduler",
    description:
      "Coordinate recurring work through Work automations, listeners, source tasks, approval queues, and run history.",
    category: "Operations",
    availability: "ready",
    capabilities: ["automations", "listeners", "runs", "approvals"],
    examples: [
      "Create a recurring operating rhythm for business operations.",
      "Watch sources or channels and queue approval-gated follow-up.",
    ],
  },
  {
    id: "media-studio",
    name: "Media Studio",
    description:
      "Analyze public media links from available evidence.",
    category: "Creation",
    availability: "configured",
    capabilities: ["analyzeMedia"],
    examples: [
      "Summarize a YouTube, video, audio, or podcast link without inventing missing transcript content.",
    ],
  },
  {
    id: "documents",
    name: "Documents And Reports",
    description:
      "Draft and package downloadable PDF, Word, markdown, text, and HTML documents.",
    category: "Creation",
    availability: "ready",
    capabilities: ["generateDocument", "buildSharedPage"],
    examples: [
      "Create a proposal, memo, report, one-pager, or contract.",
      "Package the same brief into PDF and DOCX files.",
    ],
  },
  {
    id: "presentation-planning",
    name: "Presentation Planning",
    description:
      "Build complete slide decks (PowerPoint, web page, Markdown) with outlines, speaker notes and source-checked claims; use browser workflows for hosted slide tools when explicitly requested.",
    category: "Creation",
    availability: "ready",
    capabilities: ["generatePresentation", "revisePresentation", "generateDocument", "runBrowserTask"],
    examples: [
      "Turn research into a finished deck with speaker notes, with claims tied to the sources.",
      "Revise one slide or restyle the whole deck.",
      "Prepare content for Google Slides or another hosted deck editor.",
    ],
  },
  {
    id: OWNER_CONTACT_ABILITY_ID,
    name: "Ask Your Owner",
    description:
      "Ask the owner a question without stopping, use the logins they have saved without ever seeing the password, and remember what people say back. Always on for every task.",
    category: "Collaboration",
    availability: "ready",
    capabilities: [...OWNER_CONTACT_TOOL_NAMES],
    examples: [
      "Cannot get into a website: offer sign up, check my credentials, or another way, and keep working.",
      "Several investors said the same thing: report it and ask whether to update the pitch.",
    ],
  },
  {
    id: "mcp-extensions",
    name: "MCP Extensions",
    description:
      "Use connected MCP servers as optional tool extensions after verifying the relevant provider is enabled.",
    category: "Extensions",
    availability: "configured",
    capabilities: ["mcpTools"],
    examples: [
      "Route niche external tasks through connected MCP tools.",
      "Avoid claiming provider support until the matching tool is present.",
    ],
  },
];

export const BUILT_IN_ABILITY_IDS = BUILT_IN_ABILITY_TEMPLATES.map(
  (ability) => ability.id
);

export const BUILT_IN_ABILITY_NAMES = BUILT_IN_ABILITY_TEMPLATES.map(
  (ability) => ability.name
);

const DESKTOP_WORKFLOW_TOOL_NAMES = [
  "executeWorkflow",
  "planWorkflow",
  "listWorkflowTemplates",
  "getWorkflowStatus",
];

/** Websites as APIs (API Anything): faster and cheaper than a browser for the sites they cover. */
const WEB_API_TOOL_NAMES = [
  "webApiListSites",
  "webApiListOperations",
  "webApiCall",
  "webApiScout",
  "webApiTeach",
  "webApiVerify",
  "webApiLogin",
];

export const CORE_WORK_TOOL_NAMES = [
  "getCurrentDate",
  "listCompanyFacts",
  "setCompanyFact",
  "undoCompanyFact",
  "forgetCompanyFact",
  "getOperatingProfile",
  "askUser",
  "requestBrowserConnection",
];

export const BUILT_IN_ABILITY_TOOL_NAMES: Record<string, string[]> = {
  "web-research": [
    "searchWeb",
    "fetchWebPage",
    "auditSeo",
    "generateMap",
    "geocode",
    ...OSINT_TOOL_NAMES,
    ...WEB_API_TOOL_NAMES,
  ],
  "business-data": [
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
    "getRecentInsights",
    "scanBusinessRisks",
    "calculateRunway",
    "searchMemories",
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
  ],
  "browser-operator": [
    "firecrawlInteract",
    "requestBrowserConnection",
    "runBrowserTask",
    "controlBrowserSession",
    "stopBrowserSession",
    ...DESKTOP_WORKFLOW_TOOL_NAMES,
    ...WEB_API_TOOL_NAMES,
  ],
  "terminal-files": [
    "runTerminalCommand",
    "listDirectory",
    "readFile",
    "writeFile",
    "appendFile",
    ...DESKTOP_WORKFLOW_TOOL_NAMES,
  ],
  "cloud-computer": [
    "computerStatus",
    "computerRun",
    "computerDesktop",
    "windowsComputer",
    "computerWriteFile",
    "computerReadFile",
    "computerListFiles",
  ],
  "commerce-ops": [
    "getIntegrationStatus",
    "getGmailInboxSummary",
    "getRecentGmailMessages",
    "searchGmailMessages",
    "getGmailSettings",
    "prepareGmailMessage",
    "getGmailThread",
    "draftGmailReply",
    "sendGmailMessage",
    "runWhispernetAnalysis",
    "getTradingOpinion",
    "getBestTradeOpportunity",
    "getVerifiedTraderSignals",
    "listCloudFiles",
    "downloadCloudFile",
    "uploadCloudFile",
    "getCalendarEvents",
    "findFreeTime",
    "createCalendarEvent",
    "updateCalendarEvent",
    "listSlackChannels",
    "readSlackChannel",
    "sendSlackMessage",
    "searchNotion",
    "searchGoogleDrive",
    "readGoogleDriveFile",
    "createGoogleDriveFile",
    "createNotionPage",
    "updateNotionPage",
    "updateProfile",
    "getRealEstateWorkspaces",
    "getRealEstateDailyBriefing",
    "searchRealEstateProperties",
    "getRealEstateContactBrief",
    "matchRealEstateProperties",
    "saveRealEstateContact",
    "saveRealEstateProperty",
    "linkRealEstateGmailThread",
    "proposeRealEstateViewing",
    "getRealEstateInquirySuggestions",
    "acceptRealEstateInquirySuggestion",
    "dismissRealEstateInquirySuggestion",
    "reviewRealEstateViewingConfirmation",
    "confirmRealEstateViewing",
  ],
  "automation-scheduler": [
    "getCurrentDate",
    "askUser",
    "handOffToSlave",
  ],
  "media-studio": [
    "generateImage",
    "analyzeMedia",
    "generateSubtitles",
    "recreateYouTubeVideoFrameByFrame",
  ],
  documents: [
    "generateDocument",
    "buildSharedPage",
    "listCloudFiles",
    "downloadCloudFile",
    "uploadCloudFile",
  ],
  "presentation-planning": [
    "generatePresentation",
    "revisePresentation",
    "generateDocument",
    "requestBrowserConnection",
    "runBrowserTask",
    "controlBrowserSession",
    "stopBrowserSession",
  ],
  [OWNER_CONTACT_ABILITY_ID]: [...OWNER_CONTACT_TOOL_NAMES],
  "mcp-extensions": [],
};
