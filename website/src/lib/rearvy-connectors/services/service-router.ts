import type { BusinessCapability } from "@/lib/capabilities/business-capabilities";
import {
  formatServiceCost,
  formatServicePlanPrice,
  SERVICE_RESOLUTIONS,
  type ServiceDefinition,
  type ServiceRestriction,
  type ServiceTool,
  type ServiceToolPricing,
} from "@/lib/business-listings/setup-package";
import type { ServiceCostAmount, VerifiedPreflight } from "./service-contract";

/**
 * Chooses which service tool runs a task, and which paid options are worth
 * mentioning — from verified facts only.
 *
 * Hard filters come first: the capability, the input format, any feature the
 * task requires, the user's permission, the service's health and cooldown, and
 * the live preflight. Among what survives, an eligible free or included option
 * always wins; preference, track record, and expected wait only order the free
 * options. A charged option is never selected here — it can only be offered,
 * and only when it brings a specific benefit the free choice lacks. Nothing in
 * this module is hardcoded to a provider: there is no notion of a "best" or
 * "cheapest" brand, only of what each candidate verifiably offers.
 */

export type ServiceHealthStatus = "ok" | "auth_failed" | "billing_violation" | "unverified";

export type ServiceResolution = (typeof SERVICE_RESOLUTIONS)[number];

export interface ServiceRouteCandidate {
  listingId: string;
  serviceName: string;
  logoUrl: string | null;
  tool: ServiceTool;
  /** The `ext_…` tool name the model calls; null when the user has not enabled it. */
  modelToolName: string | null;
  definition: Pick<ServiceDefinition, "plans" | "toolPricing">;
  /** Enabled by the user with this tool granted. */
  enabled: boolean;
  preferred: boolean;
  health: ServiceHealthStatus;
  /** Epoch ms until which a Retry-After keeps this service out of rotation. */
  cooldownUntil: number | null;
  /** Null when no preflight ran (never for an enabled, healthy candidate). */
  live: { ok: true; preflight: VerifiedPreflight } | { ok: false; reason: string } | null;
  stats: { succeeded: number; failed: number } | null;
}

export type FeatureRequirement =
  | { kind: "no_watermark" }
  | { kind: "min_resolution"; value: ServiceResolution }
  | { kind: "min_duration_seconds"; value: number }
  | { kind: "min_pages"; value: number }
  | { kind: "format"; value: string };

export interface ServiceTaskRequirements {
  capability: BusinessCapability;
  /** MIME type of the input, when the task or its arguments make it clear. */
  inputFormat: string | null;
  features: FeatureRequirement[];
  /** How many units of work the task implies, e.g. 30 documents. */
  workload: number | null;
}

export type SelectionReasonCode =
  | "free"
  | "free_capacity"
  | "included_in_plan"
  | "supports_input"
  | "preferred"
  | "better_track_record"
  | "faster"
  | "only_option";

export type SuggestionBenefitCode =
  | "higher_limits"
  | "required_feature"
  | "better_track_record"
  | "only_option"
  | "free_alternative";

export type ExclusionReasonCode =
  | "input_not_supported"
  | "feature_missing"
  | "unhealthy"
  | "cooling_down"
  | "availability_unverified"
  | "plan_restricted"
  | "allowance_exhausted"
  | "credits_exhausted"
  | "rate_limited"
  | "maintenance";

export interface RoutedService {
  candidate: ServiceRouteCandidate;
  preflight: VerifiedPreflight;
  reasons: SelectionReasonCode[];
  explanation: string;
  score: number;
}

export type SuggestionCost =
  | { kind: "quote"; estimate: ServiceCostAmount; maxCost: ServiceCostAmount; expiresAt: string }
  | { kind: "plan"; planName: string; priceLabel: string; upgradeUrl: string | null }
  | { kind: "declared"; label: string };

export interface ServiceSuggestion {
  candidate: ServiceRouteCandidate;
  access: "free" | "included" | "paid" | "credits" | "rearvy_credits";
  benefit: SuggestionBenefitCode;
  explanation: string;
  cost: SuggestionCost;
  /** The user must enable this service in Apps before it can run. */
  requiresEnable: boolean;
}

