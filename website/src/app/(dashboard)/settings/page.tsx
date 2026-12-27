"use client";

import { Suspense, useState, useEffect, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DashboardPageHero } from "@/components/dashboard/dashboard-page-hero";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs";
import {
  Loader2,
  User,
  Bell,
  ShieldCheck,
  Coins,
  Check,
  Wallet,
  RefreshCcw,
  Trash2,
  BookOpen,
  KeyRound,
  Plug,
  type LucideIcon,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { normalizeRearvyDisplayText } from "@/lib/brand-display";
import { DeveloperApiKeysPanel } from "@/components/developer/developer-api-keys-panel";
import { AccountsPanel } from "@/components/settings/accounts-panel";
import { KnowledgePanel } from "@/components/settings/knowledge-panel";
import { LanguagePicker } from "@/components/settings/language-picker";
import { useI18n } from "@/lib/i18n/i18n-provider";
import { DeviceCard } from "@/components/settings/device-card";
import { readResponseJsonRecord } from "@/lib/api/request-body";
import { createClientLogger } from "@/lib/client-diagnostics";
import { getErrorMessage } from "@/lib/error-utils";
import {
  DEFAULT_PLAN,
  UNSUBSCRIBED_CREDITS_LABEL,
  getPlanDefinition,
  hasProAccess,
  isSubscriptionPlan,
  normalizeSubscriptionPlan,
  type SubscriptionPlan,
} from "@/lib/plans";
import {
  normalizeProfileAvatarUrl,
  normalizeProfileProjectLinks,
} from "@/lib/profile/profile-normalization";
import {
  API_KEYS_SETTINGS_TAB,
  resolveSettingsDeepLink,
} from "@/lib/settings/settings-tabs";

type EthereumRequestArgs = {
  method: string;
  params?: unknown[] | Record<string, unknown>;
};

type EthereumProvider = {
  isMetaMask?: boolean;
  request: (args: EthereumRequestArgs) => Promise<unknown>;
  on?: (
    eventName: "accountsChanged" | "chainChanged",
    listener: (...args: unknown[]) => void
  ) => void;
  removeListener?: (
    eventName: "accountsChanged" | "chainChanged",
    listener: (...args: unknown[]) => void
  ) => void;
};

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

const KNOWN_NETWORKS: Record<string, string> = {
  "0x1": "Ethereum Mainnet",
  "0x5": "Goerli",
  "0xaa36a7": "Sepolia",
  "0x89": "Polygon",
  "0xa": "Optimism",
  "0xa4b1": "Arbitrum",
  "0x2105": "Base",
};

const settingsTabTriggerClass =
  "relative h-11 flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-4 text-sm font-medium text-muted-foreground shadow-none transition-colors hover:text-foreground data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-foreground data-[state=active]:shadow-none dark:data-[state=active]:bg-transparent dark:data-[state=active]:border-white dark:data-[state=active]:text-white";

const settingsProfileCardClass =
  "border-0 bg-transparent shadow-none py-0";

const settingsProfileHeaderClass =
  "border-b border-border/60 bg-muted/20 dark:border-white/10 dark:bg-white/[0.035]";

const settingsProfileTileClass =
  "rounded-[8px] border border-border/70 bg-background/86 p-3 shadow-sm shadow-black/[0.02] dark:border-white/10 dark:bg-white/[0.035]";

const log = createClientLogger("SettingsPage");

type SettingsPanelTone = "emerald" | "amber" | "rose" | "neutral";

const settingsPanelToneStyles: Record<
  SettingsPanelTone,
  { wash: string; edge: string; icon: string; iconText: string }
> = {
  emerald: {
    iconText: "text-emerald-500",
    wash:
      "bg-[linear-gradient(115deg,rgba(52,211,153,0.06),transparent_38%)]",
    edge: "via-emerald-300/45 dark:via-emerald-200/24",
    icon: "border-emerald-200/40 bg-emerald-200/10 text-emerald-600 dark:text-emerald-100",
  },
  amber: {
    iconText: "text-amber-400",
    wash:
      "bg-[linear-gradient(115deg,rgba(247,201,72,0.07),transparent_38%)]",
    edge: "via-amber-300/48 dark:via-amber-200/24",
    icon: "border-amber-200/45 bg-amber-200/12 text-amber-600 dark:text-amber-100",
  },
  rose: {
    iconText: "text-rose-400",
    wash:
      "bg-[linear-gradient(115deg,rgba(244,63,94,0.1),transparent_34%),linear-gradient(248deg,rgba(247,201,72,0.08),transparent_42%)]",
    edge: "via-rose-300/42 dark:via-rose-200/24",
    icon: "border-rose-200/45 bg-rose-200/12 text-rose-600 dark:text-rose-100",
  },
  neutral: {
    iconText: "text-muted-foreground",
    wash: "bg-[linear-gradient(115deg,rgba(120,113,108,0.055),transparent_40%)]",
    edge: "via-foreground/18",
    icon:
      "border-border/70 bg-muted/40 text-muted-foreground dark:border-white/12 dark:bg-white/[0.05] dark:text-white/75",
  },
};

function SettingsPanel({
  icon: Icon,
  eyebrow,
  title,
  description,
  tone = "emerald",
  children,
}: {
  icon: LucideIcon;
  eyebrow: string;
  title: string;
  description: ReactNode;
  tone?: SettingsPanelTone;
  children: ReactNode;
}) {
  const styles = settingsPanelToneStyles[tone];

  return (
    <section className="border-t border-border/50 pt-8 first:border-t-0 first:pt-0 dark:border-white/[0.07]">
      <header className="mb-5 flex items-start gap-3">
        <Icon className={cn("mt-1 h-4 w-4 shrink-0", styles.iconText)} aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          <p className="mt-1 max-w-xl text-sm leading-5 text-muted-foreground">{description}</p>
        </div>
      </header>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

const defaultProfile = {
  full_name: "",
  username: "",
  bio: "",
  working_on: "",
  custom_instructions: "",
  skills: [] as string[],
  project_links: [] as string[],
  business_name: "",
  business_type: "",
  timezone: "UTC",
  currency: "USD",
  plan: DEFAULT_PLAN as SubscriptionPlan,
  avatar_url: "",
  metamask_address: "",
  metamask_chain_id: "",
  metamask_network: "",
  metamask_eth_balance: null as number | null,
  metamask_eur_balance: null as number | null,
  metamask_last_synced_at: "",
  execution_budget_eur: 0,
};

type SettingsProfile = typeof defaultProfile;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getString(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function getStringArray(value: unknown) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, 20);
}

function normalizeNumberish(value: unknown, fallback: number | null = null) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return fallback;
}

function getSettingsProfile(value: unknown): SettingsProfile {
  if (!isRecord(value)) {
    return { ...defaultProfile, skills: [], project_links: [] };
  }

  return {
    full_name: normalizeRearvyDisplayText(value.full_name) ?? "",
    username: getString(value.username),
    bio: getString(value.bio),
    working_on: getString(value.working_on),
    custom_instructions: getString(value.custom_instructions),
    skills: getStringArray(value.skills),
    project_links: normalizeProfileProjectLinks(value.project_links),
    business_name: normalizeRearvyDisplayText(value.business_name) ?? "",
    business_type: getString(value.business_type),
    timezone: getString(value.timezone, "UTC") || "UTC",
    currency: getString(value.currency, "USD") || "USD",
    plan: isSubscriptionPlan(value.plan) ? value.plan : DEFAULT_PLAN,
    avatar_url: normalizeProfileAvatarUrl(value.avatar_url) ?? "",
    metamask_address: getString(value.metamask_address),
    metamask_chain_id: getString(value.metamask_chain_id),
    metamask_network: getString(value.metamask_network),
    metamask_eth_balance: normalizeNumberish(value.metamask_eth_balance),
    metamask_eur_balance: normalizeNumberish(value.metamask_eur_balance),
    metamask_last_synced_at: getString(value.metamask_last_synced_at),
    execution_budget_eur: Math.max(
      0,
      normalizeNumberish(value.execution_budget_eur, 0) ?? 0
    ),
  };
}

async function readProfileResponse(response: Response): Promise<SettingsProfile> {
  const payload = (await response.json().catch(() => null)) as unknown;
  if (!isRecord(payload)) {
    return getSettingsProfile(null);
  }

  return getSettingsProfile(payload.profile);
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const payload = (await response.json().catch(() => null)) as unknown;
  if (isRecord(payload) && typeof payload.error === "string" && payload.error.trim()) {
    return payload.error;
  }

  return fallback;
}

function formatEth(value: number | null) {
  if (value === null) return "-";
  return `${value.toFixed(6)} ETH`;
}

function formatEur(value: number | null) {
  if (value === null) return "-";
  return new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 2,
  }).format(value);
}

