"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  AppWindow,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ClipboardCopy,
  ClipboardPaste,
  Clock,
  Globe,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Store,
  Tag,
  Trash2,
  Wand2,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";

import { useAuth } from "@/components/auth-provider";
import { ServiceLogo } from "@/components/services/service-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  formatAccessPolicy,
  formatListingPrice,
  type PublicBusinessListing,
} from "@/lib/business-listings/listing-registry";
import {
  buildServiceSetupDraft,
  deriveListingPricingFromService,
  generateServiceGuide,
  parseServiceDefinitionJson,
  parseServiceSetupResult,
  serializeServiceDefinition,
} from "@/lib/business-listings/setup-import";
import {
  evaluateServiceDefinitionReadiness,
  formatServiceAllowance,
  formatServiceCost,
  formatServicePlanPrice,
  formatServiceRestriction,
  SERVICE_ACCESS_LABELS,
  type ServiceDefinition,
} from "@/lib/business-listings/setup-package";
import { buildServiceSetupPrompt } from "@/lib/business-listings/setup-prompt";
import type {
  BusinessListingBillingPeriod,
  BusinessListingKind,
  BusinessListingPricingModel,
  BusinessListingStatus,
} from "@/lib/firebase/schema";
import { cn } from "@/lib/utils";

const KIND_OPTIONS: { value: BusinessListingKind; label: string }[] = [
  { value: "app", label: "App" },
  { value: "webapp", label: "Web app" },
  { value: "website", label: "Website" },
  { value: "tool", label: "Tool" },
  { value: "service", label: "Service" },
];

const PRICING_OPTIONS: { value: BusinessListingPricingModel; label: string }[] = [
  { value: "free", label: "Totally free" },
  { value: "freemium", label: "Freemium" },
  { value: "paid", label: "Paid (one-off)" },
  { value: "subscription", label: "Subscription" },
];

const BILLING_OPTIONS: { value: BusinessListingBillingPeriod; label: string }[] = [
  { value: "monthly", label: "Every month" },
  { value: "yearly", label: "Every year" },
  { value: "one_time", label: "One time" },
];

const CURRENCY_OPTIONS = ["USD", "EUR", "GBP", "INR", "AED", "CAD", "AUD"];

const KIND_ICON: Record<BusinessListingKind, typeof AppWindow> = {
  app: AppWindow,
  webapp: Globe,
  website: Globe,
  tool: Wrench,
  service: Store,
};

const STATUS_STYLE: Record<BusinessListingStatus, string> = {
  draft: "border-white/15 bg-white/[0.06] text-white/70",
  unlisted: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  submitted: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  published: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  rejected: "border-rose-500/30 bg-rose-500/10 text-rose-300",
};

interface ListingFormState {
  name: string;
  kind: BusinessListingKind;
  url: string;
  category: string;
  description: string;
  pricingModel: BusinessListingPricingModel;
  priceAmount: string;
  priceCurrency: string;
  priceNote: string;
  billingPeriod: BusinessListingBillingPeriod | "";
  includedCredits: string;
  rateLimitPerMinute: string;
  rateLimitPerDay: string;
  /** Off for an offering Rearvy only lists and never calls. */
  callable: boolean;
  endpointUrl: string;
  authHeader: string;
  authScheme: string;
  apiKey: string;
  /** A key is already stored server-side; the value itself never comes back. */
  hasStoredKey: boolean;
  /** True once the operator intends to replace or remove the stored key. */
  apiKeyTouched: boolean;
  agentPrompt: string;
  guide: string;
  /** A service imported from a setup package; null for a plain listing. */
  service: ServiceDefinition | null;
  /** The owner's editable copy of the definition. Never contains secrets. */
  serviceJson: string;
  serviceImportedAt: string | null;
  /** Same keep / replace rule as the API key. */
  signingSecret: string;
  hasStoredSigningSecret: boolean;
  signingSecretTouched: boolean;
}

/** Used when the owner leaves the category blank; they can change it under More options. */
const DEFAULT_CATEGORY = "General";

const EMPTY_FORM: ListingFormState = {
  name: "",
  kind: "app",
  url: "",
  category: "",
  description: "",
  pricingModel: "free",
  priceAmount: "",
  priceCurrency: "USD",
  priceNote: "",
  billingPeriod: "",
  includedCredits: "",
  rateLimitPerMinute: "",
  rateLimitPerDay: "",
  callable: false,
  endpointUrl: "",
  authHeader: "Authorization",
  authScheme: "Bearer",
  apiKey: "",
  hasStoredKey: false,
  apiKeyTouched: false,
  agentPrompt: "",
  guide: "",
  service: null,
  serviceJson: "",
  serviceImportedAt: null,
  signingSecret: "",
  hasStoredSigningSecret: false,
  signingSecretTouched: false,
};

const FIELD_CLASS =
  "h-11 w-full rounded-lg border border-white/10 bg-[#151832]/65 px-3 text-sm font-normal text-white outline-none transition placeholder:text-white/65 focus:border-white/60 focus:ring-2 focus:ring-[#b9a7ff]/35";

const TEXTAREA_CLASS =
  "w-full resize-y rounded-lg border border-white/10 bg-[#151832]/65 px-3 py-3 text-sm font-normal leading-6 text-white outline-none transition placeholder:text-white/65 focus:border-white/60 focus:ring-2 focus:ring-[#b9a7ff]/35";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readError(payload: unknown, fallback: string) {
  if (!isRecord(payload)) return fallback;
  const details = Array.isArray(payload.details)
    ? payload.details.filter((detail): detail is string => typeof detail === "string")
    : [];
  if (details.length > 0) return details[0];
  return typeof payload.error === "string" ? payload.error : fallback;
}

/** Empty string for a field the business left blank, not 0. */
function optionalNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function numberField(value: number | null | undefined) {
  return typeof value === "number" ? String(value) : "";
}

function toFormState(listing: PublicBusinessListing): ListingFormState {
  return {
    name: listing.name,
    kind: listing.kind,
    url: listing.url,
    category: listing.category,
    description: listing.description,
    pricingModel: listing.pricing_model,
    priceAmount: numberField(listing.price_amount),
    priceCurrency: listing.price_currency ?? "USD",
    priceNote: listing.price_note ?? "",
    billingPeriod: listing.access_policy?.billing_period ?? "",
    includedCredits: numberField(listing.access_policy?.included_credits),
    rateLimitPerMinute: numberField(listing.access_policy?.rate_limit_per_minute),
    rateLimitPerDay: numberField(listing.access_policy?.rate_limit_per_day),
    callable: Boolean(listing.integration),
    endpointUrl: listing.integration?.endpoint_url ?? "",
    authHeader: listing.integration?.auth_header ?? "Authorization",
    authScheme: listing.integration ? listing.integration.auth_scheme ?? "" : "Bearer",
    apiKey: "",
    hasStoredKey: Boolean(listing.integration?.has_api_key),
    apiKeyTouched: false,
    agentPrompt: listing.integration?.agent_prompt ?? "",
    guide: listing.integration?.guide ?? "",
    service: listing.service?.definition ?? null,
    serviceJson: listing.service?.definition ? serializeServiceDefinition(listing.service.definition) : "",
    serviceImportedAt: listing.service?.imported_at ?? null,
    signingSecret: "",
    hasStoredSigningSecret: Boolean(listing.integration?.has_signing_secret),
    signingSecretTouched: false,
  };
}

