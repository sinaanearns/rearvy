import { z } from "zod";
import { businessCapabilitySchema } from "@/lib/capabilities/business-capabilities";
import { capabilityRiskSchema, httpsUrlSchema } from "@/lib/rearvy-connectors/manifest";
import { collectConnectorTextIssues } from "@/lib/rearvy-connectors/manifest-text-safety";
import type { BusinessListingKind } from "@/lib/firebase/schema";

/**
 * The versioned package a business's own coding AI returns after running the
 * shared Rearvy setup prompt against the business's codebase.
 *
 * It describes one service end to end: the catalogue listing, the logo, every
 * tool Rearvy may call with its input/output contract and risk, the endpoint
 * and dedicated credentials, the deployment state, and — per tool and per
 * plan — exactly what is free, included, paid, or charged in credits.
 *
 * This module is dependency-light on purpose: the business dashboard validates
 * a pasted package in the browser for immediate feedback, and the API routes
 * validate it again on the server with the same schema.
 *
 * Structural problems (a malformed URL, an unknown enum value, a pricing row
 * pointing at a tool that does not exist) are schema errors and the package is
 * refused. Missing business decisions (an unknown price, an unanswered open
 * question) are not: the package imports into an editable draft and the gaps
 * are reported as readiness blockers, because the owner — not the coding AI —
 * has to decide them. Nothing here ever turns an unknown cost into "free".
 */

export const SERVICE_SETUP_FORMAT = "rearvy.service-setup" as const;
export const SERVICE_SETUP_VERSION = "1.0" as const;
export const SUPPORTED_SERVICE_SETUP_VERSIONS: readonly string[] = [SERVICE_SETUP_VERSION];

/** The wire contract version a service implements; sent on every signed call. */
export const SERVICE_CONTRACT_VERSION = "rearvy.service/1" as const;

/**
 * The public, credential-free form of a setup package that a business serves
 * at `https://<domain>/.well-known/rearvy-service.json`. A listing registered
 * from it keeps the manifest's source and fetch state; Rearvy generates the
 * credentials itself.
 */
export const SERVICE_MANIFEST_FORMAT = "rearvy.service-manifest" as const;
export const SERVICE_MANIFEST_VERSION = "1.0" as const;
export const SERVICE_MANIFEST_PATH = "/.well-known/rearvy-service.json";

const LISTING_KINDS = ["app", "webapp", "website", "tool", "service"] as const satisfies readonly BusinessListingKind[];

const identifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(
    /^[a-z][a-z0-9._-]*$/,
    "Must start with a lowercase letter and contain only a-z, 0-9, '.', '_' or '-'."
  );

const labelSchema = z.string().trim().min(1).max(120);

const positiveIntSchema = z.number().int("Enter a whole number.").positive().max(100_000_000);
const nonNegativeIntSchema = z.number().int("Enter a whole number.").nonnegative().max(100_000_000);

/** Credits may be fractional (e.g. 0.5 credits per page) but never negative. */
const creditAmountSchema = z.number().finite().positive().max(100_000_000);

/** Money is expressed in major units of `currency`, e.g. 1.5 = USD 1.50. */
const moneyAmountSchema = z.number().finite().positive().max(1_000_000);

const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Currency must be a three-letter ISO 4217 code.");

const isoTimestampSchema = z
  .string()
  .trim()
  .max(40)
  .refine((value) => !Number.isNaN(Date.parse(value)), "Must be an ISO 8601 timestamp.");

const mimeTypeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(100)
  .regex(
    /^[a-z0-9][a-z0-9!#$&^_.+-]*\/(?:\*|[a-z0-9][a-z0-9!#$&^_.+-]*)$/,
    "Must be a MIME type such as application/pdf or image/*."
  );

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Must be a 6-digit hex colour, e.g. #2f6fed.");

/**
 * Headers Rearvy sets itself on every signed request. A service cannot move its
 * API key into one of them, or the key would overwrite (or be overwritten by)
 * the signature, the idempotency key, or the transport headers.
 */
const RESERVED_AUTH_HEADERS = new Set([
  "accept",
  "content-length",
  "content-type",
  "host",
  "idempotency-key",
  "user-agent",
  "x-rearvy-signature",
  "x-rearvy-timestamp",
]);

const authHeaderSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{1,64}$/, "Must be an HTTP header name such as Authorization or X-Api-Key.")
  .refine(
    (value) => !RESERVED_AUTH_HEADERS.has(value.toLowerCase()),
    "Rearvy sets this header itself; choose another header for the API key."
  );

const MAX_JSON_SCHEMA_BYTES = 16_384;
const MAX_JSON_SCHEMA_DEPTH = 12;

