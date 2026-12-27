import { z } from "zod";
import type {
  BusinessListingAccessPolicy,
  BusinessListingConnectionCheck,
  BusinessListingIntegration,
  BusinessListingKind,
  BusinessListingPricingModel,
  BusinessListingRecord,
  BusinessListingService,
  BusinessListingServiceHealth,
  BusinessListingStatus,
} from "@/lib/firebase/schema";
import {
  SERVICE_SETUP_FORMAT,
  SERVICE_SETUP_VERSION,
  evaluateServiceDefinitionReadiness,
  serviceCredentialsSchema,
  serviceDefinitionSchema,
  type ServiceDefinition,
  type ServiceReadinessIssue,
} from "./setup-package";
import { deriveListingPricingFromService } from "./setup-import";

export const businessListingKindSchema = z.enum(["app", "webapp", "website", "tool", "service"]);
export const businessListingPricingModelSchema = z.enum([
  "free",
  "freemium",
  "paid",
  "subscription",
]);
export const businessListingBillingPeriodSchema = z.enum(["monthly", "yearly", "one_time"]);

/** Pricing models that must carry a price; `free` never does. */
const PRICED_MODELS: BusinessListingPricingModel[] = ["freemium", "paid", "subscription"];

const priceAmountSchema = z
  .number()
  .finite()
  .nonnegative()
  .max(1_000_000, "Price must be 1,000,000 or less.");

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Currency must be a three-letter ISO 4217 code.");

const positiveIntSchema = z
  .number()
  .int("Enter a whole number.")
  .positive("Enter a number above zero.")
  .max(10_000_000);

/**
 * What a Rearvy user gets for the price, and how hard they may hit the
 * business. Every field is optional: a business that only wants "totally free,
 * no limits" sends nothing here.
 */
export const businessListingAccessPolicySchema = z.object({
  billingPeriod: businessListingBillingPeriodSchema.nullable().optional(),
  includedCredits: positiveIntSchema.nullable().optional(),
  rateLimitPerMinute: positiveIntSchema.nullable().optional(),
  rateLimitPerDay: positiveIntSchema.nullable().optional(),
});

/**
 * Quick Connect. A business hands Rearvy an endpoint, a key, a prompt telling
 * the agent when to call it, and a guide describing what comes back. That is
 * the whole integration — no manifest, no adapter, no OAuth client.
 */
export const businessListingIntegrationSchema = z.object({
  endpointUrl: z
    .string()
    .trim()
    .url("Enter the full endpoint URL, including https://")
    .max(2048)
    .refine(
      (value) => value.startsWith("https://") || value.startsWith("http://"),
      "Endpoint must start with http:// or https://"
    ),
  authHeader: z.string().trim().min(1).max(64).default("Authorization"),
  authScheme: z.string().trim().max(32).nullable().optional(),
  /**
   * Omitted leaves a stored key untouched; an empty string clears it. The
   * route encrypts the value — it never reaches this module in the clear.
   */
  apiKey: z.string().max(4096).optional(),
  /** Same keep / clear / replace rule as `apiKey`; used by setup-package services. */
  signingSecret: z.string().max(512).optional(),
  agentPrompt: z
    .string()
    .trim()
    .min(20, "Tell the agent in at least 20 characters when to call this business.")
    .max(4000),
  guide: z
    .string()
    .trim()
    .min(40, "The guide needs at least 40 characters to be useful to an agent.")
    .max(20_000),
});

/**
 * The service half of a listing imported from a setup package. Secrets never
 * travel in it: the API key and signing secret ride on `integration`.
 */
export const businessListingServiceInputSchema = z.object({
  definition: serviceDefinitionSchema,
  /** When the owner pasted the package; informational only. */
  importedAt: z
    .string()
    .trim()
    .max(40)
    .refine((value) => !Number.isNaN(Date.parse(value)), "importedAt must be an ISO 8601 timestamp.")
    .optional(),
});