export interface ExcludedService {
  candidate: ServiceRouteCandidate;
  reason: ExclusionReasonCode;
  /** ISO 8601 UTC; rendered in the user's own timezone. */
  resetsAt: string | null;
  explanation: string;
}

export interface ServiceRoutingDecision {
  requirements: ServiceTaskRequirements;
  selected: RoutedService | null;
  /** Other eligible free options, best first — the only automatic fallbacks. */
  alternatives: RoutedService[];
  /** Eligible options that charge; they run only when the user chooses one. */
  chargeable: RoutedService[];
  suggestions: ServiceSuggestion[];
  excluded: ExcludedService[];
}

const RESOLUTION_RANK = new Map<string, number>(SERVICE_RESOLUTIONS.map((value, index) => [value, index]));
const MAX_SUGGESTIONS = 2;
const TRACK_RECORD_MIN_SAMPLES = 5;
const TRACK_RECORD_SUGGESTION_SAMPLES = 10;
const TRACK_RECORD_SUGGESTION_MARGIN = 0.15;

/* ------------------------------------------------------------------------ */
/* Task requirements                                                        */
/* ------------------------------------------------------------------------ */

const EXTENSION_MIME: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv: "text/csv",
  txt: "text/plain",
  md: "text/markdown",
  html: "text/html",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
};

const TEXT_FORMAT_HINTS: Array<{ pattern: RegExp; mime: string }> = [
  { pattern: /\bpdfs?\b/i, mime: "application/pdf" },
  { pattern: /\b(?:word|docx)\s+(?:document|file|doc)s?\b|\.docx\b/i, mime: EXTENSION_MIME.docx },
  { pattern: /\b(?:excel|xlsx)\b/i, mime: EXTENSION_MIME.xlsx },
  { pattern: /\b(?:powerpoint|pptx)\b/i, mime: EXTENSION_MIME.pptx },
  { pattern: /\bcsv\b/i, mime: "text/csv" },
  { pattern: /\bmp4\b/i, mime: "video/mp4" },
  { pattern: /\bmp3\b/i, mime: "audio/mpeg" },
  { pattern: /\bpng\b/i, mime: "image/png" },
  { pattern: /\bjpe?g\b/i, mime: "image/jpeg" },
];