function jsonDepth(value: unknown, depth = 0): number {
  if (depth > MAX_JSON_SCHEMA_DEPTH) return depth;
  if (Array.isArray(value)) {
    return value.reduce<number>((max, item) => Math.max(max, jsonDepth(item, depth + 1)), depth);
  }
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).reduce<number>(
      (max, item) => Math.max(max, jsonDepth(item, depth + 1)),
      depth
    );
  }
  return depth;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const jsonSchemaFragmentSchema = z
  .record(z.string(), z.unknown())
  .superRefine((value, context) => {
    let serialized = "";
    try {
      serialized = JSON.stringify(value);
    } catch {
      context.addIssue({ code: "custom", message: "Must be plain JSON." });
      return;
    }
    if (serialized.length > MAX_JSON_SCHEMA_BYTES) {
      context.addIssue({
        code: "custom",
        message: `Must be ${MAX_JSON_SCHEMA_BYTES.toLocaleString("en-US")} characters of JSON or fewer.`,
      });
    }
    if (jsonDepth(value) > MAX_JSON_SCHEMA_DEPTH) {
      context.addIssue({ code: "custom", message: "Is nested too deeply." });
    }
  });

/**
 * A tool's input must be a JSON Schema object: the AI SDK exposes it to the
 * model as function parameters, and Rearvy compares two tools' inputs before
 * it ever switches between them.
 */
const toolInputSchemaSchema = jsonSchemaFragmentSchema.superRefine((value, context) => {
  if (value.type !== "object") {
    context.addIssue({ code: "custom", message: 'inputSchema must have "type": "object".' });
    return;
  }
  const properties = value.properties;
  if (properties !== undefined && !isRecord(properties)) {
    context.addIssue({ code: "custom", message: "inputSchema.properties must be an object." });
    return;
  }
  const required = value.required;
  if (required === undefined) return;
  if (!Array.isArray(required) || !required.every((entry) => typeof entry === "string")) {
    context.addIssue({ code: "custom", message: "inputSchema.required must be a list of property names." });
    return;
  }
  const declared = new Set(Object.keys(properties ?? {}));
  const missing = required.filter((name) => !declared.has(name));
  if (missing.length > 0) {
    context.addIssue({
      code: "custom",
      message: `inputSchema.required names properties that are not declared: ${missing.join(", ")}.`,
    });
  }
});

/** Placeholder values a template-following model may emit instead of a real secret. */
const PLACEHOLDER_SECRET_PATTERN =
  /(?:<[^>]*>|\{\{|your[_-]?|replace|placeholder|example|changeme|redacted|x{4,}|\.\.\.|…)/i;

function distinctCharacterCount(value: string) {
  return new Set(value).size;
}

const apiKeySchema = z
  .string()
  .trim()
  .min(16, "The API key must be at least 16 characters.")
  .max(4096)
  .refine((value) => !PLACEHOLDER_SECRET_PATTERN.test(value), "The API key looks like a placeholder.")
  .refine((value) => !/\s/.test(value), "The API key must not contain spaces.");

const signingSecretSchema = z
  .string()
  .trim()
  .min(32, "The signing secret must be at least 32 characters.")
  .max(512)
  .refine((value) => !PLACEHOLDER_SECRET_PATTERN.test(value), "The signing secret looks like a placeholder.")
  .refine((value) => !/\s/.test(value), "The signing secret must not contain spaces.")
  .refine(
    (value) => distinctCharacterCount(value) >= 12,
    "The signing secret is not random enough. Generate at least 32 random bytes."
  );

/**
 * How a tool is charged on a plan. `paid` and `credits` are charged by the
 * service through its own billing. `rearvy_credits` is charged by Rearvy, in
 * US dollars, from the person's purchased Rearvy credits, and paid out to the
 * business as earnings (see lib/developer/service-payment-policy.ts).
 */
export const serviceAccessSchema = z.enum([
  "free",
  "included",
  "paid",
  "credits",
  "rearvy_credits",
  "unavailable",
  "unknown",
]);

export const serviceResetPeriodSchema = z.enum([
  "hour",
  "day",
  "week",
  "month",
  "billing_cycle",
  "never",
]);

export const serviceCostSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({
    type: z.literal("fixed"),
    credits: creditAmountSchema.optional(),
    amount: moneyAmountSchema.optional(),
    currency: currencySchema.optional(),
  }),
  z.object({
    type: z.literal("per_unit"),
    unit: z.string().trim().min(1).max(60),
    credits: creditAmountSchema.optional(),
    amount: moneyAmountSchema.optional(),
    currency: currencySchema.optional(),
  }),
  z.object({
    type: z.literal("calculated"),
    method: z.string().trim().min(10).max(300),
  }),
  z.object({ type: z.literal("unknown") }),
]);