const SECONDARY_BUTTON_CLASS =
  "h-9 rounded-lg border border-white/15 bg-transparent px-3 text-xs font-semibold text-white/80 hover:bg-white/[0.06] hover:text-white disabled:opacity-50";

type ServiceReadinessView = NonNullable<PublicBusinessListing["service"]>;

/** One word for where a service stands, shown beside its listing. */
function serviceStateBadge(service: ServiceReadinessView) {
  if (service.health && service.health.status !== "ok") {
    return { label: "Paused", className: "border-rose-500/30 bg-rose-500/10 text-rose-300" };
  }
  if (service.connection_check?.status === "failed") {
    return { label: "Check failed", className: "border-rose-500/30 bg-rose-500/10 text-rose-300" };
  }
  if (service.readiness.ready) {
    return { label: "Ready", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300" };
  }
  if (!service.connection_check) {
    return { label: "Check needed", className: "border-amber-500/30 bg-amber-500/10 text-amber-300" };
  }
  return { label: "Not ready", className: "border-amber-500/30 bg-amber-500/10 text-amber-300" };
}

/**
 * A listing can be saved as a catalogue entry before its owner connects it.
 *
 * To make it callable, the business hands over one endpoint and one API key,
 * writes a prompt telling the agent when to call it and a guide describing
 * what comes back, and sets its own commercial terms. Rearvy then assigns
 * matching requests to that endpoint and returns whatever the business's tools
 * answer with. The manifest, adapter, and OAuth path still exists under
 * Advanced Connector for integrations that need typed capability contracts.
 */
export function BusinessListingsPanel() {
  const { user } = useAuth();
  const { confirm, confirmDialog } = useConfirm();
  const [listings, setListings] = useState<PublicBusinessListing[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ListingFormState>(EMPTY_FORM);
  const [showAdvancedAuth, setShowAdvancedAuth] = useState(false);
  const [showUsageLimits, setShowUsageLimits] = useState(false);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [isPrefilling, setIsPrefilling] = useState(false);
  const [isAutoConnecting, setIsAutoConnecting] = useState(false);
  const [autoConnectNote, setAutoConnectNote] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ verdict: string; message: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [isPasteOpen, setIsPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [pasteErrors, setPasteErrors] = useState<string[]>([]);
  const [serviceJsonErrors, setServiceJsonErrors] = useState<string[]>([]);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  /** Shown when the browser will not let the page write to the clipboard. */
  const [promptFallback, setPromptFallback] = useState<string | null>(null);

  // A service's price comes from its plans, so the manual price fields hide.
  const requiresPrice = !form.service && form.pricingModel !== "free";

  const serviceReadiness = useMemo(
    () => (form.service ? evaluateServiceDefinitionReadiness(form.service) : []),
    [form.service]
  );
  const servicePricePreview = useMemo(() => {
    if (!form.service) return null;
    const derived = deriveListingPricingFromService(form.service);
    return formatListingPrice({
      pricing_model: derived.pricingModel,
      price_amount: derived.priceAmount,
      price_currency: derived.priceCurrency,
      price_note: derived.priceNote,
      access_policy: {
        billing_period: derived.billingPeriod,
        included_credits: null,
        rate_limit_per_minute: null,
        rate_limit_per_day: null,
      },
    });
  }, [form.service]);

  const loadListings = useCallback(async () => {
    if (!user) {
      setIsLoading(false);
      return;
    }
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/business/listings", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });
      const payload: unknown = await response.json();
      if (!response.ok) throw new Error(readError(payload, "Unable to load your listings."));
      const next = isRecord(payload) && Array.isArray(payload.listings) ? payload.listings : [];
      setListings(next as PublicBusinessListing[]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to load your listings.");
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadListings();
  }, [loadListings]);

  const summary = useMemo(() => {
    const free = listings.filter((listing) => listing.pricing_model === "free").length;
    return {
      total: listings.length,
      free,
      paid: listings.length - free,
      connected: listings.filter((listing) => Boolean(listing.integration)).length,
    };
  }, [listings]);

  function resetServiceImport() {
    setIsPasteOpen(false);
    setPasteText("");
    setPasteErrors([]);
    setServiceJsonErrors([]);
    setPromptFallback(null);
  }

  function openCreateForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setShowAdvancedAuth(false);
    setShowUsageLimits(false);
    setShowMoreOptions(false);
    resetServiceImport();
    setIsFormOpen(true);
  }

  function openEditForm(listing: PublicBusinessListing) {
    setEditingId(listing.id);
    setForm(toFormState(listing));
    resetServiceImport();
    setShowAdvancedAuth(
      Boolean(
        listing.integration &&
          (listing.integration.auth_header !== "Authorization" ||
            listing.integration.auth_scheme !== "Bearer")
      )
    );
    setShowUsageLimits(
      Boolean(
        listing.access_policy?.included_credits ||
          listing.access_policy?.rate_limit_per_minute ||
          listing.access_policy?.rate_limit_per_day
      )
    );
    // A listing that is already connected opens with its connection in view.
    setShowMoreOptions(Boolean(listing.integration));
    setIsFormOpen(true);
  }

  function closeForm() {
    setIsFormOpen(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
    resetServiceImport();
  }

  async function handleCopySetupPrompt() {
    const prompt = buildServiceSetupPrompt({
      dashboardUrl: `${window.location.origin}/business/dashboard`,
    });
    try {
      // Some browsers refuse clipboard writes, and some leave the request
      // hanging; either way the owner must still be able to get the prompt.
      await Promise.race([
        copyTextToClipboard(prompt),
        new Promise((_, reject) =>
          window.setTimeout(() => reject(new Error("Copying did not finish.")), 4_000)
        ),
      ]);
      setPromptFallback(null);
      toast.success("Setup prompt copied. Run it with your coding AI inside your service's codebase.");
    } catch {
      setPromptFallback(prompt);
      toast.message("Your browser did not allow copying. Select the prompt below and copy it.");
    }
  }

  function handleImportSetupResult() {
    const parsed = parseServiceSetupResult(pasteText);
    if (!parsed.ok) {
      setPasteErrors(parsed.errors);
      return;
    }

    const draft = buildServiceSetupDraft(parsed.pkg);
    setForm((current) => ({
      ...current,
      name: draft.listing.name,
      kind: draft.listing.kind,
      url: draft.listing.url,
      category: draft.listing.category,
      description: draft.listing.description,
      callable: true,
      endpointUrl: draft.connection.endpointUrl,
      authHeader: draft.connection.authHeader,
      authScheme: draft.connection.authScheme ?? "",
      apiKey: draft.credentials.apiKey,
      apiKeyTouched: true,
      signingSecret: draft.credentials.signingSecret,
      signingSecretTouched: true,
      agentPrompt: draft.agentPrompt,
      guide: draft.guide,
      service: draft.definition,
      serviceJson: serializeServiceDefinition(draft.definition),
      serviceImportedAt: new Date().toISOString(),
    }));
    setShowAdvancedAuth(
      draft.connection.authHeader !== "Authorization" || draft.connection.authScheme !== "Bearer"
    );
    setShowMoreOptions(true);
    // The pasted text held live credentials; keep it no longer than needed.
    resetServiceImport();

    const tools = draft.definition.tools.length;
    const plans = draft.definition.plans.length;
    toast.success(
      `Imported ${tools} ${tools === 1 ? "tool" : "tools"} and ${plans} ${plans === 1 ? "plan" : "plans"}. Review the draft, then save it.`
    );
  }

  function handleServiceJsonChange(text: string) {
    const parsed = parseServiceDefinitionJson(text);
    setForm((current) => {
      if (!parsed.ok) return { ...current, serviceJson: text };
      // Keep the public guide in step with the contract unless the owner
      // has rewritten it by hand.
      const guideWasGenerated =
        current.service !== null && current.guide === generateServiceGuide(current.service);
      return {
        ...current,
        serviceJson: text,
        service: parsed.definition,
        guide: guideWasGenerated ? generateServiceGuide(parsed.definition) : current.guide,
      };
    });
    setServiceJsonErrors(parsed.ok ? [] : parsed.errors);
  }

  function handleRemoveService() {
    setForm((current) => ({
      ...current,
      service: null,
      serviceJson: "",
      serviceImportedAt: null,
      signingSecret: "",
      signingSecretTouched: false,
    }));
    setServiceJsonErrors([]);
  }

  async function runConnectionCheck(listing: Pick<PublicBusinessListing, "id" | "name">) {
    if (!user) return;
    setCheckingId(listing.id);
    try {
      const token = await user.getIdToken();
      const response = await fetch(`/api/business/listings/${listing.id}/connection-check`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const payload: unknown = await response.json();
      if (!response.ok) throw new Error(readError(payload, "Unable to check the connection."));

      const check = isRecord(payload) && isRecord(payload.check) ? payload.check : null;
      if (check?.status === "passed") {
        toast.success(`${listing.name} passed the connection check.`);
      } else {
        toast.error(`${listing.name} did not pass the connection check. The problems are listed under it.`);
      }
      await loadListings();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to check the connection.");
    } finally {
      setCheckingId(null);
    }
  }

  function buildPayload() {
    const priced = form.pricingModel !== "free";
    const amount = Number.parseFloat(form.priceAmount);

    return {
      name: form.name,
      kind: form.kind,
      url: form.url,
      category: form.category.trim() || DEFAULT_CATEGORY,
      description: form.description,
      pricingModel: form.pricingModel,
      priceAmount: priced && Number.isFinite(amount) ? amount : null,
      priceCurrency: priced ? form.priceCurrency : null,
      priceNote: priced && form.priceNote.trim() ? form.priceNote.trim() : null,
      accessPolicy: {
        billingPeriod: priced && form.billingPeriod ? form.billingPeriod : null,
        includedCredits: optionalNumber(form.includedCredits),
        rateLimitPerMinute: optionalNumber(form.rateLimitPerMinute),
        rateLimitPerDay: optionalNumber(form.rateLimitPerDay),
      },
      integration: form.callable || form.service
        ? {
            endpointUrl: form.endpointUrl,
            authHeader: form.authHeader.trim() || "Authorization",
            authScheme: form.authScheme.trim() ? form.authScheme.trim() : null,
            // Omitted entirely unless the operator meant to change it, so an
            // edit to the guide never wipes a stored key.
            ...(form.apiKeyTouched ? { apiKey: form.apiKey } : {}),
            ...(form.service && form.signingSecretTouched ? { signingSecret: form.signingSecret } : {}),
            agentPrompt: form.agentPrompt,
            guide: form.guide,
          }
        : null,
      service: form.service
        ? {
            definition: form.service,
            ...(form.serviceImportedAt ? { importedAt: form.serviceImportedAt } : {}),
          }
        : null,
    };
  }

  /** Fills a blank name and description from the website's own title and summary. */
  async function prefillFromWebsite() {
    if (!user || isPrefilling || (form.name.trim() && form.description.trim())) return;
    const url = form.url.trim();
    if (!/^https?:\/\/\S+\.\S+/i.test(url)) return;
    setIsPrefilling(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/business/listings/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ url }),
      });
      if (!response.ok) return;
      const preview = (await response.json().catch(() => null)) as {
        name?: string | null;
        description?: string | null;
      } | null;
      setForm((current) => ({
        ...current,
        name: current.name.trim() ? current.name : (preview?.name ?? "").slice(0, 80),
        description: current.description.trim()
          ? current.description
          : (preview?.description ?? "").slice(0, 1200),
      }));
    } catch {
      // Prefill is a convenience; the owner can type the details.
    } finally {
      setIsPrefilling(false);
    }
  }

  /**
   * One-click connect: finds the site's published API description and fills the
   * endpoint, auth style and agent instructions. The key stays in this form.
   */
  async function handleAutoConnect() {
    if (!user || isAutoConnecting) return;
    const url = form.url.trim();
    if (!/^https?:\/\/\S+\.\S+/i.test(url)) {
      toast.error("Enter your website address first.");
      return;
    }
    setIsAutoConnecting(true);
    setAutoConnectNote(null);
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/business/listings/auto-connect", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ url, apiUrl: form.endpointUrl.trim() || undefined, name: form.name }),
      });
      const payload = (await response.json().catch(() => null)) as unknown;
      if (!response.ok || !isRecord(payload) || !isRecord(payload.draft)) {
        toast.error(readError(payload, "Could not connect automatically."));
        return;
      }
      const draft = payload.draft as {
        specFound: boolean;
        endpointUrl: string;
        authHeader: string;
        authScheme: string;
        operationCount: number;
        agentPrompt: string;
        guide: string;
      };
      setForm((current) => ({
        ...current,
        callable: true,
        endpointUrl: draft.endpointUrl,
        authHeader: draft.authHeader,
        authScheme: draft.authScheme,
        agentPrompt: current.agentPrompt.trim() ? current.agentPrompt : draft.agentPrompt,
        guide: current.guide.trim() ? current.guide : draft.guide,
      }));
      setAutoConnectNote(
        draft.specFound
          ? `Found your API (${draft.operationCount} operation${draft.operationCount === 1 ? "" : "s"}). Add your API key and save.`
          : "No API description found, so Rearvy used your site address. Check the endpoint under More options, then save."
      );
    } catch {
      toast.error("Could not connect automatically.");
    } finally {
      setIsAutoConnecting(false);
    }
  }

  /** Tries the key against the endpoint before anything is saved. */
  async function handleTestConnection() {
    if (!user || isTesting) return;
    if (!form.endpointUrl.trim() || !form.apiKey.trim()) {
      toast.error("Click Connect and enter your API key first.");
      return;
    }
    setIsTesting(true);
    setTestResult(null);
    try {
      const token = await user.getIdToken();
      const response = await fetch("/api/business/listings/test-connection", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          endpointUrl: form.endpointUrl,
          authHeader: form.authHeader,
          authScheme: form.authScheme,
          apiKey: form.apiKey,
        }),
      });
      const payload = (await response.json().catch(() => null)) as unknown;
      if (!response.ok || !isRecord(payload)) {
        toast.error(readError(payload, "Could not test the connection."));
        return;
      }
      setTestResult({ verdict: String(payload.verdict ?? "error"), message: String(payload.message ?? "") });
    } catch {
      toast.error("Could not test the connection.");
    } finally {
      setIsTesting(false);
    }
  }

  async function handleSubmitForm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) {
      toast.error("Sign in to manage your listings.");
      return;
    }
    if (serviceJsonErrors.length > 0) {
      toast.error("Fix the service definition before saving.");
      return;
    }

    setIsSaving(true);
    try {
      const token = await user.getIdToken();
      const response = await fetch(
        editingId ? `/api/business/listings/${editingId}` : "/api/business/listings",
        {
          method: editingId ? "PATCH" : "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(buildPayload()),
        }
      );
      const payload: unknown = await response.json();
      if (!response.ok) throw new Error(readError(payload, "Unable to save this listing."));

      toast.success(editingId ? "Listing updated." : "Draft saved.");
      closeForm();
      await loadListings();

      // A service's saved configuration is only trusted once Rearvy has
      // checked it, so the check runs right away when both credentials exist.
      const saved = payload as PublicBusinessListing;
      if (
        saved?.service &&
        saved.integration?.has_api_key &&
        saved.integration.has_signing_secret &&
        !saved.service.connection_check
      ) {
        void runConnectionCheck(saved);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to save this listing.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSubmitForReview(listing: PublicBusinessListing) {
    if (!user) return;
    setActionId(listing.id);
    try {
      const token = await user.getIdToken();
      const response = await fetch(`/api/business/listings/${listing.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: "submit" }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) throw new Error(readError(payload, "Unable to submit this listing."));

      toast.success(`${listing.name} is queued for Rearvy review.`);
      await loadListings();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to submit this listing.");
    } finally {
      setActionId(null);
    }
  }

  async function handleDelete(listing: PublicBusinessListing) {
    if (!user) return;
    const confirmed = await confirm({
      title: `Delete ${listing.name}?`,
      description:
        "The listing and its stored endpoint and API key are removed from your business catalogue. This cannot be undone.",
      confirmLabel: "Delete listing",
      destructive: true,
    });
    if (!confirmed) return;

    setActionId(listing.id);
    try {
      const token = await user.getIdToken();
      const response = await fetch(`/api/business/listings/${listing.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        throw new Error(readError(payload, "Unable to delete this listing."));
      }
      toast.success("Listing deleted.");
      await loadListings();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to delete this listing.");
    } finally {
      setActionId(null);
    }
  }

  return (
    <div className="space-y-6">
      {confirmDialog}

      <section className="rearvy-sky-glass rounded-2xl p-6">
        <div className="flex flex-col gap-4 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/[0.05] text-white/70">
              <Store className="h-5 w-5" aria-hidden />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">Your business listings</h2>
              <p className="text-xs text-white/70">
                Add your apps, websites, tools, and services. Connect the ones Rearvy should call.
              </p>
            </div>
          </div>
          <Button
            onClick={openCreateForm}
            className="shrink-0 rounded-lg bg-white font-semibold text-black shadow-[0_12px_32px_rgba(10,12,40,0.22)] hover:bg-[#eef1ff]"
          >
            <Plus className="mr-2 h-4 w-4" aria-hidden />
            Add listing
          </Button>
        </div>

        <div className="mt-5 rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-white/65">
            How it works
          </p>
          <p className="mt-2 text-xs leading-5 text-white/70">
            Create a draft, then submit it for review. Connected listings can receive requests
            from Rearvy through your endpoint.
          </p>
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: "Listed", value: summary.total },
            { label: "Free", value: summary.free },
            { label: "Paid", value: summary.paid },
            { label: "Callable", value: summary.connected },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3"
            >
              <dt className="text-[11px] uppercase tracking-wider text-white/65">{stat.label}</dt>
              <dd className="mt-1 text-xl font-semibold text-white">{stat.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {isFormOpen && (
        <section className="rearvy-sky-glass rounded-2xl p-6">
          <div className="flex items-center justify-between border-b border-white/10 pb-4">
            <div>
              <h3 className="text-base font-bold text-white">
                {editingId ? "Edit listing" : "New listing"}
              </h3>
              <p className="text-xs text-white/70">
                Your website, a name, and what it does. That&apos;s all you need.
              </p>
            </div>
            <button
              type="button"
              onClick={closeForm}
              className="rounded-lg border border-white/10 p-2 text-white/70 transition hover:border-white/25 hover:text-white"
              aria-label="Close listing form"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>

          <form onSubmit={handleSubmitForm} className="mt-5 space-y-6">
            {/* The essentials. Everything else is under More options. */}
            <fieldset className="space-y-4">
              <label className="block space-y-2 text-xs font-semibold text-white/75">
                Website
                <input
                  value={form.url}
                  onChange={(event) => setForm({ ...form, url: event.target.value })}
                  onBlur={() => void prefillFromWebsite()}
                  placeholder="https://cliping.com"
                  type="url"
                  required
                  className={FIELD_CLASS}
                />
                <span className="block text-[11px] font-normal leading-5 text-white/65">
                  {isPrefilling ? "Reading your website…" : "We fill the name and description from your site. Edit anything."}
                </span>
              </label>
              <label className="block space-y-2 text-xs font-semibold text-white/75">
                Name
                <input
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  placeholder="Cliping Studio"
                  required
                  minLength={2}
                  maxLength={80}
                  className={FIELD_CLASS}
                />
              </label>
              <label className="block space-y-2 text-xs font-semibold text-white/75">
                What it does
                <textarea
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  rows={2}
                  required
                  minLength={20}
                  maxLength={1200}
                  placeholder="Paste a YouTube link and get vertical highlight clips with captions, ready to schedule across channels."
                  className={TEXTAREA_CLASS}
                />
              </label>
            </fieldset>

            {/* Easiest path: a site address and a key are all Rearvy needs. */}
            {!form.service && (
              <fieldset className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-4">
                <legend className="flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-white/65">
                  <Wand2 className="h-3.5 w-3.5" aria-hidden />
                  Easy connect
                </legend>
                <p className="text-xs leading-5 text-white/65">
                  Paste your website address above and your API key here. Rearvy finds your API
                  and sets up the rest, so it can read from your app and make changes in it.
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    aria-label="API key"
                    value={form.apiKey}
                    onChange={(event) => setForm({ ...form, apiKey: event.target.value, apiKeyTouched: true })}
                    type="password"
                    autoComplete="off"
                    placeholder={form.hasStoredKey && !form.apiKeyTouched ? "Key stored" : "Your API key"}
                    maxLength={4096}
                    className={FIELD_CLASS}
                  />
                  <Button
                    type="button"
                    onClick={() => void handleAutoConnect()}
                    disabled={isAutoConnecting || !form.url.trim()}
                    className="h-11 shrink-0 rounded-lg bg-white px-4 text-xs font-semibold text-black hover:bg-white/90 disabled:opacity-50"
                  >
                    {isAutoConnecting ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Wand2 className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                    )}
                    Connect
                  </Button>
                  <Button
                    type="button"
                    onClick={() => void handleTestConnection()}
                    disabled={isTesting || !form.endpointUrl.trim() || !form.apiKey.trim()}
                    className={cn(SECONDARY_BUTTON_CLASS, "h-11 shrink-0")}
                  >
                    {isTesting ? (
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                    )}
                    Test connection
                  </Button>
                </div>
                {testResult && (
                  <p
                    className={cn(
                      "text-[11px] leading-5",
                      testResult.verdict === "ok" || testResult.verdict === "reachable" ? "text-emerald-300" : "text-rose-300"
                    )}
                    role="status"
                  >
                    {testResult.message}
                  </p>
                )}
                {autoConnectNote && (
                  <p className="text-[11px] leading-5 text-emerald-300" role="status">
                    {autoConnectNote}
                  </p>
                )}
              </fieldset>
            )}

            {/* Price is visible; usage limits are an optional detail. */}
            <fieldset className="space-y-4 rounded-xl border border-white/10 bg-white/[0.02] p-4">
              <legend className="px-1 text-[11px] font-semibold uppercase tracking-wider text-white/65">
                Pricing
              </legend>

              {form.service ? (
                <p className="text-xs leading-5 text-white/70">
                  <span className="mr-2 inline-flex items-center rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-semibold text-sky-300">
                    {servicePricePreview}
                  </span>
                  Taken from your service&apos;s plans below, so the listing always matches what each
                  tool charges.
                </p>
              ) : (
              <>
              <div
                className={cn(
                  "grid gap-4",
                  requiresPrice ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-2"
                )}
              >
                <label className="space-y-2 text-xs font-semibold text-white/75">
                  Price type
                  <select
                    value={form.pricingModel}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        pricingModel: event.target.value as BusinessListingPricingModel,
                      })
                    }
                    className={FIELD_CLASS}
                  >
                    {PRICING_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>

                {requiresPrice && (
                  <>
                    <label className="space-y-2 text-xs font-semibold text-white/75">
                      Price
                      <input
                        value={form.priceAmount}
                        onChange={(event) => setForm({ ...form, priceAmount: event.target.value })}
                        type="number"
                        min="0"
                        step="0.01"
                        required
                        placeholder="5"
                        className={FIELD_CLASS}
                      />
                    </label>
                    <label className="space-y-2 text-xs font-semibold text-white/75">
                      Currency
                      <select
                        value={form.priceCurrency}
                        onChange={(event) =>
                          setForm({ ...form, priceCurrency: event.target.value })
                        }
                        className={FIELD_CLASS}
                      >
                        {CURRENCY_OPTIONS.map((currency) => (
                          <option key={currency} value={currency}>
                            {currency}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-2 text-xs font-semibold text-white/75">
                      Charged
                      <select
                        value={form.billingPeriod}
                        onChange={(event) =>
                          setForm({
                            ...form,
                            billingPeriod: event.target.value as BusinessListingBillingPeriod | "",
                          })
                        }
                        required
                        className={FIELD_CLASS}
                      >
                        <option value="">Select…</option>
                        {BILLING_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
              </div>

              {requiresPrice && (
                <label className="block space-y-2 text-xs font-semibold text-white/75">
                  Billing note (optional)
                  <input
                    value={form.priceNote}
                    onChange={(event) => setForm({ ...form, priceNote: event.target.value })}
                    placeholder="per seat"
                    maxLength={120}
                    className={FIELD_CLASS}
                  />
                </label>
              )}

              <details
                open={showUsageLimits}
                onToggle={(event) => setShowUsageLimits(event.currentTarget.open)}
                className="group rounded-lg border border-white/10 bg-[#151832]/40 px-3 py-2"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60 [&::-webkit-details-marker]:hidden">
                  Usage limits (optional)
                  <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <div className="grid gap-4 pt-4 sm:grid-cols-3">
                  <label className="space-y-2 text-xs font-semibold text-white/75">
                    Credits per user
                    <input
                      value={form.includedCredits}
                      onChange={(event) => setForm({ ...form, includedCredits: event.target.value })}
                      type="number"
                      min="1"
                      step="1"
                      placeholder="500"
                      className={FIELD_CLASS}
                    />
                  </label>
                  <label className="space-y-2 text-xs font-semibold text-white/75">
                    Rate limit / minute
                    <input
                      value={form.rateLimitPerMinute}
                      onChange={(event) =>
                        setForm({ ...form, rateLimitPerMinute: event.target.value })
                      }
                      type="number"
                      min="1"
                      step="1"
                      placeholder="20"
                      className={FIELD_CLASS}
                    />
                  </label>
                  <label className="space-y-2 text-xs font-semibold text-white/75">
                    Rate limit / day
                    <input
                      value={form.rateLimitPerDay}
                      onChange={(event) => setForm({ ...form, rateLimitPerDay: event.target.value })}
                      type="number"
                      min="1"
                      step="1"
                      placeholder="2000"
                      className={FIELD_CLASS}
                    />
                  </label>
                </div>

                <p className="pt-2 text-[11px] leading-5 text-white/65">
                  Leave a field blank for no limit.
                </p>
              </details>
              </>
              )}
            </fieldset>

            {/* Optional: type, category, connection, coding-AI setup. Closed by default. */}
            <details
              open={showMoreOptions}
              onToggle={(event) => setShowMoreOptions(event.currentTarget.open)}
              className="group rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold text-white/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60 [&::-webkit-details-marker]:hidden">
                More options
                <span className="flex items-center gap-2 font-normal text-white/55">
                  Type, category, connection, coding AI setup
                  <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
                </span>
              </summary>
              <div className="space-y-6 pt-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="space-y-2 text-xs font-semibold text-white/75">
                    Type
                    <select
                      value={form.kind}
                      onChange={(event) =>
                        setForm({ ...form, kind: event.target.value as BusinessListingKind })
                      }
                      className={FIELD_CLASS}
                    >
                      {KIND_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-2 text-xs font-semibold text-white/75">
                    Category
                    <input
                      value={form.category}
                      onChange={(event) => setForm({ ...form, category: event.target.value })}
                      placeholder={DEFAULT_CATEGORY}
                      maxLength={60}
                      className={FIELD_CLASS}
                    />
                  </label>
                </div>

            {/* One-prompt setup: the owner's coding AI prepares the service and
                returns the package this form imports into an editable draft. */}
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">Set up with your coding AI</p>
                  <p className="mt-1 text-[11px] leading-5 text-white/65">
                    Run the setup prompt in your service&apos;s codebase, then paste the result to fill
                    this draft with your tools, plans, and connection.
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button type="button" onClick={() => void handleCopySetupPrompt()} className={SECONDARY_BUTTON_CLASS}>
                    <ClipboardCopy className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                    Copy setup prompt
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      setIsPasteOpen((open) => !open);
                      setPasteErrors([]);
                    }}
                    aria-expanded={isPasteOpen}
                    className={SECONDARY_BUTTON_CLASS}
                  >
                    <ClipboardPaste className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                    Paste setup result
                  </Button>
                </div>
              </div>

              {promptFallback && (
                <label className="mt-4 block space-y-2 text-xs font-semibold text-white/75">
                  Setup prompt
                  <textarea
                    readOnly
                    value={promptFallback}
                    rows={8}
                    spellCheck={false}
                    onFocus={(event) => event.currentTarget.select()}
                    className={cn(TEXTAREA_CLASS, "font-mono text-xs")}
                  />
                  <span className="block text-[11px] font-normal leading-5 text-white/65">
                    Select all and copy it into your coding AI. It contains no secrets.
                  </span>
                </label>
              )}

              {isPasteOpen && (
                <div className="mt-4 space-y-3">
                  <label className="block space-y-2 text-xs font-semibold text-white/75">
                    Setup result
                    <textarea
                      value={pasteText}
                      onChange={(event) => {
                        setPasteText(event.target.value);
                        setPasteErrors([]);
                      }}
                      rows={6}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={'{\n  "format": "rearvy.service-setup",\n  "version": "1.0",\n  …\n}'}
                      className={cn(TEXTAREA_CLASS, "font-mono text-xs")}
                    />
                    <span className="block text-[11px] font-normal leading-5 text-white/65">
                      It contains your service&apos;s API key and signing secret. They are encrypted when
                      you save and never shown again.
                    </span>
                  </label>

                  {pasteErrors.length > 0 && (
                    <ul className="space-y-1 rounded-lg border border-rose-500/25 bg-rose-500/5 px-3 py-2 text-[11px] leading-5 text-rose-300">
                      {pasteErrors.map((error) => (
                        <li key={error}>{error}</li>
                      ))}
                    </ul>
                  )}

                  <div className="flex gap-2">
                    <Button
                      type="button"
                      onClick={handleImportSetupResult}
                      disabled={!pasteText.trim()}
                      className="h-9 rounded-lg bg-white px-3 text-xs font-semibold text-black hover:bg-white/90 disabled:opacity-50"
                    >
                      Import into draft
                    </Button>
                    <Button type="button" onClick={resetServiceImport} className={SECONDARY_BUTTON_CLASS}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>

            {/* A connection is optional for catalogue-only listings. */}
            <fieldset className="space-y-4 rounded-xl border border-white/10 bg-white/[0.02] p-4">
              <legend className="flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-white/65">
                <Zap className="h-3.5 w-3.5" aria-hidden />
                Quick Connect · optional
              </legend>

              <label className="flex items-start gap-3 text-xs leading-5 text-white/70">
                <input
                  type="checkbox"
                  checked={form.callable || Boolean(form.service)}
                  disabled={Boolean(form.service)}
                  onChange={(event) => setForm({ ...form, callable: event.target.checked })}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-[#050505] accent-white disabled:opacity-60"
                />
                <span>
                  <span className="font-semibold text-white">Let Rearvy call this offering</span>
                  <span className="block text-white/65">
                    {form.service
                      ? "A service set up with the prompt is always callable once its connection check passes."
                      : "Add an endpoint when you want Rearvy to send it requests."}
                  </span>
                </span>
              </label>

              {!form.callable && !form.service && editingId && form.endpointUrl && (
                <p className="text-xs text-amber-300">
                  Saving this change removes the existing endpoint
                  {form.hasStoredKey ? " and stored API key" : ""}.
                </p>
              )}

              {(form.callable || form.service) && (
                <div className="space-y-4">
                  <label className="block space-y-2 text-xs font-semibold text-white/75">
                    Endpoint URL
                    <input
                      value={form.endpointUrl}
                      onChange={(event) => setForm({ ...form, endpointUrl: event.target.value })}
                      placeholder="https://api.example.com/rearvy/requests"
                      type="url"
                      required
                      className={FIELD_CLASS}
                    />
                  </label>

                  <div className="space-y-2 text-xs font-semibold text-white/75">
                    <span className="flex items-center gap-2">
                      <KeyRound className="h-3.5 w-3.5 text-white/70" aria-hidden />
                      API key
                    </span>

                    {form.hasStoredKey && !form.apiKeyTouched ? (
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-[#151832]/65 px-3 py-2.5">
                        <Badge className="border-emerald-500/30 bg-emerald-500/10 text-[10px] font-semibold text-emerald-300">
                          <CheckCircle2 className="mr-1 h-3 w-3" aria-hidden />
                          Key stored
                        </Badge>
                        <span className="text-[11px] font-normal text-white/65">
                          Encrypted at rest. It is never shown again.
                        </span>
                        <div className="ml-auto flex gap-2">
                          <Button
                            type="button"
                            onClick={() => setForm({ ...form, apiKeyTouched: true, apiKey: "" })}
                            className="h-8 rounded-md border border-white/15 bg-transparent px-2.5 text-[11px] font-semibold text-white/80 hover:bg-white/[0.06]"
                          >
                            Replace
                          </Button>
                          <Button
                            type="button"
                            onClick={() => {
                              setForm({ ...form, apiKeyTouched: true, apiKey: "" });
                              toast.message("The stored key will be removed when you save.");
                            }}
                            className="h-8 rounded-md border border-rose-500/25 bg-transparent px-2.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/10"
                          >
                            Remove
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <input
                          aria-label="API key"
                          value={form.apiKey}
                          onChange={(event) =>
                            setForm({ ...form, apiKey: event.target.value, apiKeyTouched: true })
                          }
                          type="password"
                          autoComplete="off"
                          placeholder="sk_live_…"
                          maxLength={4096}
                          className={FIELD_CLASS}
                        />
                        <p className="text-[11px] font-normal leading-5 text-white/65">
                          Encrypted and sent with each request. Leave blank if no key is needed
                          {form.hasStoredKey ? " — saving blank removes the stored key." : "."}
                        </p>
                        {form.hasStoredKey && form.apiKeyTouched && (
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, apiKeyTouched: false, apiKey: "" })}
                            className="text-[11px] font-normal text-white/65 underline underline-offset-2 hover:text-white"
                          >
                            Keep current key
                          </button>
                        )}
                      </>
                    )}
                  </div>

                  {form.service && (
                    <div className="space-y-2 text-xs font-semibold text-white/75">
                      <span className="flex items-center gap-2">
                        <KeyRound className="h-3.5 w-3.5 text-white/70" aria-hidden />
                        Signing secret
                      </span>

                      {form.hasStoredSigningSecret && !form.signingSecretTouched ? (
                        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/10 bg-[#151832]/65 px-3 py-2.5">
                          <Badge className="border-emerald-500/30 bg-emerald-500/10 text-[10px] font-semibold text-emerald-300">
                            <CheckCircle2 className="mr-1 h-3 w-3" aria-hidden />
                            Secret stored
                          </Badge>
                          <span className="text-[11px] font-normal text-white/65">
                            Encrypted at rest. It is never shown again.
                          </span>
                          <Button
                            type="button"
                            onClick={() => setForm({ ...form, signingSecretTouched: true, signingSecret: "" })}
                            className="ml-auto h-8 rounded-md border border-white/15 bg-transparent px-2.5 text-[11px] font-semibold text-white/80 hover:bg-white/[0.06]"
                          >
                            Replace
                          </Button>
                        </div>
                      ) : (
                        <>
                          <input
                            aria-label="Signing secret"
                            value={form.signingSecret}
                            onChange={(event) =>
                              setForm({ ...form, signingSecret: event.target.value, signingSecretTouched: true })
                            }
                            type="password"
                            autoComplete="off"
                            placeholder="At least 32 random characters"
                            maxLength={512}
                            required={!form.hasStoredSigningSecret}
                            className={FIELD_CLASS}
                          />
                          <p className="text-[11px] font-normal leading-5 text-white/65">
                            Rearvy signs every request with it so your service can prove the request
                            came from Rearvy.
                          </p>
                          {form.hasStoredSigningSecret && form.signingSecretTouched && (
                            <button
                              type="button"
                              onClick={() => setForm({ ...form, signingSecretTouched: false, signingSecret: "" })}
                              className="text-[11px] font-normal text-white/65 underline underline-offset-2 hover:text-white"
                            >
                              Keep current secret
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  <details
                    open={showAdvancedAuth}
                    onToggle={(event) => setShowAdvancedAuth(event.currentTarget.open)}
                    className="group rounded-lg border border-white/10 bg-[#151832]/40 px-3 py-2"
                  >
                    <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60 [&::-webkit-details-marker]:hidden">
                      Advanced authentication
                      <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
                    </summary>
                    <div className="grid gap-4 pt-4 sm:grid-cols-2">
                      <label className="space-y-2 text-xs font-semibold text-white/75">
                        Auth header
                        <input
                          value={form.authHeader}
                          onChange={(event) => setForm({ ...form, authHeader: event.target.value })}
                          placeholder="Authorization"
                          maxLength={64}
                          className={FIELD_CLASS}
                        />
                      </label>
                      <label className="space-y-2 text-xs font-semibold text-white/75">
                        Scheme
                        <input
                          value={form.authScheme}
                          onChange={(event) => setForm({ ...form, authScheme: event.target.value })}
                          placeholder="Bearer"
                          maxLength={32}
                          className={FIELD_CLASS}
                        />
                      </label>
                    </div>
                  </details>

                  <div className="grid gap-4 lg:grid-cols-2">
                    <label className="space-y-2 text-xs font-semibold text-white/75">
                      When should Rearvy call it?
                      <textarea
                        value={form.agentPrompt}
                        onChange={(event) => setForm({ ...form, agentPrompt: event.target.value })}
                        rows={4}
                        required={form.callable || Boolean(form.service)}
                        minLength={20}
                        maxLength={4000}
                        placeholder="Call Cliping Studio whenever the user wants a long video turned into short vertical clips. Send the source URL, the target platform, and how many clips they want."
                        className={TEXTAREA_CLASS}
                      />
                      <span className="block text-[11px] font-normal leading-5 text-white/65">
                        Private routing instructions for Rearvy.
                      </span>
                    </label>

                    <label className="space-y-2 text-xs font-semibold text-white/75">
                      What can it do and return?
                      <textarea
                        value={form.guide}
                        onChange={(event) => setForm({ ...form, guide: event.target.value })}
                        rows={4}
                        required={form.callable || Boolean(form.service)}
                        minLength={40}
                        maxLength={20000}
                        placeholder={"## Tools\n\n- `clip.create` — takes { sourceUrl, platform, count }, returns clip URLs and captions.\n- `clip.status` — takes { jobId }, returns progress.\n\n## Limits\n\nVideos up to 4 hours. Jobs finish in under 10 minutes."}
                        className={TEXTAREA_CLASS}
                      />
                      <span className="block text-[11px] font-normal leading-5 text-white/65">
                        Public guide: appears on Rearvy&apos;s knowledge page and in /llms.txt.
                      </span>
                    </label>
                  </div>
                </div>
              )}
            </fieldset>

            {form.service && (
              <fieldset className="space-y-4 rounded-xl border border-white/10 bg-white/[0.02] p-4">
                <legend className="flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-white/65">
                  <ServiceLogo src={form.service.branding.logoUrl} name={form.name || "Service"} size={14} />
                  Service tools &amp; plans
                </legend>

                <p className="text-[11px] leading-5 text-white/65">
                  {form.service.deployment.status === "deployed"
                    ? "Live in production"
                    : form.service.deployment.status === "staging"
                      ? "Staging only"
                      : "Not deployed"}
                  {form.service.deployment.environment ? ` · ${form.service.deployment.environment}` : ""}
                  {form.service.deployment.testSummary ? ` · ${form.service.deployment.testSummary}` : ""}
                </p>

                <ul className="space-y-3">
                  {form.service.tools.map((tool) => {
                    const definition = form.service as ServiceDefinition;
                    return (
                      <li key={tool.id} className="rounded-lg border border-white/10 bg-[#151832]/40 p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-xs font-semibold text-white">{tool.name}</p>
                          <Badge className="border-white/15 bg-white/[0.06] text-[10px] font-medium text-white/70">
                            {tool.risk}
                          </Badge>
                          {tool.execution.mode === "job" && (
                            <Badge className="border-white/15 bg-white/[0.06] text-[10px] font-medium text-white/70">
                              background job
                            </Badge>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] leading-5 text-white/70">{tool.description}</p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {definition.plans.map((plan) => {
                            const row = definition.toolPricing.find(
                              (entry) => entry.toolId === tool.id && entry.planId === plan.id
                            );
                            const text = row
                              ? [
                                  SERVICE_ACCESS_LABELS[row.access],
                                  row.cost.type !== "none" ? formatServiceCost(row.cost) : null,
                                  row.allowance ? formatServiceAllowance(row.allowance) : null,
                                  ...row.restrictions.map(formatServiceRestriction),
                                ]
                                  .filter(Boolean)
                                  .join(" · ")
                              : "Not stated";
                            return (
                              <span
                                key={plan.id}
                                className={cn(
                                  "rounded-md border px-2 py-0.5 text-[11px]",
                                  !row || row.access === "unknown"
                                    ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                                    : row.access === "free" || row.access === "included"
                                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                      : row.access === "unavailable"
                                        ? "border-white/15 bg-white/[0.04] text-white/65"
                                        : "border-sky-500/30 bg-sky-500/10 text-sky-300"
                                )}
                              >
                                {plan.name}: {text}
                              </span>
                            );
                          })}
                        </div>
                        {definition.toolPricing
                          .filter(
                            (row) =>
                              row.toolId === tool.id &&
                              (row.features.included.length > 0 || row.features.paid.length > 0)
                          )
                          .map((row) => {
                            const planName =
                              definition.plans.find((plan) => plan.id === row.planId)?.name ?? row.planId;
                            return (
                              <p key={row.planId} className="mt-1.5 text-[11px] leading-5 text-white/65">
                                {planName}
                                {row.features.included.length > 0
                                  ? ` includes ${row.features.included.join(", ")}`
                                  : ""}
                                {row.features.paid.length > 0
                                  ? `${row.features.included.length > 0 ? ";" : ""} paid: ${row.features.paid.join(", ")}`
                                  : ""}
                              </p>
                            );
                          })}
                      </li>
                    );
                  })}
                </ul>

                <div className="flex flex-wrap gap-2 text-[11px] text-white/70">
                  {form.service.plans.map((plan) => (
                    <span
                      key={plan.id}
                      className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2 py-0.5"
                    >
                      <span className="font-semibold text-white/80">{plan.name}</span>
                      {formatServicePlanPrice(plan.price)}
                      {plan.upgradeUrl && (
                        <a
                          href={plan.upgradeUrl}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center text-white/70 transition hover:text-white"
                        >
                          <ArrowUpRight className="h-3 w-3" aria-hidden />
                          <span className="sr-only">{plan.name} upgrade page</span>
                        </a>
                      )}
                    </span>
                  ))}
                </div>

                {serviceReadiness.length > 0 ? (
                  <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                      Decide these before review
                    </p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[11px] leading-5 text-amber-200/80">
                      {serviceReadiness.map((issue) => (
                        <li key={issue.message}>{issue.message}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-[11px] leading-5 text-emerald-300/90">
                    Every tool is priced on every plan. After you save, Rearvy checks the connection.
                  </p>
                )}

                <details className="group rounded-lg border border-white/10 bg-[#151832]/40 px-3 py-2">
                  <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/60 [&::-webkit-details-marker]:hidden">
                    Edit service definition
                    <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
                  </summary>
                  <div className="space-y-2 pt-3">
                    <textarea
                      aria-label="Service definition"
                      value={form.serviceJson}
                      onChange={(event) => handleServiceJsonChange(event.target.value)}
                      rows={12}
                      spellCheck={false}
                      className={cn(TEXTAREA_CLASS, "font-mono text-xs")}
                    />
                    {serviceJsonErrors.length > 0 ? (
                      <ul className="space-y-1 rounded-lg border border-rose-500/25 bg-rose-500/5 px-3 py-2 text-[11px] leading-5 text-rose-300">
                        {serviceJsonErrors.map((error) => (
                          <li key={error}>{error}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[11px] leading-5 text-white/65">
                        Tools, plans, and per-plan pricing. Credentials are never part of it.
                      </p>
                    )}
                  </div>
                </details>

                <button
                  type="button"
                  onClick={handleRemoveService}
                  className="text-[11px] font-normal text-rose-300/80 underline underline-offset-2 hover:text-rose-200"
                >
                  Remove service setup
                </button>
              </fieldset>
            )}

              </div>
            </details>

            <div className="flex flex-col gap-3 border-t border-white/10 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-xl text-xs leading-5 text-white/65">
                {editingId
                  ? "Content changes need review before they appear publicly."
                  : "Saved as a draft. Submit it for review when you're ready."}
              </p>
              <div className="flex shrink-0 gap-2">
                <Button
                  type="button"
                  onClick={closeForm}
                  className="rounded-lg border border-white/15 bg-transparent text-white/80 hover:bg-white/[0.06] hover:text-white"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={isSaving}
                  className="rounded-lg bg-white font-semibold text-black shadow-[0_12px_32px_rgba(10,12,40,0.22)] hover:bg-[#eef1ff] disabled:opacity-50"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
                      Saving…
                    </>
                  ) : editingId ? (
                    "Save changes"
                  ) : (
                    "Save draft"
                  )}
                </Button>
              </div>
            </div>
          </form>
        </section>
      )}

      <section className="rearvy-sky-glass rounded-2xl p-6">
        <h3 className="text-sm font-bold text-white">Catalogue</h3>

        {isLoading ? (
          <div className="mt-6 flex items-center gap-2 text-sm text-white/70">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading your listings…
          </div>
        ) : listings.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-5 py-8 text-center">
            <p className="text-sm font-semibold text-white">Nothing listed yet</p>
            <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-white/70">
              Add your first app, website, tool, or service. You can connect it to Rearvy later.
            </p>
            <Button
              onClick={openCreateForm}
              className="mt-4 rounded-lg bg-white font-semibold text-black hover:bg-white/90"
            >
              <Plus className="mr-2 h-4 w-4" aria-hidden />
              Add listing
            </Button>
          </div>
        ) : (
          <ul className="mt-5 space-y-3">
            {listings.map((listing) => {
              const KindIcon = KIND_ICON[listing.kind] ?? AppWindow;
              const isBusy = actionId === listing.id;
              const isChecking = checkingId === listing.id;
              const isSubmittable =
                listing.status === "draft" || listing.status === "unlisted" || listing.status === "rejected";
              const access = formatAccessPolicy(listing.access_policy);
              const service = listing.service;
              const serviceBadge = service ? serviceStateBadge(service) : null;
              const serviceBlocked = Boolean(service && !service.readiness.ready);

              return (
                <li
                  key={listing.id}
                  className="rounded-xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-white/20"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/[0.05] text-white/70">
                          {service?.definition ? (
                            <ServiceLogo src={service.definition.branding.logoUrl} name={listing.name} size={20} />
                          ) : (
                            <KindIcon className="h-4 w-4" aria-hidden />
                          )}
                        </span>
                        <p className="text-sm font-semibold text-white">{listing.name}</p>
                        <Badge className="border-white/15 bg-white/[0.06] text-[10px] font-medium text-white/70">
                          {listing.kind}
                        </Badge>
                        <Badge
                          className={cn(
                            "text-[10px] font-semibold capitalize",
                            STATUS_STYLE[listing.status]
                          )}
                        >
                          {listing.status === "submitted" ? (
                            <Clock className="mr-1 h-3 w-3" aria-hidden />
                          ) : listing.status === "published" ? (
                            <CheckCircle2 className="mr-1 h-3 w-3" aria-hidden />
                          ) : null}
                          {listing.status}
                        </Badge>
                        {listing.integration && !service && (
                          <Badge className="border-cyan-500/30 bg-cyan-500/10 text-[10px] font-semibold text-cyan-300">
                            <Zap className="mr-1 h-3 w-3" aria-hidden />
                            {listing.integration.has_api_key ? "Connected" : "No key"}
                          </Badge>
                        )}
                        {serviceBadge && (
                          <Badge className={cn("text-[10px] font-semibold", serviceBadge.className)}>
                            <Zap className="mr-1 h-3 w-3" aria-hidden />
                            {serviceBadge.label}
                          </Badge>
                        )}
                      </div>

                      <p className="mt-2 line-clamp-2 text-xs leading-5 text-white/70">
                        {listing.description}
                      </p>

                      {service && (
                        <div className="mt-2 space-y-1 text-[11px] leading-5">
                          {service.definition && (
                            <p className="text-white/65">
                              {service.definition.tools.length}{" "}
                              {service.definition.tools.length === 1 ? "tool" : "tools"} ·{" "}
                              {service.definition.plans.map((plan) => plan.name).join(", ")}
                              {service.connection_check
                                ? ` · checked ${new Date(service.connection_check.checked_at).toLocaleString()}`
                                : ""}
                            </p>
                          )}
                          {service.health && service.health.status !== "ok" && service.health.reason && (
                            <p className="text-rose-300">{service.health.reason}</p>
                          )}
                          {service.connection_check?.errors.slice(0, 3).map((error) => (
                            <p key={error} className="text-rose-300">
                              {error}
                            </p>
                          ))}
                          {service.connection_check?.warnings.slice(0, 2).map((warning) => (
                            <p key={warning} className="text-amber-300/90">
                              {warning}
                            </p>
                          ))}
                          {isSubmittable && serviceBlocked && service.readiness.issues[0] && (
                            <p className="text-amber-300/90">
                              Before review: {service.readiness.issues[0].message}
                              {service.readiness.issues.length > 1
                                ? ` (+${service.readiness.issues.length - 1} more)`
                                : ""}
                            </p>
                          )}
                        </div>
                      )}

                      <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-white/65">
                        <span className="inline-flex items-center gap-1">
                          <Tag className="h-3 w-3" aria-hidden />
                          {listing.category}
                        </span>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-semibold",
                            listing.pricing_model === "free"
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                              : "border-sky-500/30 bg-sky-500/10 text-sky-300"
                          )}
                        >
                          {formatListingPrice(listing)}
                        </span>
                        {access && <span>{access}</span>}
                        <a
                          href={listing.url}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="inline-flex items-center gap-1 text-white/70 underline-offset-2 transition hover:text-white hover:underline"
                        >
                          {listing.url.replace(/^https?:\/\//, "")}
                          <ArrowUpRight className="h-3 w-3" aria-hidden />
                        </a>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap gap-2">
                      {service && (
                        <Button
                          onClick={() => void runConnectionCheck(listing)}
                          disabled={isChecking || !listing.integration?.has_api_key || !listing.integration.has_signing_secret}
                          className="h-9 rounded-lg border border-white/15 bg-transparent px-3 text-xs font-semibold text-white/80 hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
                        >
                          {isChecking ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
                          ) : (
                            <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                          )}
                          Check connection
                        </Button>
                      )}
                      {isSubmittable && (
                        <Button
                          onClick={() => void handleSubmitForReview(listing)}
                          disabled={isBusy || serviceBlocked}
                          title={serviceBlocked ? "Finish the items listed under this service first." : undefined}
                          className="h-9 rounded-lg bg-white px-3 text-xs font-semibold text-black hover:bg-white/90 disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                          ) : (
                            <Send className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                          )}
                          Submit for review
                        </Button>
                      )}
                      <Button
                        onClick={() => openEditForm(listing)}
                        className="h-9 rounded-lg border border-white/15 bg-transparent px-3 text-xs font-semibold text-white/80 hover:bg-white/[0.06] hover:text-white"
                      >
                        <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                        Edit
                      </Button>
                      <Button
                        onClick={() => void handleDelete(listing)}
                        disabled={isBusy}
                        className="h-9 rounded-lg border border-rose-500/25 bg-transparent px-3 text-xs font-semibold text-rose-300 hover:bg-rose-500/10 disabled:opacity-50"
                      >
                        <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                        Delete
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