function extensionFromUrl(value: string): string | null {
  try {
    const url = new URL(value);
    const match = url.pathname.toLowerCase().match(/\.([a-z0-9]{2,5})$/);
    return match ? match[1] : null;
  } catch {
    const match = value.toLowerCase().match(/\.([a-z0-9]{2,5})(?:[?#].*)?$/);
    return match ? match[1] : null;
  }
}

function collectStrings(value: unknown, depth = 0, into: string[] = []): string[] {
  if (depth > 4 || into.length > 50) return into;
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) value.forEach((entry) => collectStrings(entry, depth + 1, into));
  else if (value && typeof value === "object") {
    Object.values(value as Record<string, unknown>).forEach((entry) => collectStrings(entry, depth + 1, into));
  }
  return into;
}

/** The input's MIME type from a file URL in the arguments, then from the task text. */
export function inferInputFormat(taskText: string, args?: Record<string, unknown> | null): string | null {
  for (const value of collectStrings(args ?? {})) {
    if (!/^https?:\/\//i.test(value) && !/\.[a-z0-9]{2,5}$/i.test(value)) continue;
    const extension = extensionFromUrl(value);
    if (extension && EXTENSION_MIME[extension]) return EXTENSION_MIME[extension];
  }
  for (const hint of TEXT_FORMAT_HINTS) {
    if (hint.pattern.test(taskText)) return hint.mime;
  }
  return null;
}

const RESOLUTION_HINTS: Array<{ pattern: RegExp; value: ServiceResolution }> = [
  { pattern: /\b(?:8k|4320p)\b/i, value: "4320p" },
  { pattern: /\b(?:4k|uhd|2160p)\b/i, value: "2160p" },
  { pattern: /\b(?:2k|1440p|qhd)\b/i, value: "1440p" },
  { pattern: /\b(?:1080p|full\s*hd|fhd)\b/i, value: "1080p" },
  { pattern: /\b720p\b/i, value: "720p" },
];

const MEDIA_CONTEXT = "(?:video|clip|recording|audio|podcast|film|movie|webinar|footage|episode|interview|call)";

/** Feature requirements stated in the task, e.g. "a 20-minute video in 4K without a watermark". */
export function inferFeatureRequirements(taskText: string): FeatureRequirement[] {
  const features: FeatureRequirement[] = [];
  const text = taskText.toLowerCase();

  if (/\b(?:without|no|remove|free of)\s+(?:a\s+|the\s+|any\s+)?watermarks?\b|\bwatermark[-\s]?free\b/.test(text)) {
    features.push({ kind: "no_watermark" });
  }

  const resolution = RESOLUTION_HINTS.find((hint) => hint.pattern.test(text));
  if (resolution) features.push({ kind: "min_resolution", value: resolution.value });

  const duration = text.match(
    new RegExp(
      `\\b(\\d{1,4}(?:\\.\\d+)?)\\s*[- ]?\\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?)\\b(?:[-\\s]+long)?(?:\\s+\\w+){0,2}?\\s+${MEDIA_CONTEXT}s?\\b`
    )
  );
  if (duration) {
    const amount = Number(duration[1]);
    const unit = duration[2];
    const seconds = /^h/.test(unit) ? amount * 3_600 : /^m/.test(unit) ? amount * 60 : amount;
    if (Number.isFinite(seconds) && seconds > 0) {
      features.push({ kind: "min_duration_seconds", value: Math.round(seconds) });
    }
  }

  const pages = text.match(/\b(\d{1,5})\s*[- ]?\s*pages?\b/);
  if (pages) features.push({ kind: "min_pages", value: Number(pages[1]) });

  return features;
}

/** "Summarize these 30 documents" → 30. Counts only explicit plural quantities. */
export function inferWorkload(taskText: string): number | null {
  const match = taskText
    .toLowerCase()
    .match(/\b(\d{1,5})\s+(?:\w+\s+)?(documents|files|videos|images|clips|photos|pages|summaries|reports|emails|requests|items|records|contracts|invoices|recordings)\b/);
  if (!match) return null;
  const amount = Number(match[1]);
  return Number.isFinite(amount) && amount > 1 ? amount : null;
}

export function inferServiceTaskRequirements(
  capability: BusinessCapability,
  taskText: string,
  args?: Record<string, unknown> | null
): ServiceTaskRequirements {
  return {
    capability,
    inputFormat: inferInputFormat(taskText, args),
    features: inferFeatureRequirements(taskText),
    workload: inferWorkload(taskText),
  };
}

/* ------------------------------------------------------------------------ */
/* Compatibility                                                            */
/* ------------------------------------------------------------------------ */

export function formatMatches(accepted: readonly string[], mime: string) {
  const [type] = mime.split("/");
  return accepted.some((entry) => entry === mime || entry === `${type}/*` || entry === "*/*");
}

function restrictionFails(restriction: ServiceRestriction, requirement: FeatureRequirement): boolean {
  switch (requirement.kind) {
    case "no_watermark":
      return restriction.kind === "watermark" && restriction.value === true;
    case "min_resolution":
      return (
        restriction.kind === "max_resolution" &&
        (RESOLUTION_RANK.get(restriction.value) ?? 0) < (RESOLUTION_RANK.get(requirement.value) ?? 0)
      );
    case "min_duration_seconds":
      return restriction.kind === "max_duration_seconds" && restriction.value < requirement.value;
    case "min_pages":
      return restriction.kind === "max_pages" && restriction.value < requirement.value;
    case "format":
      return (
        restriction.kind === "formats" &&
        !restriction.value.includes(requirement.value.toLowerCase())
      );
  }
}

/** The first requirement a pricing row's restrictions cannot meet, if any. */
export function unmetFeature(
  row: Pick<ServiceToolPricing, "restrictions">,
  features: readonly FeatureRequirement[]
): FeatureRequirement | null {
  return (
    features.find((requirement) =>
      row.restrictions.some((restriction) => restrictionFails(restriction, requirement))
    ) ?? null
  );
}

export function describeFeature(requirement: FeatureRequirement): string {
  switch (requirement.kind) {
    case "no_watermark":
      return "output without a watermark";
    case "min_resolution":
      return requirement.value === "2160p" ? "4K output" : `${requirement.value} output`;
    case "min_duration_seconds": {
      const minutes = Math.round(requirement.value / 60);
      return minutes >= 1 ? `media up to ${minutes} min` : `media up to ${requirement.value} s`;
    }
    case "min_pages":
      return `documents of ${requirement.value} pages`;
    case "format":
      return `${requirement.value.toUpperCase()} files`;
  }
}

const FORMAT_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  [EXTENSION_MIME.docx]: "Word document",
  [EXTENSION_MIME.xlsx]: "spreadsheet",
  [EXTENSION_MIME.pptx]: "presentation",
  "text/csv": "CSV file",
  "video/mp4": "MP4 video",
  "video/quicktime": "MOV video",
  "audio/mpeg": "MP3 audio",
  "image/png": "PNG image",
  "image/jpeg": "JPEG image",
};

function formatLabel(mime: string) {
  return FORMAT_LABELS[mime] ?? mime.split("/")[0];
}

type JsonSchemaProperty = { type?: unknown; enum?: unknown };

function valueMatchesType(value: unknown, type: unknown): boolean {
  if (typeof type !== "string") return true;
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "array":
      return Array.isArray(value);
    case "object":
      return Boolean(value) && typeof value === "object" && !Array.isArray(value);
    case "null":
      return value === null;
    default:
      return true;
  }
}

/**
 * A conservative structural check that arguments written for one tool are
 * valid for another: every required input present, no undeclared input when
 * the target forbids extras, and top-level types and enums respected. When in
 * doubt it says no — a switch must never send a service arguments it did not
 * ask for.
 */
export function argumentsFitSchema(args: Record<string, unknown>, schema: Record<string, unknown>): boolean {
  if (schema.type !== "object") return false;
  const properties =
    schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)
      ? (schema.properties as Record<string, JsonSchemaProperty>)
      : {};
  const required = Array.isArray(schema.required)
    ? schema.required.filter((entry): entry is string => typeof entry === "string")
    : [];

  if (required.some((name) => args[name] === undefined)) return false;

  for (const [name, value] of Object.entries(args)) {
    const property = properties[name];
    if (!property) {
      if (schema.additionalProperties === false) return false;
      continue;
    }
    if (!valueMatchesType(value, property.type)) return false;
    if (Array.isArray(property.enum) && !property.enum.some((entry) => entry === value)) return false;
  }
  return true;
}