const allowanceSchema = z.object({
  amount: positiveIntSchema,
  unit: z.string().trim().min(1).max(40),
  reset: serviceResetPeriodSchema,
});

const rateLimitSchema = z.object({
  perMinute: positiveIntSchema.nullable().default(null),
  perDay: positiveIntSchema.nullable().default(null),
});

export const SERVICE_RESOLUTIONS = ["480p", "720p", "1080p", "1440p", "2160p", "4320p"] as const;

export const serviceRestrictionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("watermark"), value: z.boolean(), label: labelSchema.optional() }),
  z.object({ kind: z.literal("max_duration_seconds"), value: positiveIntSchema, label: labelSchema.optional() }),
  z.object({ kind: z.literal("max_resolution"), value: z.enum(SERVICE_RESOLUTIONS), label: labelSchema.optional() }),
  z.object({ kind: z.literal("max_file_mb"), value: z.number().finite().positive().max(1_000_000), label: labelSchema.optional() }),
  z.object({ kind: z.literal("max_pages"), value: positiveIntSchema, label: labelSchema.optional() }),
  z.object({
    kind: z.literal("formats"),
    value: z.array(z.string().trim().toLowerCase().min(1).max(20)).min(1).max(30),
    label: labelSchema.optional(),
  }),
  z.object({
    kind: z.literal("models"),
    value: z.array(z.string().trim().min(1).max(80)).min(1).max(30),
    label: labelSchema.optional(),
  }),
  z.object({ kind: z.literal("other"), label: labelSchema }),
]);

export const serviceToolSchema = z.object({
  id: identifierSchema,
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(10).max(500),
  risk: capabilityRiskSchema,
  capabilities: z.array(businessCapabilitySchema).min(1).max(5),
  inputSchema: toolInputSchemaSchema,
  outputSchema: jsonSchemaFragmentSchema.default({ type: "object" }),
  inputFormats: z.array(mimeTypeSchema).max(30).default([]),
  outputFormats: z.array(mimeTypeSchema).max(30).default([]),
  execution: z
    .object({
      mode: z.enum(["sync", "job"]),
      typicalSeconds: positiveIntSchema.max(86_400).nullable().default(null),
    })
    .default({ mode: "sync", typicalSeconds: null }),
  upstreamProviderIds: z.array(identifierSchema).max(10).default([]),
});

export const servicePlanPriceSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("free") }),
  z.object({
    status: z.literal("known"),
    amount: moneyAmountSchema,
    currency: currencySchema,
    period: z.enum(["month", "year", "one_time"]),
  }),
  z.object({ status: z.literal("unknown") }),
]);

export const servicePlanSchema = z.object({
  id: identifierSchema,
  name: z.string().trim().min(1).max(60),
  type: z.enum(["free", "paid"]),
  price: servicePlanPriceSchema,
  upgradeUrl: httpsUrlSchema.nullable().default(null),
  credits: z
    .object({
      unit: z.string().trim().min(1).max(40),
      included: nonNegativeIntSchema,
      reset: serviceResetPeriodSchema,
    })
    .nullable()
    .default(null),
});

export const serviceToolPricingSchema = z.object({
  toolId: identifierSchema,
  planId: identifierSchema,
  access: serviceAccessSchema,
  cost: serviceCostSchema,
  allowance: allowanceSchema.nullable().default(null),
  rateLimit: rateLimitSchema.nullable().default(null),
  features: z
    .object({
      included: z.array(labelSchema).max(20).default([]),
      paid: z.array(labelSchema).max(20).default([]),
    })
    .default({ included: [], paid: [] }),
  restrictions: z.array(serviceRestrictionSchema).max(20).default([]),
});

export const serviceUpstreamProviderSchema = z.object({
  id: identifierSchema,
  name: z.string().trim().min(1).max(80),
  access: z.enum(["free_tier", "paid", "self_hosted", "unknown"]),
  productionUse: z.enum(["allowed", "not_allowed", "unknown"]),
  limits: z
    .object({
      perMinute: positiveIntSchema.nullable().default(null),
      perDay: positiveIntSchema.nullable().default(null),
      notes: z.string().trim().max(300).nullable().default(null),
    })
    .default({ perMinute: null, perDay: null, notes: null }),
  termsUrl: httpsUrlSchema.nullable().default(null),
});

export const serviceDeploymentSchema = z.object({
  status: z.enum(["deployed", "staging", "not_deployed"]),
  environment: z.string().trim().max(60).nullable().default(null),
  testedAt: isoTimestampSchema.nullable().default(null),
  testSummary: z.string().trim().max(500).nullable().default(null),
});

export const serviceBrandingSchema = z.object({
  logoUrl: httpsUrlSchema,
  accentColor: hexColorSchema.nullable().default(null),
});