function isMetaMaskUserRejectedError(error: unknown) {
  if (!error || typeof error !== "object") {
    return false;
  }

  const metaMaskError = error as {
    code?: unknown;
    message?: unknown;
    data?: { cause?: unknown };
  };

  return (
    metaMaskError.code === 4001 ||
    metaMaskError.data?.cause === "rejectAllApprovals" ||
    (typeof metaMaskError.message === "string" &&
      metaMaskError.message.toLowerCase().includes("user rejected the request"))
  );
}

function getNetworkName(chainId: string) {
  if (!chainId) return "Unknown";
  return KNOWN_NETWORKS[chainId.toLowerCase()] || chainId;
}

async function fetchEthPriceInEur() {
  const response = await fetch(
    "https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=eur"
  );
  if (!response.ok) {
    throw new Error("Unable to fetch ETH to EUR price.");
  }

  const payload = (await response.json().catch(() => null)) as unknown;
  const ethereum = isRecord(payload) && isRecord(payload.ethereum) ? payload.ethereum : null;

  const eur = ethereum?.eur;
  if (typeof eur !== "number" || !Number.isFinite(eur) || eur <= 0) {
    throw new Error("Invalid ETH to EUR price response.");
  }

  return eur;
}

async function getWalletSnapshot(provider: EthereumProvider, requestedAddress?: string) {
  let address = requestedAddress?.trim() || "";
  if (!address) {
    const accounts = (await provider.request({
      method: "eth_accounts",
    })) as unknown;

    if (!Array.isArray(accounts) || accounts.length === 0 || typeof accounts[0] !== "string") {
      return null;
    }

    address = accounts[0];
  }

  const [balanceHex, chainId, ethPriceEur] = await Promise.all([
    provider.request({ method: "eth_getBalance", params: [address, "latest"] }),
    provider.request({ method: "eth_chainId" }),
    fetchEthPriceInEur(),
  ]);

  if (typeof balanceHex !== "string" || typeof chainId !== "string") {
    throw new Error("Unexpected wallet data response from MetaMask.");
  }

  const wei = BigInt(balanceHex);
  const ethBalance = Number(wei) / 1e18;
  const eurBalance = ethBalance * ethPriceEur;

  return {
    address,
    chainId,
    networkName: getNetworkName(chainId),
    ethBalance,
    eurBalance,
  };
}