/* ------------------------------------------------------------------------ */
/* Routing                                                                  */
/* ------------------------------------------------------------------------ */

function successRate(stats: ServiceRouteCandidate["stats"]) {
  if (!stats) return null;
  const total = stats.succeeded + stats.failed;
  return total > 0 ? { rate: stats.succeeded / total, total } : null;
}

function expectedSeconds(candidate: ServiceRouteCandidate, preflight: VerifiedPreflight) {
  return preflight.estimatedWaitSeconds ?? candidate.tool.execution.typicalSeconds ?? null;
}

function stableKey(candidate: ServiceRouteCandidate) {
  return `${candidate.listingId}:${candidate.tool.id}`;
}

const EXCLUSION_TEXT: Record<ExclusionReasonCode, string> = {
  input_not_supported: "Does not accept this kind of file.",
  feature_missing: "Your plan does not include what this task needs.",
  unhealthy: "Temporarily unavailable while its connection is re-checked.",
  cooling_down: "At its usage limit.",
  availability_unverified: "Could not confirm availability right now.",
  plan_restricted: "Not included in your current plan.",
  allowance_exhausted: "Free limit reached.",
  credits_exhausted: "Out of credits.",
  rate_limited: "At its usage limit.",
  maintenance: "Temporarily unavailable.",
};

function exclusion(
  candidate: ServiceRouteCandidate,
  reason: ExclusionReasonCode,
  resetsAt: string | null = null,
  explanation = EXCLUSION_TEXT[reason]
): ExcludedService {
  return { candidate, reason, resetsAt, explanation };
}

function resetFromPreflight(preflight: VerifiedPreflight, now: number): string | null {
  if (preflight.allowance?.resets_at) {
    const at = Date.parse(preflight.allowance.resets_at);
    if (Number.isFinite(at) && at > now) return new Date(at).toISOString();
  }
  if (preflight.retryAfterSeconds) {
    return new Date(now + preflight.retryAfterSeconds * 1_000).toISOString();
  }
  return null;
}

