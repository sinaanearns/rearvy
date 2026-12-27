"use client";

import { useState, useEffect, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "@/components/auth-provider";
import { getIdToken } from "@/lib/firebase/auth";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  normalizeIntegrationNavigationUrl,
  requireIntegrationNavigationUrl,
} from "@/lib/integrations/navigation-url";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ShoppingBag,
  IndianRupee,
  Instagram,
  Github,
  Youtube,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Package,
  ShoppingCart,
  Loader2,
  Video,
  MessageSquare,
  Image as ImageIcon,
  Globe,
  Copy,
  Check,
  Mail,
  Calendar,
  FileSpreadsheet,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

type IntegrationData = {
  id: string;
  provider: string;
  provider_account_name: string | null;
  status: "active" | "expired" | "revoked" | "error";
  last_synced_at: string | null;
  scopes: string[];
  created_at: string;
  /** The account tools use for this platform unless another is named. */
  is_default?: boolean;
};

/** Platforms that connect through the server's own keys: one account only. */

/** A platform's accounts, default first; without a marked default, the oldest. */
function sortAccounts(accounts: IntegrationData[]): IntegrationData[] {
  return [...accounts].sort(
    (left, right) =>
      Number(Boolean(right.is_default)) - Number(Boolean(left.is_default)) ||
      String(left.created_at ?? "").localeCompare(String(right.created_at ?? "")) ||
      left.id.localeCompare(right.id)
  );
}

type SyncedData = {
  products: number;
  orders: number;
  razorpayPayments: number;
  videos: number;
  youtubeComments: number;
  instagramPosts: number;
  instagramComments: number;
  facebookPosts: number;
  facebookComments: number;
  githubRepos: number;
  githubIssues: number;
  githubPullRequests: number;
  gmailMessages: number;
  excelWorkbooks: number;
  excelRows: number;
  linkedinPosts: number;
  linkedinComments: number;
};

const EMPTY_SYNCED_DATA: SyncedData = {
  products: 0,
  orders: 0,
  razorpayPayments: 0,
  videos: 0,
  youtubeComments: 0,
  instagramPosts: 0,
  instagramComments: 0,
  facebookPosts: 0,
  facebookComments: 0,
  githubRepos: 0,
  githubIssues: 0,
  githubPullRequests: 0,
  gmailMessages: 0,
  excelWorkbooks: 0,
  excelRows: 0,
  linkedinPosts: 0,
  linkedinComments: 0,
};

type IntegrationSlug =
  | "shopify"
  | "razorpay"
  | "youtube"
  | "instagram"
  | "facebook"
  | "github"
  | "google_analytics"
  | "gmail"
  | "google_calendar"
  | "excel"
  | "linkedin";

type IntegrationMeta = {
  title: string;
  subtitle: string;
  description: string;
  category: string;
  capabilityType: string;
  website: string;
  connectLabel: string;
  previewChats: Array<{ user: string; reply: string }>;
  isComingSoon?: boolean;
};

type IntegrationApiPayload = {
  error?: string;
  errorCode?: string;
  activationUrl?: string;
  details?: string;
  configuredGoogleProjectNumber?: string;
  configuredProviders?: Partial<Record<IntegrationSlug, boolean>>;
  url?: string;
  message?: string;
  integrations?: IntegrationData[];
  syncedData?: Partial<SyncedData>;
  synced?: {
    products?: number;
    orders?: number;
    payments?: number;
    videos?: number;
    comments?: number;
    messages?: number;
    rows?: number;
    sheets?: number;
    repositories?: number;
    issues?: number;
    pullRequests?: number;
  };
};

type IntegrationUiError = {
  message: string;
  errorCode?: string;
  activationUrl?: string;
  details?: string;
  configuredGoogleProjectNumber?: string;
};

const INTEGRATION_CONFIGURATION_HELP: Record<IntegrationSlug, string> = {
  shopify: "Server setup required: add SHOPIFY_API_KEY and SHOPIFY_API_SECRET.",
  razorpay:
    "Server setup required: add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.",
  youtube:
    "Server setup required: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
  instagram: "Server setup required: add META_APP_ID and META_APP_SECRET.",
  facebook: "Server setup required: add META_APP_ID and META_APP_SECRET.",
  github: "Server setup required: add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.",
  google_analytics:
    "Server setup required: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
  gmail:
    "Server setup required: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
  google_calendar:
    "Server setup required: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
  excel:
    "Server setup required: add MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET.",
  linkedin:
    "Server setup required: add LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET.",
};

function normalizeSyncedData(
  syncedData?: Partial<SyncedData>
): SyncedData {
  return {
    ...EMPTY_SYNCED_DATA,
    ...syncedData,
  };
}

function toIntegrationUiError(
  payload: IntegrationApiPayload,
  fallback: string
): IntegrationUiError {
  return {
    message: payload.error || payload.message || fallback,
    errorCode: payload.errorCode,
    activationUrl: normalizeIntegrationNavigationUrl(payload.activationUrl) || undefined,
    details: payload.details,
    configuredGoogleProjectNumber: payload.configuredGoogleProjectNumber,
  };
}

function toUnknownUiError(
  error: unknown,
  fallback: string
): IntegrationUiError {
  return {
    message: error instanceof Error ? error.message : fallback,
  };
}

async function readApiPayload(
  response: Response
): Promise<IntegrationApiPayload> {
  const text = await response.text();

  if (!text) {
    return {};
  }

  try {
    return JSON.parse(text) as IntegrationApiPayload;
  } catch {
    const snippet = text.replace(/\s+/g, " ").trim().slice(0, 120);
    const isHtmlResponse =
      snippet.startsWith("<!DOCTYPE") || snippet.startsWith("<html");

    return {
      error: isHtmlResponse
        ? `Server returned HTML (${response.status}) instead of JSON.`
        : snippet || "Server returned an invalid response.",
    };
  }
}