function SettingsPageContent() {
  const { t } = useI18n();
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [profile, setProfile] = useState<SettingsProfile>(() => ({
    ...defaultProfile,
    skills: [],
    project_links: [],
  }));
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingInstructions, setSavingInstructions] = useState(false);
  const [connectingWallet, setConnectingWallet] = useState(false);
  const [refreshingWallet, setRefreshingWallet] = useState(false);
  const [activeTab, setActiveTab] = useState("profile");
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const connect = searchParams.get("connect");
  const initialConnection = connect === "gmail" || connect === "youtube" ? connect : undefined;
  const hasPasswordProvider = Boolean(
    user?.providerData.some((provider) => provider.providerId === "password")
  );
  const hasGoogleProvider = Boolean(
    user?.providerData.some((provider) => provider.providerId === "google.com")
  );
  const activePlanDef = getPlanDefinition(profile.plan);
  const activePlanLabel = activePlanDef.name;
  const isPaidPlan = hasProAccess(profile.plan);
  const authProviderLabel = [
    hasGoogleProvider ? "Google" : null,
    hasPasswordProvider ? "Password" : null,
  ]
    .filter(Boolean)
    .join(" + ") || "Provider pending";
  const displayProfileName =
    normalizeRearvyDisplayText(profile.full_name) || profile.username || "Needs details";
  const settingsHighlights = [
    {
      label: "Profile",
      value: displayProfileName,
      helper: email || "Account email pending",
      icon: User,
    },
    {
      label: "Plan",
      value: activePlanLabel,
      helper: UNSUBSCRIBED_CREDITS_LABEL,
      icon: Coins,
    },
    {
      label: "Security",
      value: authProviderLabel,
      helper: profile.metamask_address ? "Wallet option saved" : "Wallet option not set",
      icon: ShieldCheck,
    },
  ];

  useEffect(() => {
    async function loadData() {
      if (!user) return;
      setLoading(true);
      try {
        const token = await user.getIdToken();
        setEmail(user.email || "");

        const response = await fetch("/api/dashboard/profile", {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (!response.ok) {
          throw new Error(await readErrorMessage(response, "Failed to fetch profile"));
        }

        const profile = await readProfileResponse(response);
        setProfile(profile);

      } catch (error) {
        log.error("Error loading profile:", error);
        toast.error(getErrorMessage(error, "Failed to load profile"));
      } finally {
        setLoading(false);
      }
    }
    if (user) {
      loadData();
    }
  }, [user]);

  useEffect(() => {
    if (loading) {
      return;
    }

    if (typeof window === "undefined" || window.location.hash !== "#plan") {
      return;
    }

    document.getElementById("plan")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, [loading]);

  // `/settings?tab=apikeys` opens the dedicated API key management tab. The
  // resolver also keeps old `developer` bookmarks pointed at the key manager.
  //
  // A search param rather than a hash: Next's client-side navigation uses
  // history.pushState, which never fires `hashchange`, so a hash would be
  // missed when the user is already on /settings.
  useEffect(() => {
    if (loading) {
      return;
    }

    const deepLinkedTab = resolveSettingsDeepLink(requestedTab);
    if (deepLinkedTab) {
      setActiveTab(deepLinkedTab);
    }
  }, [loading, requestedTab]);

  async function refreshMetaMaskWallet(options?: { requestedAddress?: string }) {
    if (typeof window === "undefined" || !window.ethereum) {
      toast.error("MetaMask is not installed in this browser.");
      return;
    }

    setRefreshingWallet(true);
    try {
      const snapshot = await getWalletSnapshot(window.ethereum, options?.requestedAddress);

      if (!snapshot) {
        setProfile((prev) => ({
          ...prev,
          metamask_address: "",
          metamask_chain_id: "",
          metamask_network: "",
          metamask_eth_balance: null,
          metamask_eur_balance: null,
          metamask_last_synced_at: "",
        }));
        toast.message("No MetaMask account is connected right now.");
        return;
      }

      setProfile((prev) => ({
        ...prev,
        metamask_address: snapshot.address,
        metamask_chain_id: snapshot.chainId,
        metamask_network: snapshot.networkName,
        metamask_eth_balance: snapshot.ethBalance,
        metamask_eur_balance: snapshot.eurBalance,
        metamask_last_synced_at: new Date().toISOString(),
      }));
      toast.success("MetaMask wallet data refreshed.");
    } catch (error) {
      log.error("Error refreshing MetaMask wallet:", error);
      toast.error(getErrorMessage(error, "Failed to refresh wallet."));
    } finally {
      setRefreshingWallet(false);
    }
  }

  async function handleConnectMetaMask() {
    if (typeof window === "undefined" || !window.ethereum) {
      toast.error("MetaMask is not installed. Please install the extension first.");
      return;
    }

    setConnectingWallet(true);
    try {
      const accounts = (await window.ethereum.request({
        method: "eth_requestAccounts",
      })) as unknown;

      if (!Array.isArray(accounts) || accounts.length === 0 || typeof accounts[0] !== "string") {
        throw new Error("No wallet account was returned by MetaMask.");
      }

      await refreshMetaMaskWallet({ requestedAddress: accounts[0] });
      toast.success("MetaMask connected. Save settings to keep this transaction option.");
    } catch (error) {
      if (isMetaMaskUserRejectedError(error)) {
        toast.message("MetaMask connection canceled.");
        return;
      }

      log.error("Error connecting MetaMask:", error);
      toast.error(getErrorMessage(error, "Failed to connect MetaMask."));
    } finally {
      setConnectingWallet(false);
    }
  }

  function disconnectMetaMaskWallet() {
    setProfile((prev) => ({
      ...prev,
      metamask_address: "",
      metamask_chain_id: "",
      metamask_network: "",
      metamask_eth_balance: null,
      metamask_eur_balance: null,
      metamask_last_synced_at: "",
      execution_budget_eur: 0,
    }));
    toast.message("MetaMask transaction option cleared. Save settings to persist this change.");
  }

  useEffect(() => {
    if (typeof window === "undefined" || !window.ethereum) {
      return;
    }

    const provider = window.ethereum;
    const handleAccountsChanged = (...args: unknown[]) => {
      const firstArg = args[0];
      const firstAccount =
        Array.isArray(firstArg) && typeof firstArg[0] === "string"
          ? firstArg[0]
          : undefined;
      void refreshMetaMaskWallet({ requestedAddress: firstAccount });
    };

    const handleChainChanged = () => {
      void refreshMetaMaskWallet();
    };

    provider.on?.("accountsChanged", handleAccountsChanged);
    provider.on?.("chainChanged", handleChainChanged);

    return () => {
      provider.removeListener?.("accountsChanged", handleAccountsChanged);
      provider.removeListener?.("chainChanged", handleChainChanged);
    };
  }, []);

  async function handleSaveInstructions() {
    if (!user) return;
    setSavingInstructions(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/dashboard/profile", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        // Only this field is sent, so the rest of the profile is left untouched.
        body: JSON.stringify({ custom_instructions: profile.custom_instructions }),
      });
      if (!response.ok) {
        throw new Error(await readErrorMessage(response, "Failed to save instructions"));
      }
      toast.success("Custom instructions saved");
    } catch (error) {
      log.error("Error saving custom instructions:", error);
      toast.error(getErrorMessage(error, "Failed to save instructions"));
    } finally {
      setSavingInstructions(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSaving(true);

    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/dashboard/profile", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          metamask_address: profile.metamask_address || null,
          metamask_chain_id: profile.metamask_chain_id || null,
          metamask_network: profile.metamask_network || null,
          metamask_eth_balance: profile.metamask_eth_balance,
          metamask_eur_balance: profile.metamask_eur_balance,
          metamask_last_synced_at: profile.metamask_last_synced_at || null,
          execution_budget_eur: Math.max(
            0,
            normalizeNumberish(profile.execution_budget_eur, 0) ?? 0
          ),
        }),
      });

      if (!response.ok) {
        throw new Error(await readErrorMessage(response, "Failed to save profile"));
      }
      toast.success("Wallet settings saved");
    } catch (error) {
      log.error("Error saving profile:", error);
      toast.error(getErrorMessage(error, "Failed to save changes"));
    } finally {
      setSaving(false);
    }
  }

  if (authLoading || loading) {
    return (
      <div className="flex h-[400px] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!user) {
    router.push("/login");
    return null;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8 pb-16 pt-4">
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full space-y-6">
        <TabsList className="flex h-auto w-full gap-1 rounded-none border-0 border-b border-border/60 bg-transparent p-0 shadow-none dark:border-white/[0.08]">
          <TabsTrigger
            value="profile"
            className={settingsTabTriggerClass}
          >
            <User className="mr-2 h-4 w-4" />
            {t("Profile")}
          </TabsTrigger>
          <TabsTrigger value="accounts" className={settingsTabTriggerClass}>
            <Plug className="mr-2 h-4 w-4" />
            {t("Accounts")}
          </TabsTrigger>
          <TabsTrigger value="knowledge" className={settingsTabTriggerClass}>
            <BookOpen className="mr-2 h-4 w-4" />
            {t("Knowledge")}
          </TabsTrigger>
          <TabsTrigger value="apikeys" className={settingsTabTriggerClass}>
            <KeyRound className="mr-2 h-4 w-4" />
            {t("API keys")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="profile" className="space-y-6 outline-none">
          <LanguagePicker />
          <form onSubmit={handleSave} className="space-y-6">
            <Card id="plan" className={cn(settingsProfileCardClass, "scroll-mt-24")}>

              <CardContent className="space-y-4 p-0">
                <div className="relative overflow-hidden rounded-xl border border-emerald-200/40 bg-background/60 p-5 dark:border-emerald-200/15 dark:bg-white/[0.02]">
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,rgba(52,211,153,0.1),transparent_44%)]"
                  />
                  <div className="mb-4 flex items-start justify-between gap-4">
                    <div className="relative">
                      <div className="flex items-center gap-2">
                        <span className="text-lg font-semibold">{activePlanDef.name}</span>
                        {isPaidPlan && (
                          <span className="rounded-[8px] bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-300">
                            Active Plan
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {activePlanDef.description}
                      </p>
                    </div>
                  </div>

                  <div className="relative space-y-2">
                    {activePlanDef.features.map((feature) => (
                      <div
                        key={feature}
                        className="flex items-center gap-2 text-sm text-muted-foreground"
                      >
                        <Check className="h-4 w-4 text-primary" />
                        <span>{feature}</span>
                      </div>
                    ))}
                  </div>
                </div>

              </CardContent>
            </Card>

            <div className="flex justify-end">
              <Button type="submit" size="lg" disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save all changes
              </Button>
            </div>
          </form>

          <SettingsPanel
            icon={User}
            eyebrow="Personalization"
            title="Custom instructions"
            description="Standing guidance Rearvy follows in every chat: tone, length, language, or how you like work done. It never overrides safety or approval rules."
            tone="neutral"
          >
            <div className="space-y-3">
              <Label htmlFor="custom-instructions" className="sr-only">
                Custom instructions
              </Label>
              <Textarea
                id="custom-instructions"
                value={profile.custom_instructions}
                maxLength={2000}
                rows={5}
                placeholder="e.g. Keep answers short. Reply in British English. Always show prices in EUR."
                onChange={(event) =>
                  setProfile((current) => ({ ...current, custom_instructions: event.target.value }))
                }
              />
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  {profile.custom_instructions.length}/2000
                </span>
                <Button type="button" onClick={handleSaveInstructions} disabled={savingInstructions}>
                  {savingInstructions && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save instructions
                </Button>
              </div>
            </div>
          </SettingsPanel>

          <SettingsPanel
            icon={User}
            eyebrow="This device"
            title="Install and phone features"
            description="Install Rearvy like an app, share links to it from other apps, and see which phone features work here."
            tone="neutral"
          >
            <DeviceCard />
          </SettingsPanel>

          <SettingsPanel
            icon={Trash2}
            eyebrow="Danger zone"
            title="Delete account data"
            description="Permanent deletion is intentionally routed to a dedicated confirmation page with explicit typed consent."
            tone="rose"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm leading-5 text-muted-foreground">
                Permanently remove your account data, integrations, profile, and chat history.
              </p>
              <Button asChild variant="outline" className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive">
                <Link href="/data-delete">Open data deletion</Link>
              </Button>
            </div>
          </SettingsPanel>
        </TabsContent>

        <TabsContent value="accounts" className="space-y-6 outline-none">
          <SettingsPanel
            icon={Plug}
            eyebrow="Accounts"
            title="Accounts Rearvy can use"
            description="Connected services, the logins in your encrypted vault, and API keys. Rearvy asks before it signs in anywhere new, and passwords are never shown to the model."
            tone="neutral"
          >
            <AccountsPanel
              initialConnection={initialConnection}
              onOpenApiKeys={() => setActiveTab(API_KEYS_SETTINGS_TAB)}
            />
          </SettingsPanel>
        </TabsContent>

        <TabsContent value="knowledge" className="space-y-6 outline-none">
          <SettingsPanel
            icon={BookOpen}
            eyebrow="Knowledge"
            title="What Rearvy knows"
            description="The documents Rearvy uses to answer. Choose who each company document is shared with, or delete it: Rearvy stops using it right away."
            tone="neutral"
          >
            <KnowledgePanel />
          </SettingsPanel>
        </TabsContent>

        <TabsContent value="apikeys" className="space-y-6 outline-none">
          <SettingsPanel
            icon={KeyRound}
            eyebrow="Rearvy API"
            title="API keys"
            description="One Rearvy API key for chat, streaming, vision, embeddings, images, tenant-scoped knowledge, safe tools, and approval-gated automations. Includes $5 of API credit every day, then pay-as-you-go top-ups."
            tone="emerald"
          >
            <DeveloperApiKeysPanel />
          </SettingsPanel>
        </TabsContent>
      </Tabs>
    </div>
  );
}

export default function SettingsPage() {
  // `useSearchParams` needs a Suspense boundary; the page itself renders its own
  // loading state once mounted, so an empty fallback is enough here.
  return (
    <Suspense fallback={null}>
      <SettingsPageContent />
    </Suspense>
  );
}