function joinReasons(phrases: string[]) {
  if (phrases.length <= 1) return phrases[0] ?? "";
  return `${phrases.slice(0, -1).join(", ")} and ${phrases[phrases.length - 1]}`;
}

/** What set the winner apart, most decisive first. */
const DECISIVE_REASONS: SelectionReasonCode[] = [
  "preferred",
  "better_track_record",
  "faster",
  "supports_input",
  "only_option",
];

/** Why running it costs nothing. */
const COST_REASONS: SelectionReasonCode[] = ["included_in_plan", "free_capacity", "free"];

/**
 * One short sentence from verified reason codes — never from service copy. It
 * pairs the single most decisive differentiator with the reason the run is
 * free, so the sentence stays short without hiding either.
 */
export function explainSelection(
  reasons: readonly SelectionReasonCode[],
  details: { inputFormat: string | null; planName: string; allowance: VerifiedPreflight["allowance"] }
): string {
  const phraseFor = (reason: SelectionReasonCode): string | null => {
    switch (reason) {
      case "supports_input":
        return details.inputFormat ? `it supports this ${formatLabel(details.inputFormat)}` : null;
      case "free_capacity":
        return details.allowance && details.allowance.limit
          ? `it has free capacity available (${formatCount(details.allowance.remaining)} of ${formatCount(details.allowance.limit)} ${details.allowance.unit} left)`
          : "it has free capacity available";
      case "free":
        return "it is free";
      case "included_in_plan":
        return `it is included in your ${details.planName} plan`;
      case "preferred":
        return "you prefer it";
      case "better_track_record":
        return "it has the best success record for this task";
      case "faster":
        return "it is expected to finish soonest";
      case "only_option":
        return "it is the only enabled option that can do this";
    }
  };

  const decisive = DECISIVE_REASONS.filter((reason) => reasons.includes(reason))
    .map(phraseFor)
    .find((phrase): phrase is string => Boolean(phrase));
  const cost = COST_REASONS.filter((reason) => reasons.includes(reason))
    .map(phraseFor)
    .find((phrase): phrase is string => Boolean(phrase));
  const phrases = [decisive, cost].filter((phrase): phrase is string => Boolean(phrase));

  return phrases.length > 0 ? `Selected because ${joinReasons(phrases)}.` : "Selected for this task.";
}

function formatCount(value: number) {
  return Number.isInteger(value) ? value.toLocaleString("en-US") : String(value);
}

function suggestionExplanation(benefit: SuggestionBenefitCode, detail: string | null): string {
  switch (benefit) {
    case "higher_limits":
      return detail
        ? `Recommended for your larger workload because it supports more requests (${detail}).`
        : "Recommended for your larger workload because it supports more requests.";
    case "required_feature":
      return `Recommended because it supports ${detail ?? "what this task needs"}.`;
    case "better_track_record":
      return "Recommended because it has a better success record for this task.";
    case "only_option":
      return "The only enabled option that can do this; it charges for each run.";
    case "free_alternative":
      return "A free alternative for this task. Enable it in Apps to use it.";
  }
}

function usableCapacity(preflight: VerifiedPreflight): number {
  if (preflight.allowance) return preflight.allowance.remaining;
  if (preflight.credits && preflight.estimate && "credits" in preflight.estimate) {
    const perCall = preflight.estimate.credits;
    return perCall > 0 ? Math.floor(preflight.credits.balance / perCall) : Number.POSITIVE_INFINITY;
  }
  return Number.POSITIVE_INFINITY;
}

function scoreFreeOption(
  candidate: ServiceRouteCandidate,
  preflight: VerifiedPreflight,
  requirements: ServiceTaskRequirements
): { score: number; reasons: SelectionReasonCode[] } {
  const reasons: SelectionReasonCode[] = [];
  let score = 100;

  if (
    requirements.inputFormat &&
    candidate.tool.inputFormats.length > 0 &&
    formatMatches(candidate.tool.inputFormats, requirements.inputFormat)
  ) {
    reasons.push("supports_input");
    score += 5;
  }

  if (preflight.access === "included") {
    reasons.push("included_in_plan");
  } else if (preflight.allowance && preflight.allowance.remaining > 0) {
    reasons.push("free_capacity");
  } else {
    reasons.push("free");
  }

  if (candidate.preferred) {
    reasons.push("preferred");
    score += 40;
  }

  const record = successRate(candidate.stats);
  if (record && record.total >= TRACK_RECORD_MIN_SAMPLES) {
    score += Math.round(record.rate * 30);
  }

  const seconds = expectedSeconds(candidate, preflight);
  if (seconds !== null) score -= Math.min(seconds, 300) / 30;

  return { score, reasons };
}