/**
 * Everything about a service that is not a secret and not a catalogue basic.
 * This is what the listing stores, what the draft lets the owner edit, and
 * what the runtime reads. Credentials never live in it.
 */
const serviceDefinitionShape = {
  branding: serviceBrandingSchema,
  deployment: serviceDeploymentSchema,
  tools: z.array(serviceToolSchema).min(1, "Declare at least one tool.").max(50),
  plans: z.array(servicePlanSchema).min(1, "Declare at least one plan.").max(20),
  toolPricing: z.array(serviceToolPricingSchema).max(1000),
  sharedLimits: rateLimitSchema.default({ perMinute: null, perDay: null }),
  upstreamProviders: z.array(serviceUpstreamProviderSchema).max(20).default([]),
  commercialSources: z
    .array(
      z.object({
        kind: z.enum(["code", "config", "owner", "provider_docs"]),
        reference: z.string().trim().min(1).max(300),
      })
    )
    .max(50)
    .default([]),
  openQuestions: z
    .array(
      // A coding AI often writes a plain sentence; accept it as the question.
      z.preprocess(
        (item) =>
          typeof item === "string"
            ? { topic: "Open question", question: item.trim().slice(0, 500) }
            : item,
        z.object({
          topic: z.string().trim().min(1).max(120),
          question: z.string().trim().min(5).max(500),
        })
      )
    )
    .max(30)
    .default([]),
};

type ServiceDefinitionShapeOutput = z.infer<z.ZodObject<typeof serviceDefinitionShape>>;

function isChargeableAccess(access: ServiceAccess) {
  return access === "paid" || access === "credits" || access === "rearvy_credits";
}

/**
 * Pricing rows must be internally consistent. A free row never carries a
 * charge; a paid row is priced in money and a credits row in credits; and a row
 * whose access is unknown must not claim to know its cost either.
 */
function refinePricingRow(
  row: ServiceToolPricing,
  path: (string | number)[],
  context: z.RefinementCtx
) {
  const issue = (message: string, suffix: (string | number)[] = []) =>
    context.addIssue({ code: "custom", path: [...path, ...suffix], message });

  const { access, cost } = row;
  if (access === "free" || access === "included" || access === "unavailable") {
    if (cost.type !== "none") {
      issue(`A '${access}' row cannot carry a cost. Use cost {"type":"none"}.`, ["cost"]);
    }
    return;
  }

  if (access === "unknown") {
    if (cost.type !== "unknown") {
      issue('When access is unknown, the cost must be {"type":"unknown"} too.', ["cost"]);
    }
    return;
  }

  if (cost.type === "none") {
    issue(`A '${access}' row must say what it costs, or use {"type":"unknown"}.`, ["cost"]);
    return;
  }

  if (cost.type === "fixed" || cost.type === "per_unit") {
    const hasCredits = typeof cost.credits === "number";
    const hasAmount = typeof cost.amount === "number";
    if (hasCredits === hasAmount) {
      issue("Give exactly one of credits or amount.", ["cost"]);
      return;
    }
    if (access === "credits" && !hasCredits) {
      issue("A 'credits' row must be priced in credits.", ["cost", "credits"]);
    }
    if (access === "paid" && !hasAmount) {
      issue("A 'paid' row must be priced in money (amount and currency).", ["cost", "amount"]);
    }
    if (access === "rearvy_credits" && (!hasAmount || cost.currency !== "USD")) {
      issue("A 'rearvy_credits' row is priced in US dollars: an amount with currency USD.", ["cost"]);
    }
    if (hasAmount && !cost.currency) {
      issue("A money amount needs its currency.", ["cost", "currency"]);
    }
    if (hasCredits && cost.currency) {
      issue("A credit cost has no currency.", ["cost", "currency"]);
    }
  }
}