/**
 * A listing as the business dashboard submits it. Pricing is validated as a
 * unit: a paid listing without a price would show up in the catalogue as "paid
 * — no price", which is worse than refusing the submission.
 *
 * A listing that carries a service definition takes its headline price from
 * the definition's plans instead (see `normalizeListingPricing`), so an
 * undecided plan price is allowed in the draft — readiness keeps it out of
 * review until the owner decides it.
 */
export const businessListingInputSchema = z
  .object({
    name: z.string().trim().min(2, "Name must be at least 2 characters.").max(80),
    kind: businessListingKindSchema,
    url: z
      .string()
      .trim()
      .url("Enter a full URL, including https://")
      .max(2048)
      .refine(
        (value) => value.startsWith("https://") || value.startsWith("http://"),
        "URL must start with http:// or https://"
      ),
    category: z.string().trim().min(2, "Category must be at least 2 characters.").max(60),
    description: z
      .string()
      .trim()
      .min(20, "Describe the offering in at least 20 characters.")
      .max(1200),
    pricingModel: businessListingPricingModelSchema,
    priceAmount: priceAmountSchema.nullable().optional(),
    priceCurrency: currencySchema.nullable().optional(),
    priceNote: z.string().trim().max(120).nullable().optional(),
    accessPolicy: businessListingAccessPolicySchema.optional(),
    integration: businessListingIntegrationSchema.nullable().optional(),
    connectorId: z.string().trim().max(120).nullable().optional(),
    service: businessListingServiceInputSchema.nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.service) {
      if (!value.integration) {
        ctx.addIssue({
          code: "custom",
          path: ["integration"],
          message: "A service needs its endpoint and credentials. Paste the setup result again.",
        });
      } else if (!value.integration.endpointUrl.startsWith("https://")) {
        ctx.addIssue({
          code: "custom",
          path: ["integration", "endpointUrl"],
          message: "A service endpoint must use HTTPS.",
        });
      }
      // Pricing comes from the service's plans, not from these fields.
      return;
    }

    if (!PRICED_MODELS.includes(value.pricingModel)) return;
    if (typeof value.priceAmount !== "number") {
      ctx.addIssue({
        code: "custom",
        path: ["priceAmount"],
        message: "A price is required unless the listing is free.",
      });
      return;
    }
    if (value.priceAmount <= 0) {
      ctx.addIssue({
        code: "custom",
        path: ["priceAmount"],
        message: "A paid listing needs a price above zero.",
      });
    }
    if (!value.priceCurrency) {
      ctx.addIssue({
        code: "custom",
        path: ["priceCurrency"],
        message: "Select the currency the price is charged in.",
      });
    }
    if (!value.accessPolicy?.billingPeriod) {
      ctx.addIssue({
        code: "custom",
        path: ["accessPolicy", "billingPeriod"],
        message: "Say whether the price is charged monthly or once.",
      });
    }
  });

export type BusinessListingInput = z.infer<typeof businessListingInputSchema>;

/** An API key already encrypted by the route layer. */
export interface EncryptedSecret {
  enc: string;
  iv: string;
}

/**
 * The listing shape every route returns and the dashboard renders. It is the
 * stored record with the encrypted key replaced by `has_api_key`, so no
 * response can leak a business's credential.
 */
export interface PublicBusinessListing {
  id: string;
  owner_user_id: string;
  name: string;
  kind: BusinessListingKind;
  url: string;
  category: string;
  description: string;
  pricing_model: BusinessListingPricingModel;
  price_amount: number | null;
  price_currency: string | null;
  price_note: string | null;
  access_policy: BusinessListingAccessPolicy;
  integration: {
    endpoint_url: string;
    auth_header: string;
    auth_scheme: string | null;
    has_api_key: boolean;
    has_signing_secret: boolean;
    agent_prompt: string;
    guide: string;
  } | null;
  connector_id: string | null;
  service: PublicListingService | null;
  /** `manifest` when registered from the business's /.well-known/rearvy-service.json. */
  source: "dashboard" | "manifest";
  /** The last manifest fetch, for a manifest-registered service. */
  manifest: {
    url: string;
    fetched_at: string;
    last_error: string | null;
    has_pending_change: boolean;
  } | null;
  status: BusinessListingStatus;
  created_at: Date | string;
  updated_at: Date | string;
}