const INTEGRATION_META: Record<IntegrationSlug, IntegrationMeta> = {
  shopify: {
    title: "Shopify",
    subtitle: "Analyze sales, products, and customer behavior",
    description:
      "Connect your Shopify store so Rearvy can answer questions about your sales performance, products, and customers using real store data.",
    category: "Ecommerce",
    capabilityType: "Interactive",
    website: "shopify.com",
    connectLabel: "Connect Shopify",
    isComingSoon: true,
    previewChats: [
      {
        user: "@Shopify show my top-selling products this week",
        reply: "Here are your top 3 products this week:\n- Wireless Earbuds - 142 sales (+18%)\n- Phone Stand Pro - 98 sales (+5%)\n- USB-C Hub - 74 sales (-3%)",
      },
      {
        user: "@Shopify how does this month's revenue compare to last month?",
        reply: "This month: $24,810 (+12% vs last month $22,152). Your average order value also increased from $38 to $43.",
      },
      {
        user: "@Shopify which customers haven't ordered in 60+ days?",
        reply: "Found 34 customers inactive for 60+ days. Top spenders include Customer A ($420 LTV) and Customer B ($310 LTV).",
      },
    ],
  },
  razorpay: {
    title: "Razorpay",
    subtitle: "Track direct collections and payment method mix",
    description:
      "Connect Razorpay so Rearvy can answer questions about direct collections, UPI totals, card vs wallet mix, and Shopify plus Razorpay combined performance.",
    category: "Payments",
    capabilityType: "Interactive",
    website: "razorpay.com",
    connectLabel: "Connect Razorpay",
    isComingSoon: true,
    previewChats: [
      {
        user: "@Razorpay how much did we do this month?",
        reply: "This month so far: Shopify INR 2,84,000 + direct Razorpay INR 96,500 = INR 3,80,500 total collections.",
      },
      {
        user: "@Razorpay break this month into Shopify vs UPI",
        reply: "Shopify drove 74.6% of collections. Within Razorpay, UPI contributed INR 61,200, ahead of cards at INR 22,800.",
      },
      {
        user: "@Razorpay is direct UPI growing faster than Shopify?",
        reply: "Yes. Direct UPI collections are up 18% vs the previous period, while Shopify is up 9%.",
      },
    ],
  },
  youtube: {
    title: "YouTube",
    subtitle: "Understand video performance and audience engagement",
    description:
      "Connect your YouTube channel and ask Rearvy anything about your video performance, watch time, comments, and subscriber trends.",
    category: "Social",
    capabilityType: "Interactive",
    website: "youtube.com",
    connectLabel: "Connect YouTube",
    previewChats: [
      {
        user: "@YouTube which video got the most watch time last month?",
        reply: "\"How I Built a SaaS in 7 Days\" led with 14,320 minutes of watch time - 2.4x your channel average.",
      },
      {
        user: "@YouTube which recent videos are turning viewers into subscribers?",
        reply: "Your last 3 uploads drove 61% of this month's subscriber growth. Tutorials are converting viewers better than announcement videos.",
      },
      {
        user: "@YouTube what's my subscriber growth trend?",
        reply: "You gained 412 subscribers this week, up 28% from last week. Your fastest growth came after Tuesday's upload.",
      },
    ],
  },
  instagram: {
    title: "Instagram",
    subtitle: "Track followers, engagement, and content performance",
    description:
      "Connect your Instagram Business account so Rearvy can analyze your posts, reels, reach, and engagement data in natural language.",
    category: "Social",
    capabilityType: "Interactive",
    website: "instagram.com",
    connectLabel: "Connect Instagram",
    isComingSoon: false,
    previewChats: [
      {
        user: "@Instagram which posts got the most saves this week?",
        reply: "Your carousel \"5 Design Tips\" received 284 saves - 3x your average. Reels also outperformed static posts in reach.",
      },
      {
        user: "@Instagram compare my reels engagement vs regular posts",
        reply: "Reels avg engagement rate: 6.8%. Static posts: 3.1%. Reels are reaching 2.2x more non-followers this month.",
      },
      {
        user: "@Instagram summarize my audience growth this month",
        reply: "You gained 1,240 followers this month (+8.4%). Best performing day was Friday. 64% of new followers came from Explore.",
      },
    ],
  },
  facebook: {
    title: "Facebook",
    subtitle: "Manage pages and analyze audience engagement",
    description:
      "Connect your Facebook Page so Rearvy can analyze your posts, reach, and community interactions using real Page data.",
    category: "Social",
    capabilityType: "Interactive",
    website: "facebook.com",
    connectLabel: "Connect Facebook",
    isComingSoon: false,
    previewChats: [
      {
        user: "@Facebook show my most engaged posts this week",
        reply: "Your post \"New Features Launch\" had the highest engagement with 420 likes and 85 comments. Reach was 12k.",
      },
      {
        user: "@Facebook how is my page growth this month?",
        reply: "You've gained 245 new followers this month (+4%). Your engagement rate is up 12% compared to last month.",
      },
      {
        user: "@Facebook which posts are driving the most reach this month?",
        reply: "Your product launch posts are reaching 2.1x more people than your average update. Short-form visuals are doing the heavy lifting.",
      },
    ],
  },
  github: {
    title: "GitHub",
    subtitle: "Track repository activity and code collaboration",
    description:
      "Connect your GitHub account so Rearvy can analyze repositories, pull requests, and issue activity from your real developer data.",
    category: "Development",
    capabilityType: "Interactive",
    website: "github.com",
    connectLabel: "Connect GitHub",
    isComingSoon: false,
    previewChats: [
      {
        user: "@GitHub which repositories changed the most this week?",
        reply: "Rearvy found 4 active repos with the highest update volume: api-service, marketing-site, analytics-pipeline, and mobile-app.",
      },
      {
        user: "@GitHub which pull requests are blocking releases?",
        reply: "There are 3 open PRs in release-critical repositories. Two are waiting on reviews and one is blocked by failing checks.",
      },
      {
        user: "@GitHub summarize issue activity for the last 7 days",
        reply: "Issue activity is concentrated in two repos. The most common themes are bug fixes, deployment updates, and code review follow-ups.",
      },
    ],
  },
  google_analytics: {
    title: "Google Analytics",
    subtitle: "Turn GA4 data into clear business insights",
    description:
      "Connect your GA4 property so Rearvy can answer questions about website traffic, user behavior, and conversion metrics from your real data.",
    category: "Analytics",
    capabilityType: "Interactive",
    website: "analytics.google.com",
    connectLabel: "Connect Google Analytics",
    previewChats: [
      {
        user: "@Analytics what pages have the highest bounce rate?",
        reply: "Top 3 by bounce rate:\n- /pricing - 78%\n- /blog/post-12 - 71%\n- /contact - 65%\nAll above your site average of 52%.",
      },
      {
        user: "@Analytics compare traffic sources by conversion rate",
        reply: "Organic search converts at 3.2%, email at 5.8%, paid ads at 2.1%. Email campaigns are your most efficient channel.",
      },
      {
        user: "@Analytics how many users visited from mobile this week?",
        reply: "62% of sessions this week were on mobile (4,810 sessions). Mobile bounce rate is 14% higher than desktop.",
      },
    ],
  },
  gmail: {
    title: "Gmail",
    subtitle: "Correlate business emails with revenue outcomes",
    description:
      "Connect your Gmail account so Rearvy can analyze customer communications, categorize inquiries, identify revenue patterns, and prepare AI-written Gmail drafts for review or sending.",
    category: "Communication",
    capabilityType: "Interactive",
    website: "gmail.com",
    connectLabel: "Connect Gmail",
    previewChats: [
      {
        user: "@Gmail show me trending support issues this week",
        reply: "Detected high volume (8 inquiries) regarding \"shipping delays\" in the last 3 days. Most are linked to orders over $100.",
      },
      {
        user: "@Gmail which customers are at high churn risk?",
        reply: "Found 3 high-value customers expressing negative sentiment. Recommendation: Proactive reach-out to @customer_a (LTV: $1,200).",
      },
      {
        user: "@Gmail correlate pre-sale inquiries with this month's revenue",
        reply: "Conversion rate for pre-sale inquiries is 24%. Customers who ask about inventory convert 15% better than average.",
      },
    ],
  },
  google_calendar: {
    title: "Google Calendar",
    subtitle: "Meetings, availability, and calendar events",
    description: "Connect Google Calendar so Rearvy can read upcoming meetings and check availability. Creating or changing events requires your approval.",
    category: "Calendar",
    capabilityType: "Live calendar",
    website: "calendar.google.com",
    connectLabel: "Connect Google Calendar",
    previewChats: [{ user: "What meetings do I have today?", reply: "Rearvy reads upcoming events from your connected calendar." }],
  },
  excel: {
    title: "Excel",
    subtitle: "Analyze spreadsheets and workbook tabs",
    description:
      "Connect Microsoft Excel so Rearvy can analyze workbook data from your Microsoft account.",
    category: "Spreadsheet",
    capabilityType: "Connected workbook",
    website: "microsoft.com/excel",
    connectLabel: "Connect Excel",
    isComingSoon: false,
    previewChats: [
      {
        user: "@Excel what products are driving the most revenue in this workbook?",
        reply: "Top performers from the spreadsheet:\n- Bundle Plan A - 142 units\n- Starter Kit - 98 units\n- Premium Add-on - 74 units",
      },
      {
        user: "@Excel compare Q1 and Q2 sales by region",
        reply: "Q2 sales are up 12% overall, led by North America (+18%) and EMEA (+9%).",
      },
      {
        user: "@Excel which tabs have the freshest data?",
        reply: "The Orders and Revenue tabs were updated most recently. Inventory still looks stale by 4 days.",
      },
    ],
  },
  linkedin: {
    title: "LinkedIn",
    subtitle: "Track profile posts and audience conversations",
    description:
      "Connect LinkedIn so Rearvy can analyze your profile content, post activity, and comment trends using your real LinkedIn data.",
    category: "Social",
    capabilityType: "Interactive",
    website: "linkedin.com",
    connectLabel: "Connect LinkedIn",
    isComingSoon: false,
    previewChats: [
      {
        user: "@LinkedIn which posts got the most engagement this month?",
        reply: "Your top LinkedIn post this month was your product launch update, followed by a founder story and a hiring post.",
      },
      {
        user: "@LinkedIn what themes are getting the most comments?",
        reply: "Founder lessons and behind-the-scenes posts are driving the most comments. Promotional posts are getting less conversation.",
      },
      {
        user: "@LinkedIn summarize audience sentiment on my recent posts",
        reply: "Audience sentiment is mostly positive, with the strongest reactions on posts that share results, lessons, and specific numbers.",
      },
    ],
  },
};