function refineServiceDefinition(value: ServiceDefinitionShapeOutput, context: z.RefinementCtx) {
  const toolIds = value.tools.map((tool) => tool.id);
  if (new Set(toolIds).size !== toolIds.length) {
    context.addIssue({ code: "custom", path: ["tools"], message: "Tool IDs must be unique." });
  }

  const planIds = value.plans.map((plan) => plan.id);
  if (new Set(planIds).size !== planIds.length) {
    context.addIssue({ code: "custom", path: ["plans"], message: "Plan IDs must be unique." });
  }

  const providerIds = value.upstreamProviders.map((provider) => provider.id);
  if (new Set(providerIds).size !== providerIds.length) {
    context.addIssue({
      code: "custom",
      path: ["upstreamProviders"],
      message: "Upstream provider IDs must be unique.",
    });
  }

  value.plans.forEach((plan, index) => {
    if (plan.type === "free" && plan.price.status !== "free") {
      context.addIssue({
        code: "custom",
        path: ["plans", index, "price"],
        message: 'A free plan must have price {"status":"free"}.',
      });
    }
    if (plan.type === "paid" && plan.price.status === "free") {
      context.addIssue({
        code: "custom",
        path: ["plans", index, "price"],
        message: 'A paid plan cannot be priced as free. Use {"status":"unknown"} if the price is not decided.',
      });
    }
  });

  const knownTools = new Set(toolIds);
  const toolById = new Map(value.tools.map((tool) => [tool.id, tool]));
  const planById = new Map(value.plans.map((plan) => [plan.id, plan]));
  const seenPairs = new Set<string>();

  value.toolPricing.forEach((row, index) => {
    const path = ["toolPricing", index];
    if (!knownTools.has(row.toolId)) {
      context.addIssue({
        code: "custom",
        path: [...path, "toolId"],
        message: `toolPricing references an undeclared tool '${row.toolId}'.`,
      });
    }
    const plan = planById.get(row.planId);
    if (!plan) {
      context.addIssue({
        code: "custom",
        path: [...path, "planId"],
        message: `toolPricing references an undeclared plan '${row.planId}'.`,
      });
    }
    const pairKey = `${row.toolId}\u0000${row.planId}`;
    if (seenPairs.has(pairKey)) {
      context.addIssue({
        code: "custom",
        path,
        message: `Pricing for tool '${row.toolId}' on plan '${row.planId}' is declared twice.`,
      });
    }
    seenPairs.add(pairKey);

    if (plan && row.access === "included" && plan.type !== "paid") {
      context.addIssue({
        code: "custom",
        path: [...path, "access"],
        message: "'included' means included in a paid plan. On a free plan use 'free'.",
      });
    }

    // Rearvy settles a Rearvy-credits payment against the receipt of the run.
    // A background job's receipt arrives later, which this version does not
    // settle, so such tools keep their own billing for now.
    if (row.access === "rearvy_credits" && toolById.get(row.toolId)?.execution.mode === "job") {
      context.addIssue({
        code: "custom",
        path: [...path, "access"],
        message: "Rearvy credits can pay only for tools that run synchronously, not background jobs.",
      });
    }

    refinePricingRow(row, path, context);
  });

  const knownProviders = new Set(providerIds);
  value.tools.forEach((tool, index) => {
    for (const providerId of tool.upstreamProviderIds) {
      if (!knownProviders.has(providerId)) {
        context.addIssue({
          code: "custom",
          path: ["tools", index, "upstreamProviderIds"],
          message: `Tool '${tool.id}' references an undeclared upstream provider '${providerId}'.`,
        });
      }
    }
  });

  // Tool and plan copy reaches the model's tool list and the chat display, so
  // it gets the same injection and impersonation checks as connector manifests.
  const textIssues = collectConnectorTextIssues([
    ...value.tools.flatMap((tool, index) => [
      { field: `tools[${index}].name`, value: tool.name },
      { field: `tools[${index}].description`, value: tool.description },
    ]),
    ...value.plans.map((plan, index) => ({ field: `plans[${index}].name`, value: plan.name })),
    ...value.toolPricing.flatMap((row, index) => [
      ...row.features.included.map((label, featureIndex) => ({
        field: `toolPricing[${index}].features.included[${featureIndex}]`,
        value: label,
      })),
      ...row.features.paid.map((label, featureIndex) => ({
        field: `toolPricing[${index}].features.paid[${featureIndex}]`,
        value: label,
      })),
      ...row.restrictions.flatMap((restriction, restrictionIndex) =>
        restriction.label
          ? [
              {
                field: `toolPricing[${index}].restrictions[${restrictionIndex}].label`,
                value: restriction.label,
              },
            ]
          : []
      ),
    ]),
  ]);
  for (const message of textIssues) {
    context.addIssue({ code: "custom", path: ["tools"], message });
  }
}

export const serviceDefinitionSchema = z
  .object(serviceDefinitionShape)
  .superRefine(refineServiceDefinition);

export const serviceSetupListingSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(80),
  kind: z.enum(LISTING_KINDS),
  url: httpsUrlSchema,
  category: z.string().trim().min(2, "Category must be at least 2 characters.").max(60),
  description: z
    .string()
    .trim()
    .min(20, "Describe the service in at least 20 characters.")
    .max(1200),
});

export const serviceConnectionSchema = z.object({
  endpointUrl: httpsUrlSchema,
  authHeader: authHeaderSchema.default("Authorization"),
  /** Prefix for the key value, e.g. `Bearer`. Null for a bare key. */
  authScheme: z
    .string()
    .trim()
    .max(32)
    .regex(/^[A-Za-z0-9._-]*$/, "The auth scheme must be a single word such as Bearer.")
    .nullable()
    .default("Bearer"),
});