/** The service block as the owner's dashboard sees it: no salt, no secrets. */
export interface PublicListingService {
  package_version: string;
  imported_at: string;
  definition: ServiceDefinition | null;
  connection_check: BusinessListingConnectionCheck | null;
  health: BusinessListingServiceHealth | null;
  readiness: {
    ready: boolean;
    issues: ServiceReadinessIssue[];
  };
}

/**
 * Collapses the pricing fields for storage. Free listings drop any price the
 * form left behind so a listing can never read as "free" and carry a charge.
 */
export function normalizeListingPricing(input: BusinessListingInput) {
  if (input.service) {
    const derived = deriveListingPricingFromService(input.service.definition);
    return {
      pricing_model: derived.pricingModel,
      price_amount: derived.priceAmount,
      price_currency: derived.priceCurrency,
      price_note: derived.priceNote,
    } as const;
  }

  if (!PRICED_MODELS.includes(input.pricingModel)) {
    return {
      pricing_model: input.pricingModel,
      price_amount: null,
      price_currency: null,
      price_note: null,
    } as const;
  }

  return {
    pricing_model: input.pricingModel,
    price_amount: input.priceAmount ?? null,
    price_currency: input.priceCurrency ?? null,
    price_note: input.priceNote?.trim() ? input.priceNote.trim() : null,
  } as const;
}

/**
 * A free listing has no billing period to speak of, so one is never stored for
 * it — but included credits and rate limits still apply, because "free" and
 * "unlimited" are different offers.
 *
 * A service's allowances and limits are declared per tool and per plan, so its
 * listing-level policy carries only the headline plan's billing period.
 */
export function normalizeAccessPolicy(input: BusinessListingInput): BusinessListingAccessPolicy {
  if (input.service) {
    return {
      billing_period: deriveListingPricingFromService(input.service.definition).billingPeriod,
      included_credits: null,
      rate_limit_per_minute: null,
      rate_limit_per_day: null,
    };
  }

  const policy = input.accessPolicy ?? {};
  const isPriced = PRICED_MODELS.includes(input.pricingModel);

  return {
    billing_period: isPriced ? policy.billingPeriod ?? null : null,
    included_credits: policy.includedCredits ?? null,
    rate_limit_per_minute: policy.rateLimitPerMinute ?? null,
    rate_limit_per_day: policy.rateLimitPerDay ?? null,
  };
}

/**
 * Builds the stored integration block. The caller supplies the already
 * encrypted key so this module stays free of crypto and env dependencies and
 * can be unit tested without an encryption key.
 */
export function normalizeIntegration(
  input: BusinessListingInput,
  apiKeySecret: EncryptedSecret | null,
  signingSecret: EncryptedSecret | null = null
): BusinessListingIntegration | null {
  if (!input.integration) return null;

  return {
    endpoint_url: input.integration.endpointUrl,
    auth_header: input.integration.authHeader,
    auth_scheme: input.integration.authScheme?.trim()
      ? input.integration.authScheme.trim()
      : null,
    api_key_enc: apiKeySecret?.enc ?? null,
    api_key_iv: apiKeySecret?.iv ?? null,
    agent_prompt: input.integration.agentPrompt,
    guide: input.integration.guide,
    // Only services carry a signing secret; plain Quick Connect listings keep
    // exactly the shape they always had.
    ...(input.service || signingSecret
      ? { signing_secret_enc: signingSecret?.enc ?? null, signing_secret_iv: signingSecret?.iv ?? null }
      : {}),
  };
}