function planSuggestionFor(
  candidate: ServiceRouteCandidate,
  requirements: ServiceTaskRequirements,
  currentPlanId: string | null
): { plan: ServiceDefinition["plans"][number]; row: ServiceToolPricing } | null {
  const options = candidate.definition.plans
    .filter((plan) => plan.type === "paid" && plan.id !== currentPlanId)
    .flatMap((plan) => {
      const row = candidate.definition.toolPricing.find(
        (entry) => entry.toolId === candidate.tool.id && entry.planId === plan.id
      );
      if (!row || row.access === "unavailable" || row.access === "unknown") return [];
      if (unmetFeature(row, requirements.features)) return [];
      if (plan.price.status !== "known") return [];
      return [{ plan, row }];
    })
    .sort((left, right) => {
      const leftAmount = left.plan.price.status === "known" ? left.plan.price.amount : Infinity;
      const rightAmount = right.plan.price.status === "known" ? right.plan.price.amount : Infinity;
      return leftAmount - rightAmount || left.plan.id.localeCompare(right.plan.id);
    });
  return options[0] ?? null;
}

function bestDeclaredRow(candidate: ServiceRouteCandidate, requirements: ServiceTaskRequirements) {
  const rank: Record<ServiceToolPricing["access"], number> = {
    free: 0,
    included: 1,
    credits: 2,
    paid: 3,
    // Charged in money like `paid`, from the person's purchased Rearvy credits.
    rearvy_credits: 3,
    unavailable: 9,
    unknown: 9,
  };
  return (
    candidate.definition.toolPricing
      .filter((row) => row.toolId === candidate.tool.id && rank[row.access] < 9)
      .filter((row) => !unmetFeature(row, requirements.features))
      .sort((left, right) => rank[left.access] - rank[right.access] || left.planId.localeCompare(right.planId))[0] ??
    null
  );
}

/**
 * Routes one capability across the user's service tools. Pure and
 * deterministic: equal candidates are ordered by stable IDs, never by the order
 * Firestore returned them in.
 */