export const serviceCredentialsSchema = z.object({
  apiKey: apiKeySchema,
  signingSecret: signingSecretSchema,
});

/**
 * The whole package as the coding AI returns it. Flat on purpose — it is
 * easier for a model to fill in than a nested envelope — and split on import
 * into the listing basics, the connection, the credentials, and the stored
 * service definition.
 */
export const serviceSetupPackageSchema = z
  .object({
    format: z.literal(SERVICE_SETUP_FORMAT),
    version: z.literal(SERVICE_SETUP_VERSION),
    generatedAt: isoTimestampSchema.nullable().default(null),
    listing: serviceSetupListingSchema,
    connection: serviceConnectionSchema,
    credentials: serviceCredentialsSchema,
    ...serviceDefinitionShape,
  })
  .superRefine((value, context) => {
    refineServiceDefinition(value, context);

    const nameIssues = collectConnectorTextIssues([
      { field: "listing.name", value: value.listing.name },
    ]);
    for (const message of nameIssues) {
      context.addIssue({ code: "custom", path: ["listing", "name"], message });
    }

    if (value.credentials.apiKey === value.credentials.signingSecret) {
      context.addIssue({
        code: "custom",
        path: ["credentials", "signingSecret"],
        message: "The signing secret must be different from the API key.",
      });
    }
  });

/**
 * A served manifest. Strict, so a manifest that still carries `credentials`
 * (or anything else unexpected) is refused rather than silently stripped: a
 * business that published its secrets must hear about it.
 */
export const serviceManifestSchema = z
  .object({
    format: z.literal(SERVICE_MANIFEST_FORMAT),
    version: z.literal(SERVICE_MANIFEST_VERSION),
    generatedAt: isoTimestampSchema.nullable().default(null),
    listing: serviceSetupListingSchema,
    connection: serviceConnectionSchema,
    ...serviceDefinitionShape,
  })
  .strict()
  .superRefine((value, context) => {
    refineServiceDefinition(value, context);
    for (const message of collectConnectorTextIssues([
      { field: "listing.name", value: value.listing.name },
    ])) {
      context.addIssue({ code: "custom", path: ["listing", "name"], message });
    }
  });

export type ServiceManifest = z.infer<typeof serviceManifestSchema>;

/** True when `host` is `domain` itself or one of its subdomains. */
export function hostIsOnDomain(host: string, domain: string): boolean {
  const h = host.toLowerCase();
  const d = domain.toLowerCase();
  return h === d || h.endsWith(`.${d}`);
}

/**
 * Every URL in a manifest must live on the domain whose ownership was proven.
 * Otherwise a site could register a service that points Rearvy, and the
 * credentials Rearvy generates, at someone else's server.
 */
export function manifestDomainIssues(manifest: ServiceManifest, domain: string): string[] {
  const urls: { field: string; value: string | null }[] = [
    { field: "connection.endpointUrl", value: manifest.connection.endpointUrl },
    { field: "listing.url", value: manifest.listing.url },
    { field: "branding.logoUrl", value: manifest.branding.logoUrl ?? null },
  ];
  const issues: string[] = [];
  for (const { field, value } of urls) {
    if (!value) continue;
    let host: string;
    try {
      host = new URL(value).hostname;
    } catch {
      issues.push(`${field}: not a valid URL.`);
      continue;
    }
    if (!hostIsOnDomain(host, domain)) {
      issues.push(`${field}: must be on ${domain} or one of its subdomains.`);
    }
  }
  return issues;
}

/** Picks the stored definition out of a validated manifest. */
export function serviceDefinitionFromManifest(manifest: ServiceManifest): ServiceDefinition {
  return {
    branding: manifest.branding,
    deployment: manifest.deployment,
    tools: manifest.tools,
    plans: manifest.plans,
    toolPricing: manifest.toolPricing,
    sharedLimits: manifest.sharedLimits,
    upstreamProviders: manifest.upstreamProviders,
    commercialSources: manifest.commercialSources,
    openQuestions: manifest.openQuestions,
  };
}