type SecretAction = { action: "keep" } | { action: "clear" } | { action: "replace"; value: string };

function resolveSecretAction(raw: string | undefined): SecretAction {
  if (raw === undefined) return { action: "keep" };
  const trimmed = raw.trim();
  if (trimmed === "") return { action: "clear" };
  return { action: "replace", value: trimmed };
}

/**
 * Works out which key a write should end up storing.
 *
 * An omitted `apiKey` keeps whatever is already stored, an empty string clears
 * it, and any other value replaces it. Without this rule an edit to the guide
 * would silently wipe the business's credential.
 */
export function resolveApiKeyAction(input: BusinessListingInput): SecretAction {
  return resolveSecretAction(input.integration?.apiKey);
}

/** The same keep / clear / replace rule for a service's signing secret. */
export function resolveSigningSecretAction(input: BusinessListingInput): SecretAction {
  return resolveSecretAction(input.integration?.signingSecret);
}

/**
 * Applies the setup package's credential rules to a service's replacement
 * key or secret on the server, so a request that skipped the dashboard cannot
 * store a placeholder or a guessable signing secret.
 */
export function validateServiceCredentialInput(input: BusinessListingInput): string[] {
  if (!input.service || !input.integration) return [];
  const errors: string[] = [];
  const apiKey = resolveApiKeyAction(input);
  const signingSecret = resolveSigningSecretAction(input);

  if (apiKey.action === "replace") {
    const parsed = serviceCredentialsSchema.shape.apiKey.safeParse(apiKey.value);
    if (!parsed.success) errors.push(...parsed.error.issues.map((issue) => issue.message));
  }
  if (signingSecret.action === "replace") {
    const parsed = serviceCredentialsSchema.shape.signingSecret.safeParse(signingSecret.value);
    if (!parsed.success) errors.push(...parsed.error.issues.map((issue) => issue.message));
  }
  if (
    apiKey.action === "replace" &&
    signingSecret.action === "replace" &&
    apiKey.value === signingSecret.value
  ) {
    errors.push("The signing secret must be different from the API key.");
  }
  return errors;
}

/** Server-held state for the service block that never comes from the client. */
export interface ListingServiceStorage {
  /** Encrypted salt for opaque user references; generated once per service. */
  userRefSalt?: EncryptedSecret | null;
  signingSecret?: EncryptedSecret | null;
  connectionCheck?: BusinessListingConnectionCheck | null;
  health?: BusinessListingServiceHealth | null;
  importedAt?: string | null;
}

export function normalizeService(
  input: BusinessListingInput,
  storage: ListingServiceStorage,
  now: string
): BusinessListingService | null {
  if (!input.service) return null;
  return {
    package_format: SERVICE_SETUP_FORMAT,
    package_version: SERVICE_SETUP_VERSION,
    imported_at: input.service.importedAt ?? storage.importedAt ?? now,
    definition: input.service.definition as unknown as Record<string, unknown>,
    user_ref_salt_enc: storage.userRefSalt?.enc ?? null,
    user_ref_salt_iv: storage.userRefSalt?.iv ?? null,
    connection_check: storage.connectionCheck ?? null,
    health: storage.health ?? null,
  };
}

/** Builds the stored document for a newly created listing. */
export function buildListingRecord(
  ownerUserId: string,
  input: BusinessListingInput,
  apiKeySecret: EncryptedSecret | null = null,
  service: ListingServiceStorage = {},
  now = new Date().toISOString()
): Omit<BusinessListingRecord, "id"> {
  return {
    owner_user_id: ownerUserId,
    name: input.name,
    kind: input.kind,
    url: input.url,
    category: input.category,
    description: input.description,
    // Includes pricing_model: a service derives it from its plans.
    ...normalizeListingPricing(input),
    access_policy: normalizeAccessPolicy(input),
    integration: normalizeIntegration(input, apiKeySecret, service.signingSecret ?? null),
    ...(input.service ? { service: normalizeService(input, service, now) } : {}),
    connector_id: input.connectorId?.trim() ? input.connectorId.trim() : null,
    status: "draft",
    created_at: now,
    updated_at: now,
  };
}