export function routeServiceTools(
  candidates: readonly ServiceRouteCandidate[],
  requirements: ServiceTaskRequirements,
  now = Date.now()
): ServiceRoutingDecision {
  const relevant = candidates
    .filter((candidate) => candidate.tool.capabilities.includes(requirements.capability))
    .sort((left, right) => stableKey(left).localeCompare(stableKey(right)));

  const excluded: ExcludedService[] = [];
  const free: RoutedService[] = [];
  const chargeable: RoutedService[] = [];
  const notEnabled: ServiceRouteCandidate[] = [];
  const upgradeable: Array<{ candidate: ServiceRouteCandidate; benefit: SuggestionBenefitCode; detail: string | null; planId: string | null }> = [];

  for (const candidate of relevant) {
    if (
      requirements.inputFormat &&
      candidate.tool.inputFormats.length > 0 &&
      !formatMatches(candidate.tool.inputFormats, requirements.inputFormat)
    ) {
      excluded.push(exclusion(candidate, "input_not_supported"));
      continue;
    }

    if (!candidate.enabled || !candidate.modelToolName) {
      notEnabled.push(candidate);
      continue;
    }
    if (candidate.health !== "ok") {
      excluded.push(exclusion(candidate, "unhealthy"));
      continue;
    }
    if (candidate.cooldownUntil && candidate.cooldownUntil > now) {
      excluded.push(exclusion(candidate, "cooling_down", new Date(candidate.cooldownUntil).toISOString()));
      continue;
    }
    if (!candidate.live || !candidate.live.ok) {
      excluded.push(exclusion(candidate, "availability_unverified"));
      continue;
    }

    const preflight = candidate.live.preflight;
    const missing = unmetFeature(preflight.declaredRow, requirements.features);
    if (missing) {
      excluded.push(
        exclusion(candidate, "feature_missing", null, `Your plan does not include ${describeFeature(missing)}.`)
      );
      upgradeable.push({ candidate, benefit: "required_feature", detail: describeFeature(missing), planId: preflight.planId });
      continue;
    }

    if (!preflight.available) {
      const reason: ExclusionReasonCode =
        preflight.unavailableReason === "input_not_supported"
          ? "input_not_supported"
          : preflight.unavailableReason ?? "maintenance";
      excluded.push(exclusion(candidate, reason, resetFromPreflight(preflight, now)));
      if (reason === "allowance_exhausted" || reason === "plan_restricted" || reason === "credits_exhausted") {
        upgradeable.push({ candidate, benefit: "higher_limits", detail: null, planId: preflight.planId });
      }
      continue;
    }

    if (preflight.chargeable) {
      chargeable.push({ candidate, preflight, reasons: [], explanation: "", score: 0 });
      continue;
    }

    const { score, reasons } = scoreFreeOption(candidate, preflight, requirements);
    free.push({ candidate, preflight, reasons, explanation: "", score });
  }

  free.sort((left, right) => right.score - left.score || stableKey(left.candidate).localeCompare(stableKey(right.candidate)));

  // Track record and speed only name a reason when they actually separated the
  // winner from the runner-up; otherwise the explanation would overclaim.
  const [winner, runnerUp] = free;
  if (winner) {
    const winnerRecord = successRate(winner.candidate.stats);
    const runnerRecord = runnerUp ? successRate(runnerUp.candidate.stats) : null;
    if (
      runnerUp &&
      winnerRecord &&
      winnerRecord.total >= TRACK_RECORD_MIN_SAMPLES &&
      (!runnerRecord || runnerRecord.total < TRACK_RECORD_MIN_SAMPLES || winnerRecord.rate > runnerRecord.rate)
    ) {
      winner.reasons.push("better_track_record");
    }
    const winnerSeconds = expectedSeconds(winner.candidate, winner.preflight);
    const runnerSeconds = runnerUp ? expectedSeconds(runnerUp.candidate, runnerUp.preflight) : null;
    if (runnerUp && winnerSeconds !== null && runnerSeconds !== null && winnerSeconds * 1.25 <= runnerSeconds) {
      winner.reasons.push("faster");
    }
    if (!runnerUp && chargeable.length === 0) winner.reasons.push("only_option");
  }

  for (const entry of free) {
    entry.explanation = explainSelection(entry.reasons, {
      inputFormat: requirements.inputFormat,
      planName: entry.preflight.planName,
      allowance: entry.preflight.allowance,
    });
  }

  chargeable.sort((left, right) => stableKey(left.candidate).localeCompare(stableKey(right.candidate)));

  const selected = free[0] ?? null;
  const suggestions: ServiceSuggestion[] = [];
  const suggested = new Set<string>();
  const addSuggestion = (suggestion: ServiceSuggestion) => {
    const key = stableKey(suggestion.candidate);
    if (suggestions.length >= MAX_SUGGESTIONS || suggested.has(key)) return;
    if (selected && stableKey(selected.candidate) === key) return;
    suggested.add(key);
    suggestions.push(suggestion);
  };

  // 1. Charged options the user could choose right now, with a verified quote.
  const selectedCapacity = selected ? usableCapacity(selected.preflight) : 0;
  const workloadExceedsFree =
    selected !== null &&
    Number.isFinite(selectedCapacity) &&
    (requirements.workload !== null ? requirements.workload > selectedCapacity : selectedCapacity <= 1);
  const selectedRecord = selected ? successRate(selected.candidate.stats) : null;
  const freeExhaustedElsewhere = upgradeable.some((entry) => entry.benefit === "higher_limits");
  const freeLackedFeature = upgradeable.find((entry) => entry.benefit === "required_feature");

  for (const option of chargeable) {
    const quote = option.preflight.quote;
    if (!quote || !option.preflight.estimate) continue;
    const cost: SuggestionCost = {
      kind: "quote",
      estimate: option.preflight.estimate,
      maxCost: quote.maxCost,
      expiresAt: quote.expiresAt,
    };
    const access = option.preflight.access;

    let benefit: SuggestionBenefitCode | null = null;
    let detail: string | null = null;
    if (!selected) {
      if (freeLackedFeature) {
        benefit = "required_feature";
        detail = freeLackedFeature.detail;
      } else if (freeExhaustedElsewhere) {
        benefit = "higher_limits";
      } else {
        benefit = "only_option";
      }
    } else {
      const capacity = usableCapacity(option.preflight);
      const record = successRate(option.candidate.stats);
      if (workloadExceedsFree && capacity > selectedCapacity) {
        benefit = "higher_limits";
        detail = Number.isFinite(selectedCapacity)
          ? `your free option has ${formatCount(selectedCapacity)} left`
          : null;
      } else if (
        record &&
        selectedRecord &&
        record.total >= TRACK_RECORD_SUGGESTION_SAMPLES &&
        selectedRecord.total >= TRACK_RECORD_SUGGESTION_SAMPLES &&
        record.rate >= selectedRecord.rate + TRACK_RECORD_SUGGESTION_MARGIN
      ) {
        benefit = "better_track_record";
      }
    }
    if (!benefit) continue;

    option.explanation = suggestionExplanation(benefit, detail);
    addSuggestion({
      candidate: option.candidate,
      access,
      benefit,
      explanation: option.explanation,
      cost,
      requiresEnable: false,
    });
  }

  // 2. An upgrade on a service whose free access ran out or lacks a feature.
  if (!selected || workloadExceedsFree) {
    for (const entry of upgradeable) {
      const offer = planSuggestionFor(entry.candidate, requirements, entry.planId);
      if (!offer || offer.plan.price.status !== "known") continue;
      addSuggestion({
        candidate: entry.candidate,
        access: offer.row.access === "free" ? "included" : (offer.row.access as ServiceSuggestion["access"]),
        benefit: entry.benefit,
        explanation: suggestionExplanation(entry.benefit, entry.detail),
        cost: {
          kind: "plan",
          planName: offer.plan.name,
          priceLabel: formatServicePlanPrice(offer.plan.price),
          upgradeUrl: offer.plan.upgradeUrl,
        },
        requiresEnable: false,
      });
    }
  }

  // 3. A free service the user has not enabled, when nothing free is usable.
  if (!selected) {
    for (const candidate of notEnabled) {
      if (candidate.health !== "ok") continue;
      const row = bestDeclaredRow(candidate, requirements);
      if (!row || row.access !== "free") continue;
      addSuggestion({
        candidate,
        access: "free",
        benefit: "free_alternative",
        explanation: suggestionExplanation("free_alternative", null),
        cost: { kind: "declared", label: row.cost.type === "none" ? "Free" : formatServiceCost(row.cost) },
        requiresEnable: true,
      });
    }
  }

  return {
    requirements,
    selected,
    alternatives: free.slice(1),
    chargeable,
    suggestions,
    excluded,
  };
}