export type ServiceAccess = z.infer<typeof serviceAccessSchema>;
export type ServiceCost = z.infer<typeof serviceCostSchema>;
export type ServiceResetPeriod = z.infer<typeof serviceResetPeriodSchema>;
export type ServiceRestriction = z.infer<typeof serviceRestrictionSchema>;
export type ServiceTool = z.infer<typeof serviceToolSchema>;
export type ServicePlan = z.infer<typeof servicePlanSchema>;
export type ServicePlanPrice = z.infer<typeof servicePlanPriceSchema>;
export type ServiceToolPricing = z.infer<typeof serviceToolPricingSchema>;
export type ServiceUpstreamProvider = z.infer<typeof serviceUpstreamProviderSchema>;
export type ServiceDeployment = z.infer<typeof serviceDeploymentSchema>;
export type ServiceDefinition = z.infer<typeof serviceDefinitionSchema>;
export type ServiceSetupListing = z.infer<typeof serviceSetupListingSchema>;
export type ServiceConnection = z.infer<typeof serviceConnectionSchema>;
export type ServiceCredentials = z.infer<typeof serviceCredentialsSchema>;
export type ServiceSetupPackage = z.infer<typeof serviceSetupPackageSchema>;

/** Picks the stored definition out of a validated package. */
export function serviceDefinitionFromPackage(pkg: ServiceSetupPackage): ServiceDefinition {
  return {
    branding: pkg.branding,
    deployment: pkg.deployment,
    tools: pkg.tools,
    plans: pkg.plans,
    toolPricing: pkg.toolPricing,
    sharedLimits: pkg.sharedLimits,
    upstreamProviders: pkg.upstreamProviders,
    commercialSources: pkg.commercialSources,
    openQuestions: pkg.openQuestions,
  };
}

/** Formats zod issues as `path: message` lines an owner can act on. */
export function formatSchemaIssues(issues: readonly z.core.$ZodIssue[], limit = 25): string[] {
  const lines = issues.map((issue) => {
    const path = issue.path.length > 0 ? `${issue.path.map(String).join(".")}: ` : "";
    return `${path}${issue.message}`;
  });
  const unique = [...new Set(lines)];
  return unique.length > limit
    ? [...unique.slice(0, limit), `…and ${unique.length - limit} more.`]
    : unique;
}

export type ServiceReadinessIssueCode =
  | "pricing_unknown"
  | "pricing_missing"
  | "plan_price_unknown"
  | "upgrade_destination_missing"
  | "open_question"
  | "upstream_not_for_production"
  | "upstream_unconfirmed"
  | "commercial_source_missing"
  | "not_deployed"
  | "definition_invalid"
  | "credentials_missing"
  | "connection_unchecked"
  | "connection_failed"
  | "service_unhealthy";

export interface ServiceReadinessIssue {
  code: ServiceReadinessIssueCode;
  message: string;
}

/**
 * The business decisions still missing from a definition. Every entry blocks
 * submission for review; none of them stops the draft from being saved.
 */
export function evaluateServiceDefinitionReadiness(
  definition: ServiceDefinition
): ServiceReadinessIssue[] {
  const issues: ServiceReadinessIssue[] = [];
  const toolName = new Map(definition.tools.map((tool) => [tool.id, tool.name]));
  const planName = new Map(definition.plans.map((plan) => [plan.id, plan.name]));

  for (const row of definition.toolPricing) {
    if (row.access === "unknown" || row.cost.type === "unknown") {
      issues.push({
        code: "pricing_unknown",
        message: `Decide what ${toolName.get(row.toolId) ?? row.toolId} costs on the ${
          planName.get(row.planId) ?? row.planId
        } plan.`,
      });
    }
  }

  const described = new Set(definition.toolPricing.map((row) => `${row.toolId}\u0000${row.planId}`));
  for (const tool of definition.tools) {
    for (const plan of definition.plans) {
      if (!described.has(`${tool.id}\u0000${plan.id}`)) {
        issues.push({
          code: "pricing_missing",
          message: `Say whether ${tool.name} is free, included, paid, charged in credits, or unavailable on the ${plan.name} plan.`,
        });
      }
    }
  }

  for (const plan of definition.plans) {
    if (plan.price.status === "unknown") {
      issues.push({ code: "plan_price_unknown", message: `Set the price of the ${plan.name} plan.` });
    }
    if (plan.type === "paid" && !plan.upgradeUrl) {
      issues.push({
        code: "upgrade_destination_missing",
        message: `Add the page where users upgrade to the ${plan.name} plan.`,
      });
    }
  }

  for (const question of definition.openQuestions) {
    issues.push({ code: "open_question", message: `${question.topic}: ${question.question}` });
  }

  const usedProviderIds = new Set(definition.tools.flatMap((tool) => tool.upstreamProviderIds));
  for (const provider of definition.upstreamProviders) {
    // A provider no tool references still says something about the service,
    // so an undeclared mapping does not exempt it from the check.
    const scope = usedProviderIds.has(provider.id) || usedProviderIds.size === 0;
    if (!scope) continue;
    if (provider.productionUse === "not_allowed") {
      issues.push({
        code: "upstream_not_for_production",
        message: `${provider.name}'s terms do not allow serving real users with this access. Move to access that permits production use before publishing.`,
      });
    } else if (provider.productionUse === "unknown") {
      issues.push({
        code: "upstream_unconfirmed",
        message: `Confirm whether ${provider.name}'s terms allow serving real users with your current access.`,
      });
    }
  }

  const hasChargeableTerms =
    definition.plans.some((plan) => plan.type === "paid") ||
    definition.toolPricing.some((row) => isChargeableAccess(row.access));
  if (hasChargeableTerms && definition.commercialSources.length === 0) {
    issues.push({
      code: "commercial_source_missing",
      message: "Say where each price came from (code, configuration, or the owner) so it can be verified.",
    });
  }

  if (definition.deployment.status !== "deployed") {
    issues.push({
      code: "not_deployed",
      message: "Deploy the service to production, then update the deployment status.",
    });
  }

  return issues;
}