/** Builds the field updates for an edited listing, preserving its status. */
export function buildListingUpdate(
  input: BusinessListingInput,
  apiKeySecret: EncryptedSecret | null = null,
  service: ListingServiceStorage = {},
  now = new Date().toISOString()
): Partial<BusinessListingRecord> {
  return {
    name: input.name,
    kind: input.kind,
    url: input.url,
    category: input.category,
    description: input.description,
    // Includes pricing_model: a service derives it from its plans.
    ...normalizeListingPricing(input),
    access_policy: normalizeAccessPolicy(input),
    integration: normalizeIntegration(input, apiKeySecret, service.signingSecret ?? null),
    service: normalizeService(input, service, now),
    connector_id: input.connectorId?.trim() ? input.connectorId.trim() : null,
    updated_at: now,
  };
}

const REVIEWED_STATUSES: BusinessListingStatus[] = ["published", "submitted"];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * JSON with object keys sorted at every depth. Firestore does not promise to
 * return map keys in the order they were written, so comparing a stored
 * document with a freshly built one must not depend on key order.
 */
export function canonicalJson(value: unknown): string {
  const normalize = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(normalize);
    const record = asRecord(entry);
    if (!record) return entry === undefined ? null : entry;
    return Object.fromEntries(
      Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map((key) => [key, normalize(record[key])])
    );
  };
  return JSON.stringify(normalize(value) ?? null);
}

/**
 * Credentials and Rearvy's own verification state are not reviewed content:
 * rotating a key or re-running a check alone does not send a listing back for
 * review. Everything a reader or the runtime relies on still does.
 */
function reviewedContent(key: string, value: unknown) {
  const record = asRecord(value);
  if (!record) return value;
  if (key === "integration") {
    const {
      api_key_enc: _enc,
      api_key_iv: _iv,
      signing_secret_enc: _signing,
      signing_secret_iv: _signingIv,
      ...rest
    } = record;
    return rest;
  }
  if (key === "service") {
    return { package_version: record.package_version, definition: record.definition };
  }
  return value;
}

function listingContentChanged(
  existing: Omit<BusinessListingRecord, "id">,
  updates: Partial<BusinessListingRecord>
) {
  return Object.entries(updates).some(([key, value]) => {
    if (key === "updated_at" || key === "status") return false;
    const current = (existing as Record<string, unknown>)[key];
    return canonicalJson(reviewedContent(key, value)) !== canonicalJson(reviewedContent(key, current));
  });
}

/**
 * Everything a connection check verifies: the endpoint, how the key is sent,
 * the credential ciphertexts (which change whenever a credential is replaced),
 * and the declared tools and pricing the check compared against. Used only for
 * equality, never stored.
 */
export function serviceConfigSnapshot(
  record: Pick<BusinessListingRecord, "integration"> & { service?: BusinessListingService | null }
): string {
  const integration = record.integration;
  return canonicalJson({
    endpoint: integration?.endpoint_url ?? null,
    header: integration?.auth_header ?? null,
    scheme: integration?.auth_scheme ?? null,
    key: [integration?.api_key_enc ?? null, integration?.api_key_iv ?? null],
    signing: [integration?.signing_secret_enc ?? null, integration?.signing_secret_iv ?? null],
    definition: record.service?.definition ?? null,
  });
}

/** True when an edit invalidates the last connection check. */
export function serviceConnectionConfigChanged(
  existing: Pick<BusinessListingRecord, "integration"> & { service?: BusinessListingService | null },
  next: Pick<BusinessListingRecord, "integration"> & { service?: BusinessListingService | null }
) {
  return serviceConfigSnapshot(existing) !== serviceConfigSnapshot(next);
}