/** Providers that allow only one connected account per user. */
const SINGLE_ACCOUNT_PROVIDERS = new Set<string>(["razorpay"]);

/** Tools shown at a time in the grid (three rows of two). */
const GRID_PAGE_SIZE = 6;

type IntegrationsPanelProps = {
  basePath?: string;
  embedded?: boolean;
  initialConnection?: IntegrationSlug;
  /** Show the grid of tools that are not connected yet. */
  showConnect?: boolean;
  /**
   * Where connected accounts are listed (the Logins section). Undefined lists
   * them under the grid; null hides them while that section is not shown.
   */
  connectedContainer?: HTMLElement | null;
  /** How many accounts are connected; null while loading. */
  onConnectedCountChange?: (count: number | null) => void;
};

export function IntegrationsPanel({
  basePath = "/integrations",
  embedded = false,
  initialConnection,
  showConnect = true,
  connectedContainer,
  onConnectedCountChange,
}: IntegrationsPanelProps) {
  const { confirm, confirmDialog } = useConfirm();
  const { user, loading: authLoading } = useAuth();
  const [integrations, setIntegrations] = useState<IntegrationData[]>([]);
  const [syncedData, setSyncedData] = useState<SyncedData>(EMPTY_SYNCED_DATA);
  const [configuredProviders, setConfiguredProviders] = useState<
    Partial<Record<IntegrationSlug, boolean>> | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [connectOpen, setConnectOpen] = useState(false);
  const [shopDomain, setShopDomain] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [rzpConnecting, setRzpConnecting] = useState(false);
  const [rzpDisconnecting, setRzpDisconnecting] = useState(false);
  const [ytConnecting, setYtConnecting] = useState(false);
  const [ytDisconnecting, setYtDisconnecting] = useState(false);
  const [igConnecting, setIgConnecting] = useState(false);
  const [igDisconnecting, setIgDisconnecting] = useState(false);
  const [ga4Connecting, setGa4Connecting] = useState(false);
  const [ga4Disconnecting, setGa4Disconnecting] = useState(false);
  const [fbConnecting, setFbConnecting] = useState(false);
  const [fbDisconnecting, setFbDisconnecting] = useState(false);
  const [gmConnecting, setGmConnecting] = useState(false);
  const [gmDisconnecting, setGmDisconnecting] = useState(false);
  const [calendarConnecting, setCalendarConnecting] = useState(false);
  const [calendarDisconnecting, setCalendarDisconnecting] = useState(false);
  const [excelConnecting, setExcelConnecting] = useState(false);
  const [excelDisconnecting, setExcelDisconnecting] = useState(false);
  const [liConnecting, setLiConnecting] = useState(false);
  const [liDisconnecting, setLiDisconnecting] = useState(false);
  const [trackingSnippet, setTrackingSnippet] = useState<string | null>(null);
  const [detailsSlug, setDetailsSlug] = useState<IntegrationSlug | null>(initialConnection ?? null);
  const [snippetCopied, setSnippetCopied] = useState(false);
  const [error, setError] = useState<IntegrationUiError | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [gridPage, setGridPage] = useState(0);
  // The search box was removed; every integration is listed.
  const searchQuery = "";

  const fetchStatus = useCallback(async () => {
    try {
      if (!user) {
        setIntegrations([]);
        setConfiguredProviders(null);
        setLoading(false);
        return;
      }

      const token = await getIdToken();
      if (!token) {
        setLoading(false);
        return;
      }

      const res = await fetch("/api/integrations/status", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await readApiPayload(res);
        setIntegrations((data.integrations as IntegrationData[]) || []);
        setSyncedData(normalizeSyncedData(data.syncedData));
        setConfiguredProviders(data.configuredProviders || null);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (authLoading) {
      return;
    }

    setLoading(true);
    fetchStatus();
  }, [authLoading, fetchStatus]);

  // Check URL params for OAuth callback results
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const success = params.get("success");

    const successMessages: Record<string, string> = {
      shopify_connected: "Shopify connected successfully! Data sync in progress.",
      razorpay_connected: "Razorpay connected successfully! Data sync in progress.",
      youtube_connected: "YouTube connected successfully! Data sync in progress.",
      instagram_connected: "Instagram connected successfully! Data sync in progress.",
      google_analytics_connected:
        "Google Analytics connected successfully! Data sync in progress.",
      facebook_connected: "Facebook connected successfully! Data sync in progress.",
      github_connected: "GitHub connected successfully! Data sync in progress.",
      gmail_connected: "Gmail connected successfully! Data sync in progress.",
      google_calendar_connected: "Google Calendar connected successfully! Upcoming events are read live.",
      excel_connected: "Excel connected successfully! Click Sync Now to import workbook data.",
      linkedin_connected: "LinkedIn connected successfully! Data sync in progress.",
    };

    if (success && successMessages[success]) {
      setSuccessMsg(successMessages[success]);
      window.history.replaceState({}, "", basePath);
      fetchStatus();
    }
    if (params.get("error")) {
      const errorCode = params.get("errorCode") || undefined;
      const activationUrl =
        normalizeIntegrationNavigationUrl(params.get("activationUrl")) || undefined;
      const configuredGoogleProjectNumber =
        params.get("configuredGoogleProjectNumber") || undefined;

      setError({
        message: `Connection failed: ${params.get("error")}`,
        errorCode,
        activationUrl,
        configuredGoogleProjectNumber,
      });
      window.history.replaceState({}, "", basePath);
    }
  }, [basePath, fetchStatus]);

  const isProviderConfigured = (provider: IntegrationSlug) =>
    configuredProviders?.[provider] ?? true;

  // Handlers
  const handleShopifyConnect = async () => {
    if (!shopDomain.trim()) {
      setError({ message: "Please enter your Shopify store domain." });
      return;
    }
    setConnecting(true);
    setError(null);
    try {
      const token = await getIdToken();
      if (!token) {
        throw new Error("Not authenticated. Please sign in again and try connecting.");
      }
      
      const shopifyUrl = `/api/integrations/shopify/connect?shop=${encodeURIComponent(shopDomain.trim())}`;
      const res = await fetch(shopifyUrl, {
        headers: { Authorization: `Bearer ${token}` }
      });
      
      const data = await readApiPayload(res);
      if (!res.ok) {
        setError(toIntegrationUiError(data, `Failed to start connection (${res.status})`));
        setConnecting(false);
        return;
      }
      
      window.location.href = requireIntegrationNavigationUrl(data.url);
    } catch (err: unknown) {
      setError(toUnknownUiError(err, "Connection failed"));
      setConnecting(false);
    }
  };

  const handleDisconnect = async (provider: string, integrationId?: string, accountName?: string | null) => {
    const meta = INTEGRATION_META[provider as IntegrationSlug];
    const ok = await confirm({
      title: accountName ? `Disconnect ${accountName}?` : `Disconnect ${meta.title}?`,
      description: provider === "google_calendar"
        ? "This removes Rearvy's saved Calendar connection. Your Google Calendar events are kept."
        : `This removes all synced ${meta.title} data from Rearvy. This cannot be undone.`,
      confirmLabel: "Disconnect",
      destructive: true,
    });
    if (!ok) return;

    const setDisconnectingMap: Record<string, (val: boolean) => void> = {
      shopify: setDisconnecting,
      razorpay: setRzpDisconnecting,
      youtube: setYtDisconnecting,
      instagram: setIgDisconnecting,
      google_analytics: setGa4Disconnecting,
      facebook: setFbDisconnecting,
      github: setDisconnecting,
      gmail: setGmDisconnecting,
      google_calendar: setCalendarDisconnecting,
      excel: setExcelDisconnecting,
      linkedin: setLiDisconnecting,
    };
    const setDisconnectingFn = setDisconnectingMap[provider];
    setDisconnectingFn?.(true);
    setError(null);
    try {
      const token = await getIdToken();
      const accountQuery = integrationId ? `?integration_id=${encodeURIComponent(integrationId)}` : "";
      const res = await fetch(`/api/integrations/${provider.replace(/_/g, "-")}/disconnect${accountQuery}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) {
        const data = await readApiPayload(res);
        setError(toIntegrationUiError(data, "Disconnect failed"));
        return;
      }
      setSuccessMsg(`${accountName ?? meta.title} disconnected.`);
      fetchStatus();
    } catch (err: unknown) {
      setError(toUnknownUiError(err, "Disconnect failed"));
    } finally {
      setDisconnectingFn?.(false);
    }
  };

  const handleMakeDefault = async (integrationId: string, accountName: string | null) => {
    setError(null);
    try {
      const token = await getIdToken();
      const res = await fetch("/api/integrations/accounts/default", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ integration_id: integrationId }),
      });
      if (!res.ok) {
        setError(toIntegrationUiError(await readApiPayload(res), "Could not change the default account"));
        return;
      }
      setSuccessMsg(`${accountName ?? "That account"} is now the default.`);
      fetchStatus();
    } catch (err: unknown) {
      setError(toUnknownUiError(err, "Could not change the default account"));
    }
  };

  const handleServerConnect = async (provider: "razorpay") => {
    const setConnectingMap: Record<typeof provider, (val: boolean) => void> = {
      razorpay: setRzpConnecting,
    };

    const setConnectingFn = setConnectingMap[provider];
    setConnectingFn(true);
    setError(null);

    try {
      const token = await getIdToken();
      const res = await fetch(`/api/integrations/${provider}/connect`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await readApiPayload(res);
      if (!res.ok) {
        setError(toIntegrationUiError(data, "Failed to connect"));
        return;
      }

      setDetailsSlug(null);
      setSuccessMsg(data.message || `${INTEGRATION_META[provider].title} connected successfully! Data sync in progress.`);
      fetchStatus();
    } catch (err: unknown) {
      setError(toUnknownUiError(err, "Connection failed"));
    } finally {
      setConnectingFn(false);
    }
  };

  const handleOauthConnect = async (provider: string) => {
    const setConnectingMap: Record<string, (val: boolean) => void> = {
      youtube: setYtConnecting,
      instagram: setIgConnecting,
      google_analytics: setGa4Connecting,
      facebook: setFbConnecting,
      github: setConnecting,
      gmail: setGmConnecting,
      google_calendar: setCalendarConnecting,
      excel: setExcelConnecting,
      linkedin: setLiConnecting,
    };
    const setConnectingFn = setConnectingMap[provider];
    setConnectingFn(true);
    setError(null);
    try {
      const token = await getIdToken();
      const res = await fetch(`/api/integrations/${provider.replace('_', '-')}/connect`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await readApiPayload(res);
      if (!res.ok) {
        setError(toIntegrationUiError(data, "Failed to start connection"));
        setConnectingFn(false);
        return;
      }
      window.location.href = requireIntegrationNavigationUrl(data.url);
    } catch (err: unknown) {
      setError(toUnknownUiError(err, "Connection failed"));
      setConnectingFn(false);
    }
  };

  const handleCopySnippet = async () => {
    if (!trackingSnippet) return;
    await navigator.clipboard.writeText(trackingSnippet);
    setSnippetCopied(true);
    setTimeout(() => setSnippetCopied(false), 2000);
  };

  const handleConnectFromDetails = () => {
    if (!detailsSlug) return;
    if (detailsSlug === "excel") {
      void handleOauthConnect("excel");
      return;
    }
    if (detailsSlug === "shopify") {
      setDetailsSlug(null);
      setConnectOpen(true);
      return;
    }
    if (detailsSlug === "razorpay") {
      void handleServerConnect("razorpay");
      return;
    }
    handleOauthConnect(detailsSlug);
  };

  const isDetailConnecting =
    (detailsSlug === "razorpay" && rzpConnecting) ||
    (detailsSlug === "youtube" && ytConnecting) ||
    (detailsSlug === "instagram" && igConnecting) ||
    (detailsSlug === "facebook" && fbConnecting) ||
    (detailsSlug === "github" && connecting) ||
    (detailsSlug === "google_analytics" && ga4Connecting) ||
    (detailsSlug === "gmail" && gmConnecting) ||
    (detailsSlug === "google_calendar" && calendarConnecting) ||
    (detailsSlug === "excel" && excelConnecting) ||
    (detailsSlug === "linkedin" && liConnecting);

  const formatTime = (iso: string) => {
    const d = new Date(iso);
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  };

  const INTEGRATION_CONFIG: Record<IntegrationSlug, { icon: React.ReactNode; bg: string; disconnecting: boolean; connecting?: boolean; stats: React.ReactNode; onConnect: () => void; }> = {
    shopify: {
      icon: <ShoppingBag className="h-5 w-5 text-green-700 dark:text-green-300" />,
      bg: "bg-green-100 dark:bg-green-900",
      disconnecting: disconnecting,
      stats: (
        <>
          <span className="flex items-center gap-1.5"><Package className="h-3.5 w-3.5" />{syncedData.products} products</span>
          <span className="flex items-center gap-1.5"><ShoppingCart className="h-3.5 w-3.5" />{syncedData.orders} orders</span>
        </>
      ),
      onConnect: () => setDetailsSlug("shopify")
    },
    razorpay: {
      icon: <IndianRupee className="h-5 w-5 text-sky-700 dark:text-sky-300" />,
      bg: "bg-sky-100 dark:bg-sky-900/50",
      disconnecting: rzpDisconnecting,
      connecting: rzpConnecting,
      stats: (
        <>
          <span className="flex items-center gap-1.5"><IndianRupee className="h-3.5 w-3.5" />{syncedData.razorpayPayments} payments</span>
        </>
      ),
      onConnect: () => setDetailsSlug("razorpay")
    },
    youtube: {
      icon: <Youtube className="h-5 w-5 text-red-700 dark:text-red-300" />,
      bg: "bg-red-100 dark:bg-red-900",
      disconnecting: ytDisconnecting,
      connecting: ytConnecting,
      stats: (
        <>
          <span className="flex items-center gap-1.5"><Video className="h-3.5 w-3.5" />{syncedData.videos} videos</span>
          <span className="flex items-center gap-1.5"><MessageSquare className="h-3.5 w-3.5" />{syncedData.youtubeComments} comments</span>
        </>
      ),
      onConnect: () => setDetailsSlug("youtube")
    },
    instagram: {
      icon: <Instagram className="h-5 w-5 text-pink-700 dark:text-pink-300" />,
      bg: "bg-pink-100 dark:bg-pink-900",
      disconnecting: igDisconnecting,
      connecting: igConnecting,
      stats: (
        <>
          <span className="flex items-center gap-1.5"><ImageIcon className="h-3.5 w-3.5" />{syncedData.instagramPosts} posts</span>
          <span className="flex items-center gap-1.5"><MessageSquare className="h-3.5 w-3.5" />{syncedData.instagramComments} comments</span>
        </>
      ),
      onConnect: () => setDetailsSlug("instagram")
    },
    google_analytics: {
      icon: <Globe className="h-5 w-5 text-orange-700 dark:text-orange-300" />,
      bg: "bg-orange-100 dark:bg-orange-900",
      disconnecting: ga4Disconnecting,
      connecting: ga4Connecting,
      stats: null,
      onConnect: () => setDetailsSlug("google_analytics")
    },
    facebook: {
      icon: <MessageSquare className="h-5 w-5 text-blue-700 dark:text-blue-300" />,
      bg: "bg-blue-100 dark:bg-blue-900/50",
      disconnecting: fbDisconnecting,
      connecting: fbConnecting,
      stats: (
        <>
          <span className="flex items-center gap-1.5"><ImageIcon className="h-3.5 w-3.5" />{syncedData.facebookPosts} posts</span>
          <span className="flex items-center gap-1.5"><MessageSquare className="h-3.5 w-3.5" />{syncedData.facebookComments} comments</span>
        </>
      ),
      onConnect: () => setDetailsSlug("facebook")
    },
    github: {
      icon: <Github className="h-5 w-5 text-slate-800 dark:text-slate-200" />,
      bg: "bg-slate-100 dark:bg-slate-800",
      disconnecting: disconnecting,
      connecting: connecting,
      stats: (
        <>
          <span className="flex items-center gap-1.5"><Github className="h-3.5 w-3.5" />{syncedData.githubRepos} repos</span>
          <span className="flex items-center gap-1.5"><MessageSquare className="h-3.5 w-3.5" />{syncedData.githubIssues} issues</span>
          <span className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5" />{syncedData.githubPullRequests} PRs</span>
        </>
      ),
      onConnect: () => setDetailsSlug("github")
    },
    google_calendar: {
      icon: <Calendar className="h-5 w-5 text-blue-700 dark:text-blue-300" />,
      bg: "bg-blue-100 dark:bg-blue-900/50",
      disconnecting: calendarDisconnecting,
      connecting: calendarConnecting,
      stats: <span>Upcoming events are read live</span>,
      onConnect: () => setDetailsSlug("google_calendar"),
    },
    gmail: {
      icon: <Mail className="h-5 w-5 text-indigo-700 dark:text-indigo-300" />,
      bg: "bg-indigo-100 dark:bg-indigo-900/50",
      disconnecting: gmDisconnecting,
      connecting: gmConnecting,
      stats: (
        <>
          <span className="flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" />{syncedData.gmailMessages} emails</span>
        </>
      ),
      onConnect: () => setDetailsSlug("gmail")
    },
    excel: {
      icon: <FileSpreadsheet className="h-5 w-5 text-amber-700 dark:text-amber-300" />,
      bg: "bg-amber-100 dark:bg-amber-900/40",
      disconnecting: excelDisconnecting,
      connecting: excelConnecting,
      stats: (
        <>
          <span className="flex items-center gap-1.5"><FileSpreadsheet className="h-3.5 w-3.5" />{syncedData.excelWorkbooks} workbooks</span>
          <span className="flex items-center gap-1.5"><Check className="h-3.5 w-3.5" />{syncedData.excelRows} rows</span>
        </>
      ),
      onConnect: () => setDetailsSlug("excel")
    },
    linkedin: {
      icon: <MessageSquare className="h-5 w-5 text-blue-700 dark:text-blue-300" />,
      bg: "bg-blue-100 dark:bg-blue-900/50",
      disconnecting: liDisconnecting,
      connecting: liConnecting,
      stats: (
        <>
          <span className="flex items-center gap-1.5"><ImageIcon className="h-3.5 w-3.5" />{syncedData.linkedinPosts} posts</span>
          <span className="flex items-center gap-1.5"><MessageSquare className="h-3.5 w-3.5" />{syncedData.linkedinComments} comments</span>
        </>
      ),
      onConnect: () => setDetailsSlug("linkedin")
    }
  };

  const filteredSlugs = useMemo(() => {
    const query = searchQuery.toLowerCase();
    const matchingSlugs = (Object.keys(INTEGRATION_META) as IntegrationSlug[]).filter((slug) => {
      const meta = INTEGRATION_META[slug];
      return meta.title.toLowerCase().includes(query) || meta.description.toLowerCase().includes(query);
    });

    const readySlugs = matchingSlugs.filter((slug) => !INTEGRATION_META[slug].isComingSoon);
    const comingSoonSlugs = matchingSlugs.filter((slug) => INTEGRATION_META[slug].isComingSoon);

    return [...readySlugs, ...comingSoonSlugs];
  }, [searchQuery]);

  const orderedAllSlugs = useMemo(() => {
    const allSlugs = Object.keys(INTEGRATION_META) as IntegrationSlug[];
    const readySlugs = allSlugs.filter((slug) => !INTEGRATION_META[slug].isComingSoon);
    const comingSoonSlugs = allSlugs.filter((slug) => INTEGRATION_META[slug].isComingSoon);
    return [...readySlugs, ...comingSoonSlugs];
  }, []);

  const displaySlugs = searchQuery && filteredSlugs.length === 0
    ? orderedAllSlugs.slice(0, 2)
    : filteredSlugs;

  const accountsFor = (slug: IntegrationSlug) =>
    sortAccounts(integrations.filter((i) => i.provider === slug));
  // Every tool is in the grid, six at a time; connected ones say so.
  const gridPageCount = Math.max(1, Math.ceil(displaySlugs.length / GRID_PAGE_SIZE));
  const currentGridPage = Math.min(gridPage, gridPageCount - 1);
  const gridSlugs = displaySlugs.slice(
    currentGridPage * GRID_PAGE_SIZE,
    (currentGridPage + 1) * GRID_PAGE_SIZE
  );
  const connectedSlugs = loading ? [] : displaySlugs.filter((slug) => accountsFor(slug).length > 0);
  const connectedCount = connectedSlugs.reduce((total, slug) => total + accountsFor(slug).length, 0);

  useEffect(() => {
    onConnectedCountChange?.(loading ? null : connectedCount);
  }, [connectedCount, loading, onConnectedCountChange]);

  const accountLine = (account: IntegrationData) =>
    account.status === "active"
      ? [account.provider_account_name, account.last_synced_at ? `Synced ${formatTime(account.last_synced_at)}` : null]
          .filter(Boolean)
          .join(" · ") || "Connected"
      : account.status;

  // Connected accounts, shown with the user's other logins: one row each.
  const connectedList =
    connectedSlugs.length === 0 ? null : (
      <ul className="divide-y divide-border/60">
        {connectedSlugs.flatMap((slug) => {
          const meta = INTEGRATION_META[slug];
          const config = INTEGRATION_CONFIG[slug];
          const accounts = accountsFor(slug);
          return accounts.map((account, accountIndex) => (
            <li key={account.id} className="flex items-center gap-3 py-3">
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg [&_svg]:h-4 [&_svg]:w-4 ${config.bg}`}
              >
                {config.icon}
              </div>
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-2 text-sm font-medium text-foreground">
                  <span className="truncate">{meta.title}</span>
                  {accounts.length > 1 &&
                    (accountIndex === 0 ? (
                      <span className="shrink-0 rounded-full border border-border/60 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                        Default
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleMakeDefault(account.id, account.provider_account_name)}
                        className="shrink-0 text-[11px] font-normal text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                      >
                        Make default
                      </button>
                    ))}
                </p>
                <p className="truncate text-xs text-muted-foreground">{accountLine(account)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="rounded-full"
                  onClick={() => handleDisconnect(slug, account.id, account.provider_account_name)}
                  disabled={config.disconnecting}
                  aria-label={`Remove ${account.provider_account_name ?? meta.title}`}
                >
                  {config.disconnecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                </Button>
              </div>
            </li>
          ));
        })}
      </ul>
    );

  return (
    <div className={embedded ? "space-y-6" : "mx-auto max-w-6xl space-y-6"}>
      {confirmDialog}
      {/* Status messages */}
      {error && (
        <div className="flex items-start gap-3 rounded-[8px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1">
            <p>{error.message}</p>
            {error.configuredGoogleProjectNumber && (
              <p className="text-xs text-red-200/90 dark:text-red-300/90">
                Rearvy is currently using Google Cloud project number{" "}
                <span className="font-mono">{error.configuredGoogleProjectNumber}</span>{" "}
                for Gmail sync.
              </p>
            )}
            {error.activationUrl && (
              <a
                href={error.activationUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex font-medium underline underline-offset-2 hover:text-red-800 dark:hover:text-red-200"
              >
                Open Google Cloud Console to enable the required API
              </a>
            )}
            {error.details && (
              <p className="break-words text-xs text-red-200/80 dark:text-red-300/80">
                {error.details}
              </p>
            )}
            {error.errorCode === "GMAIL_API_DISABLED" && (
              <p className="text-xs text-red-200/80 dark:text-red-300/80">
                If Gmail API is already enabled in Google Cloud Console, the connected Google account may be managed by Google Workspace and restricted by an admin policy. Reconnect after the project change, or ask the Workspace admin to allow Gmail API access.
              </p>
            )}
            {error.errorCode === "YOUTUBE_API_DISABLED" && (
              <p className="text-xs text-red-200/80 dark:text-red-300/80">
                If YouTube Data API v3 is already enabled, wait a few minutes for Google Cloud to finish propagating the change, then retry the sync.
              </p>
            )}
            {error.errorCode === "GA4_API_DISABLED" && (
              <p className="text-xs text-red-200/80 dark:text-red-300/80">
                If Google Analytics Admin API is already enabled, wait a few minutes for Google Cloud propagation, then reconnect or retry sync.
              </p>
            )}
          </div>
          <button className="ml-auto text-red-500 hover:text-red-700" onClick={() => setError(null)}>&times;</button>
        </div>
      )}
      {successMsg && (
        <div className="flex items-center gap-2 rounded-[8px] border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700 dark:border-green-900 dark:bg-green-950 dark:text-green-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
          <button className="ml-auto text-green-500 hover:text-green-700" onClick={() => setSuccessMsg(null)}>&times;</button>
        </div>
      )}

      {/* Tools not connected yet: a two-column grid, filled row by row. */}
      {showConnect && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {gridSlugs.map((slug) => {
            const meta = INTEGRATION_META[slug];
            const config = INTEGRATION_CONFIG[slug];
            const isConfigured = isProviderConfigured(slug);
            const configurationHelp = INTEGRATION_CONFIGURATION_HELP[slug];
            const connecting = "connecting" in config && config.connecting;
            const connectedCount = loading ? 0 : accountsFor(slug).length;
            const connected = connectedCount > 0;
            // A connected tool can still take another account, unless it allows only one.
            const locked = connected && SINGLE_ACCOUNT_PROVIDERS.has(slug);
            return (
              <div
                key={slug}
                className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card/80 px-4 py-3 shadow-sm"
              >
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg [&_svg]:h-4 [&_svg]:w-4 ${config.bg}`}
                >
                  {config.icon}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{meta.title}</p>
                  <p
                    className="truncate text-xs text-muted-foreground"
                    title={!isConfigured ? configurationHelp : meta.description}
                  >
                    {connected
                      ? `Connected · ${connectedCount} account${connectedCount === 1 ? "" : "s"}`
                      : meta.subtitle}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-8 shrink-0 rounded-full px-4 text-xs font-semibold"
                  onClick={config.onConnect}
                  disabled={loading || locked || meta.isComingSoon || !isConfigured || connecting}
                  title={
                    !isConfigured
                      ? configurationHelp
                      : connected && !locked
                        ? `Connect another ${meta.title} account`
                        : undefined
                  }
                >
                  {connecting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : locked ? (
                    <>
                      <Check className="mr-1 h-3.5 w-3.5" />
                      Connected
                    </>
                  ) : connected ? (
                    "Connect another"
                  ) : meta.isComingSoon ? (
                    "Soon"
                  ) : !isConfigured ? (
                    "Setup needed"
                  ) : (
                    "Connect"
                  )}
                </Button>
              </div>
            );
          })}
        </div>
      )}
      {showConnect && gridPageCount > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="rounded-full"
            onClick={() => setGridPage(Math.max(0, currentGridPage - 1))}
            disabled={currentGridPage === 0}
            aria-label="Previous tools"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-xs text-muted-foreground">
            {currentGridPage + 1} / {gridPageCount}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="rounded-full"
            onClick={() => setGridPage(Math.min(gridPageCount - 1, currentGridPage + 1))}
            disabled={currentGridPage >= gridPageCount - 1}
            aria-label="More tools"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      )}

      {connectedContainer !== undefined
        ? connectedContainer
          ? createPortal(connectedList, connectedContainer)
          : null
        : connectedList}

      {/* Integration Details Dialog */}
      {detailsSlug && (() => {
        const meta = INTEGRATION_META[detailsSlug];
        const config = INTEGRATION_CONFIG[detailsSlug];
        const isConfigured = isProviderConfigured(detailsSlug);
        
        return (
          <Dialog open onOpenChange={(open) => { if (!open) setDetailsSlug(null); }}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-4">
                  <div className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-[8px] ${config.bg}`}>{config.icon}</div>
                  <div>
                    <DialogTitle className="text-2xl font-bold">{meta.title}</DialogTitle>
                    <DialogDescription className="mt-0.5 text-sm">{meta.subtitle}</DialogDescription>
                  </div>
                </div>
                <Button
                  className="shrink-0 rounded-[8px] px-5"
                  onClick={handleConnectFromDetails}
                  disabled={meta.isComingSoon || !isConfigured || isDetailConnecting}
                >
                  {isDetailConnecting ? (
                    <><Loader2 className="mr-1.5 h-4 w-4 animate-spin" />Connecting...</>
                  ) : !isConfigured ? (
                    <>Server Setup Required</>
                  ) : (
                    meta.connectLabel
                  )}
                </Button>
              </div>
              <p className="mt-2 text-sm text-muted-foreground">{meta.description}</p>
              {!isConfigured && (
                <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">
                  {INTEGRATION_CONFIGURATION_HELP[detailsSlug]}
                </p>
              )}
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {meta.previewChats.map((chat, i) => (
                  <div key={i} className="rounded-[8px] border bg-gradient-to-b from-sky-50 to-indigo-50 p-2.5 dark:from-sky-950/40 dark:to-indigo-950/40">
                    <div className="rounded-[8px] bg-white p-3 shadow-sm dark:bg-neutral-900">
                      <div className="mb-3 flex justify-end">
                        <div className="max-w-[85%] rounded-[8px] rounded-tr-sm bg-neutral-100 px-3 py-2 text-xs text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">{chat.user}</div>
                      </div>
                      <div className="space-y-1.5">
                        {chat.reply.split("\n").map((line, li) => (
                          <p key={li} className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">{line}</p>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-1 text-sm font-medium">{meta.subtitle}</p>
              <div className="mt-4 space-y-2">
                <h3 className="text-lg font-semibold">Information</h3>
                <div className="overflow-hidden rounded-[8px] border">
                  <div className="flex border-b"><span className="w-36 shrink-0 px-4 py-3 text-sm text-muted-foreground">Category</span><span className="px-4 py-3 text-sm font-medium">{meta.category}</span></div>
                  <div className="flex border-b"><span className="w-36 shrink-0 px-4 py-3 text-sm text-muted-foreground">Capabilities</span><span className="px-4 py-3 text-sm font-medium">{meta.capabilityType}</span></div>
                  <div className="flex"><span className="w-36 shrink-0 px-4 py-3 text-sm text-muted-foreground">Website</span><span className="px-4 py-3 text-sm font-medium text-primary">{meta.website}</span></div>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        );
      })()}

      <Dialog open={connectOpen} onOpenChange={setConnectOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Connect Shopify Store</DialogTitle><DialogDescription>Enter your store domain and you&apos;ll be redirected to Shopify to authorize Rearvy.</DialogDescription></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="shop-domain">Store domain</Label>
              <Input id="shop-domain" placeholder="your-store.myshopify.com" value={shopDomain} onChange={(e) => setShopDomain(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") handleShopifyConnect(); }} />
              <p className="text-xs text-muted-foreground">You can enter just the store name (e.g. &quot;your-store&quot;) or the full domain.</p>
            </div>
            <Button className="w-full" onClick={handleShopifyConnect} disabled={connecting}>
              {connecting ? <><Loader2 className="mr-1.5 h-4 w-4 animate-spin" />Redirecting...</> : <><ShoppingBag className="mr-1.5 h-4 w-4" />Connect with Shopify</>}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!trackingSnippet} onOpenChange={() => setTrackingSnippet(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader><DialogTitle>Tracking Script</DialogTitle><DialogDescription>Add this snippet to your website&apos;s HTML, just before the closing &lt;/head&gt; tag.</DialogDescription></DialogHeader>
          <div className="space-y-4">
            <div className="rounded-[8px] bg-muted p-4"><code className="break-all text-sm">{trackingSnippet}</code></div>
            <Button className="w-full" onClick={handleCopySnippet}>
              {snippetCopied ? <><Check className="mr-1.5 h-4 w-4" />Copied!</> : <><Copy className="mr-1.5 h-4 w-4" />Copy Snippet</>}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}