export const SERVICE_ACCESS_LABELS: Record<ServiceAccess, string> = {
  free: "Free",
  included: "Included",
  paid: "Paid",
  credits: "Credits",
  rearvy_credits: "Rearvy credits",
  unavailable: "Unavailable",
  unknown: "Price not set",
};

export function formatServiceMoney(amount: number, currency: string, locale?: string) {
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    // A syntactically valid but unrecognised currency must never break a card.
    return `${currency} ${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
  }
}

function formatCredits(credits: number) {
  const value = Number.isInteger(credits) ? credits.toLocaleString("en-US") : String(credits);
  return `${value} ${credits === 1 ? "credit" : "credits"}`;
}

/** One short phrase describing a declared cost, e.g. "5 credits per call". */
export function formatServiceCost(cost: ServiceCost, locale?: string): string {
  switch (cost.type) {
    case "none":
      return "No charge";
    case "fixed":
      return typeof cost.credits === "number"
        ? `${formatCredits(cost.credits)} per call`
        : `${formatServiceMoney(cost.amount ?? 0, cost.currency ?? "USD", locale)} per call`;
    case "per_unit":
      return typeof cost.credits === "number"
        ? `${formatCredits(cost.credits)} per ${cost.unit}`
        : `${formatServiceMoney(cost.amount ?? 0, cost.currency ?? "USD", locale)} per ${cost.unit}`;
    case "calculated":
      return `Calculated per request: ${cost.method}`;
    case "unknown":
      return "Price not set";
  }
}

export function formatServicePlanPrice(price: ServicePlanPrice, locale?: string): string {
  if (price.status === "free") return "Free";
  if (price.status === "unknown") return "Price not set";
  const amount = formatServiceMoney(price.amount, price.currency, locale);
  if (price.period === "one_time") return `${amount} one-time`;
  return `${amount}/${price.period}`;
}

const RESET_LABELS: Record<ServiceResetPeriod, string> = {
  hour: "per hour",
  day: "per day",
  week: "per week",
  month: "per month",
  billing_cycle: "per billing cycle",
  never: "in total",
};

export function formatServiceAllowance(allowance: {
  amount: number;
  unit: string;
  reset: ServiceResetPeriod;
}) {
  return `${allowance.amount.toLocaleString("en-US")} ${allowance.unit} ${RESET_LABELS[allowance.reset]}`;
}

/** Human text for one restriction, preferring the owner's own label. */
export function formatServiceRestriction(restriction: ServiceRestriction): string {
  if (restriction.label) return restriction.label;
  switch (restriction.kind) {
    case "watermark":
      return restriction.value ? "Watermarked output" : "No watermark";
    case "max_duration_seconds": {
      const minutes = restriction.value / 60;
      return Number.isInteger(minutes) && minutes >= 1
        ? `Up to ${minutes} min`
        : `Up to ${restriction.value} s`;
    }
    case "max_resolution":
      return `Up to ${restriction.value}`;
    case "max_file_mb":
      return `Files up to ${restriction.value} MB`;
    case "max_pages":
      return `Up to ${restriction.value} pages`;
    case "formats":
      return `Formats: ${restriction.value.join(", ")}`;
    case "models":
      return `Models: ${restriction.value.join(", ")}`;
    case "other":
      return restriction.label;
  }
}

/** The pricing row for one tool on one plan, if the definition declares it. */
export function findToolPricing(
  definition: Pick<ServiceDefinition, "toolPricing">,
  toolId: string,
  planId: string
): ServiceToolPricing | null {
  return (
    definition.toolPricing.find((row) => row.toolId === toolId && row.planId === planId) ?? null
  );
}

/** The API approval rule shared with connector manifests: only reads skip approval. */
export function serviceToolNeedsApprovalByRisk(tool: Pick<ServiceTool, "risk">) {
  return tool.risk !== "read";
}