/** Re-validates a stored definition; null when it no longer passes today's rules. */
export function readStoredServiceDefinition(
  service: BusinessListingService | null | undefined
): ServiceDefinition | null {
  if (!service) return null;
  const parsed = serviceDefinitionSchema.safeParse(service.definition);
  return parsed.success ? parsed.data : null;
}

/**
 * Everything that must be true before a service can be submitted for review:
 * no undecided business terms, both credentials stored, and a passing
 * connection check against exactly the current configuration.
 */
export function evaluateListingServiceReadiness(
  record: Pick<BusinessListingRecord, "integration"> & { service?: BusinessListingService | null }
): { ready: boolean; issues: ServiceReadinessIssue[] } {
  const service = record.service;
  if (!service) return { ready: true, issues: [] };

  const definition = readStoredServiceDefinition(service);
  if (!definition) {
    return {
      ready: false,
      issues: [
        {
          code: "definition_invalid",
          message: "The stored service definition no longer passes validation. Paste an updated setup result.",
        },
      ],
    };
  }

  const issues = [...evaluateServiceDefinitionReadiness(definition)];
  const integration = record.integration;
  if (!integration?.api_key_enc || !integration.signing_secret_enc) {
    issues.push({
      code: "credentials_missing",
      message: "Add the service's API key and signing secret from the setup result.",
    });
  }
  if (!service.connection_check) {
    issues.push({ code: "connection_unchecked", message: "Run the connection check." });
  } else if (service.connection_check.status !== "passed") {
    issues.push({
      code: "connection_failed",
      message: "The last connection check failed. Fix the problems it found and run it again.",
    });
  }
  if (service.health && service.health.status !== "ok") {
    issues.push({
      code: "service_unhealthy",
      message: service.health.reason ?? "Rearvy stopped using this service. Run the connection check again.",
    });
  }

  return { ready: issues.length === 0, issues };
}

/**
 * A reviewed listing must not keep its public status once its content changes.
 * `/llms.txt`, `/api/public/knowledge` and `/knowledge` serve every `published`
 * listing verbatim, and Rearvy tells readers those were reviewed — so an edit
 * after approval would otherwise swap reviewed text for anything the owner
 * likes. An edit to a `submitted` listing likewise leaves the review queue.
 */
export function resolveListingStatusAfterEdit(
  existing: Omit<BusinessListingRecord, "id">,
  updates: Partial<BusinessListingRecord>
): BusinessListingStatus {
  if (!REVIEWED_STATUSES.includes(existing.status)) return existing.status;
  return listingContentChanged(existing, updates) ? "draft" : existing.status;
}

const SUBMITTABLE_FROM: BusinessListingStatus[] = ["draft", "unlisted", "rejected"];

/** True when the publisher may still hand this listing to the review queue. */
export function canSubmitListing(status: BusinessListingStatus) {
  return SUBMITTABLE_FROM.includes(status);
}

/**
 * What still stops a listing's content from going to review. A plain listing
 * has nothing extra to prove; a service must have every business decision
 * made and a passing connection check against its current configuration.
 */
export function listingSubmissionBlockers(
  record: Pick<BusinessListingRecord, "integration"> & { service?: BusinessListingService | null }
): string[] {
  return evaluateListingServiceReadiness(record).issues.map((issue) => issue.message);
}

const EMPTY_ACCESS_POLICY: BusinessListingAccessPolicy = {
  billing_period: null,
  included_credits: null,
  rate_limit_per_minute: null,
  rate_limit_per_day: null,
};

function publicListingService(
  record: Omit<BusinessListingRecord, "id">
): PublicListingService | null {
  const service = record.service;
  if (!service) return null;
  return {
    package_version: service.package_version,
    imported_at: service.imported_at,
    definition: readStoredServiceDefinition(service),
    connection_check: service.connection_check ?? null,
    health: service.health ?? null,
    readiness: evaluateListingServiceReadiness(record),
  };
}