/**
 * The free option to switch to after `failed` could not run, or null. A switch
 * is automatic only when it is provably safe: both tools only read, the first
 * attempt provably did not run, the arguments fit the other tool as written,
 * and the outputs are compatible.
 */
export function findSafeFreeFallback(input: {
  decision: ServiceRoutingDecision;
  failed: { listingId: string; tool: ServiceTool };
  args: Record<string, unknown>;
  failureExecuted: "no" | "unknown";
}): RoutedService | null {
  if (input.failureExecuted !== "no") return null;
  if (input.failed.tool.risk !== "read") return null;

  const options = [input.decision.selected, ...input.decision.alternatives].filter(
    (entry): entry is RoutedService => entry !== null
  );
  return (
    options.find((option) => {
      const { candidate } = option;
      if (candidate.listingId === input.failed.listingId && candidate.tool.id === input.failed.tool.id) return false;
      if (candidate.tool.risk !== "read") return false;
      if (!argumentsFitSchema(input.args, candidate.tool.inputSchema)) return false;
      const wanted = input.failed.tool.outputFormats;
      if (wanted.length > 0 && candidate.tool.outputFormats.length > 0) {
        if (!wanted.some((format) => formatMatches(candidate.tool.outputFormats, format))) return false;
      }
      return true;
    }) ?? null
  );
}