/** Shapes a stored listing for a response. No credential or salt survives this. */
export function publicListingRecord(
  id: string,
  record: Omit<BusinessListingRecord, "id">
): PublicBusinessListing {
  const integration = record.integration ?? null;

  return {
    id,
    owner_user_id: record.owner_user_id,
    name: record.name,
    kind: record.kind,
    url: record.url,
    category: record.category,
    description: record.description,
    pricing_model: record.pricing_model,
    price_amount: record.price_amount ?? null,
    price_currency: record.price_currency ?? null,
    price_note: record.price_note ?? null,
    access_policy: record.access_policy ?? EMPTY_ACCESS_POLICY,
    integration: integration
      ? {
          endpoint_url: integration.endpoint_url,
          auth_header: integration.auth_header,
          auth_scheme: integration.auth_scheme ?? null,
          has_api_key: Boolean(integration.api_key_enc && integration.api_key_iv),
          has_signing_secret: Boolean(integration.signing_secret_enc && integration.signing_secret_iv),
          agent_prompt: integration.agent_prompt,
          guide: integration.guide,
        }
      : null,
    connector_id: record.connector_id ?? null,
    service: publicListingService(record),
    source: record.source ?? "dashboard",
    manifest: record.service?.manifest
      ? {
          url: record.service.manifest.url,
          fetched_at: record.service.manifest.fetched_at,
          last_error: record.service.manifest.last_error,
          has_pending_change: Boolean(record.service.manifest.pending),
        }
      : null,
    status: record.status,
    created_at: record.created_at,
    updated_at: record.updated_at,
  };
}

/** Human-readable price for a listing, used by the dashboard and catalogue. */
export function formatListingPrice(
  listing: Pick<
    BusinessListingRecord,
    "pricing_model" | "price_amount" | "price_currency" | "price_note"
  > & { access_policy?: BusinessListingAccessPolicy | null }
) {
  if (listing.pricing_model === "free") return "Free";
  if (typeof listing.price_amount !== "number" || !listing.price_currency) {
    return listing.pricing_model === "freemium" ? "Free plan available" : "Paid";
  }

  const amount = Number.isInteger(listing.price_amount)
    ? listing.price_amount.toString()
    : listing.price_amount.toFixed(2);
  const prefix = listing.pricing_model === "freemium" ? "Free plan · from " : "";
  const period =
    listing.access_policy?.billing_period === "monthly"
      ? " / month"
      : listing.access_policy?.billing_period === "yearly"
        ? " / year"
        : listing.access_policy?.billing_period === "one_time"
          ? " one-off"
          : "";
  const note = listing.price_note ? ` ${listing.price_note}` : "";
  return `${prefix}${listing.price_currency} ${amount}${period}${note}`;
}

/**
 * One line summarising what a user actually gets: the credits and the ceiling
 * they run into. Returns null when the business set no limits at all.
 */
export function formatAccessPolicy(policy: BusinessListingAccessPolicy | null | undefined) {
  if (!policy) return null;
  const parts: string[] = [];

  if (typeof policy.included_credits === "number") {
    const period =
      policy.billing_period === "monthly"
        ? " / month"
        : policy.billing_period === "yearly"
          ? " / year"
          : "";
    parts.push(`${policy.included_credits.toLocaleString("en-US")} credits${period}`);
  }
  if (typeof policy.rate_limit_per_minute === "number") {
    parts.push(`${policy.rate_limit_per_minute}/min`);
  }
  if (typeof policy.rate_limit_per_day === "number") {
    parts.push(`${policy.rate_limit_per_day.toLocaleString("en-US")}/day`);
  }

  return parts.length > 0 ? parts.join(" · ") : null;
}
