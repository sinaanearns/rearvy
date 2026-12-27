import type {
  BusinessListingBillingPeriod,
  BusinessListingPricingModel,
} from "@/lib/firebase/schema";
import {
  SERVICE_SETUP_FORMAT,
  SUPPORTED_SERVICE_SETUP_VERSIONS,
  evaluateServiceDefinitionReadiness,
  formatSchemaIssues,
  formatServiceAllowance,
  formatServiceCost,
  formatServicePlanPrice,
  formatServiceRestriction,
  SERVICE_ACCESS_LABELS,
  serviceDefinitionFromPackage,
  serviceDefinitionSchema,
  serviceSetupPackageSchema,
  type ServiceConnection,
  type ServiceCredentials,
  type ServiceDefinition,
  type ServicePlan,
  type ServiceReadinessIssue,
  type ServiceSetupListing,
  type ServiceSetupPackage,
} from "./setup-package";

/**
 * Turns whatever the owner pastes from their coding AI into a validated setup
 * package, and a validated package into the listing draft the dashboard
 * edits. Client-safe: the dashboard runs it for instant feedback and the API
 * runs the same schema again before anything is stored.
 */

/** Generous for a package with 50 tools, small enough to refuse a pasted log file. */
export const MAX_SETUP_RESULT_CHARS = 300_000;

const PASTE_HINT =
  'Paste the JSON your coding AI returned. It starts with { and contains "format": "rearvy.service-setup".';

type JsonExtraction = { ok: true; value: unknown } | { ok: false; error: string };

function tryParseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Finds the package inside a pasted reply. Coding assistants usually wrap it
 * in a fenced block and surround it with prose, so a fenced block that carries
 * the package format wins, then any fenced JSON object, then the outermost
 * braces of the whole text.
 */
export function extractSetupJson(rawText: string): JsonExtraction {
  if (rawText.length > MAX_SETUP_RESULT_CHARS) {
    return {
      ok: false,
      error: `The pasted text is longer than ${MAX_SETUP_RESULT_CHARS.toLocaleString("en-US")} characters. Paste only the setup JSON.`,
    };
  }

  const text = rawText.replace(/^﻿/, "").trim();
  if (!text) return { ok: false, error: PASTE_HINT };

  const fenced = [...text.matchAll(/```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)```/g)]
    .map((match) => tryParseJson(match[1].trim()))
    .flatMap((parsed) => (parsed.ok && isRecord(parsed.value) ? [parsed.value] : []));
  const packaged = fenced.find((value) => value.format === SERVICE_SETUP_FORMAT);
  if (packaged) return { ok: true, value: packaged };
  if (fenced.length > 0) return { ok: true, value: fenced[0] };

  const whole = tryParseJson(text);
  if (whole.ok) return { ok: true, value: whole.value };

  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const embedded = tryParseJson(text.slice(start, end + 1));
    if (embedded.ok) return { ok: true, value: embedded.value };
    return {
      ok: false,
      error: "The pasted JSON is incomplete or malformed. Copy the whole block again, including the first { and the last }.",
    };
  }

  return { ok: false, error: PASTE_HINT };
}

export type ParsedServiceSetup =
  | {
      ok: true;
      pkg: ServiceSetupPackage;
      definition: ServiceDefinition;
      readiness: ServiceReadinessIssue[];
    }
  | { ok: false; errors: string[] };

export function parseServiceSetupResult(rawText: string): ParsedServiceSetup {
  const extracted = extractSetupJson(rawText);
  if (!extracted.ok) return { ok: false, errors: [extracted.error] };

  const value = extracted.value;
  if (!isRecord(value)) return { ok: false, errors: [PASTE_HINT] };

  if (value.format !== SERVICE_SETUP_FORMAT) {
    return {
      ok: false,
      errors: [
        `This is not a Rearvy setup package (expected "format": "${SERVICE_SETUP_FORMAT}"). ${PASTE_HINT}`,
      ],
    };
  }

  if (typeof value.version !== "string" || !SUPPORTED_SERVICE_SETUP_VERSIONS.includes(value.version)) {
    return {
      ok: false,
      errors: [
        `This package uses version ${JSON.stringify(value.version ?? null)}, but Rearvy reads version ${SUPPORTED_SERVICE_SETUP_VERSIONS.join(", ")}. Copy the current setup prompt and run it again.`,
      ],
    };
  }

  const parsed = serviceSetupPackageSchema.safeParse(value);
  if (!parsed.success) {
    return { ok: false, errors: formatSchemaIssues(parsed.error.issues) };
  }

  const definition = serviceDefinitionFromPackage(parsed.data);
  return {
    ok: true,
    pkg: parsed.data,
    definition,
    readiness: evaluateServiceDefinitionReadiness(definition),
  };
}

export type ParsedServiceDefinition =
  | { ok: true; definition: ServiceDefinition; readiness: ServiceReadinessIssue[] }
  | { ok: false; errors: string[] };

/** Validates the owner's edits to the stored definition (secrets never appear in it). */
export function parseServiceDefinitionJson(rawText: string): ParsedServiceDefinition {
  const parsedJson = tryParseJson(rawText.trim());
  if (!parsedJson.ok || !isRecord(parsedJson.value)) {
    return { ok: false, errors: ["The service definition must be a JSON object."] };
  }

  const parsed = serviceDefinitionSchema.safeParse(parsedJson.value);
  if (!parsed.success) {
    return { ok: false, errors: formatSchemaIssues(parsed.error.issues) };
  }

  return {
    ok: true,
    definition: parsed.data,
    readiness: evaluateServiceDefinitionReadiness(parsed.data),
  };
}

export function serializeServiceDefinition(definition: ServiceDefinition): string {
  return JSON.stringify(definition, null, 2);
}

export interface ServiceSetupDraft {
  listing: ServiceSetupListing;
  connection: ServiceConnection;
  credentials: ServiceCredentials;
  definition: ServiceDefinition;
  agentPrompt: string;
  guide: string;
  readiness: ServiceReadinessIssue[];
}

function truncate(value: string, max: number) {
  return value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;
}

/**
 * The private routing note stored with the listing. Generated from the
 * declared tools so it is never empty, and editable like any other draft field.
 */
export function generateServiceAgentPrompt(
  listingName: string,
  definition: Pick<ServiceDefinition, "tools">
): string {
  const toolList = definition.tools
    .map((tool) => `${tool.name} (${tool.description.replace(/\.$/, "")})`)
    .join("; ");
  return truncate(
    `Use ${listingName} when the user needs one of its tools: ${toolList}. Choose by Rearvy's pricing and availability checks; never run a charged tool without the user's choice.`,
    4000
  );
}

function requiredInputs(inputSchema: Record<string, unknown>) {
  const required = Array.isArray(inputSchema.required)
    ? inputSchema.required.filter((entry): entry is string => typeof entry === "string")
    : [];
  return required.length > 0 ? required.map((name) => `\`${name}\``).join(", ") : "none required";
}

function escapeTableCell(value: string) {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/**
 * The public guide shown on /knowledge and in /llms.txt. It is generated from
 * the declared contract — tools, plans, and per-plan terms — so what the
 * public reads matches what Rearvy enforces. No endpoint, key, or routing note
 * ever appears in it.
 */
export function generateServiceGuide(definition: ServiceDefinition): string {
  const toolLines = definition.tools.map((tool) => {
    const job = tool.execution.mode === "job" ? " Runs as a background job with a status check." : "";
    const formats =
      tool.inputFormats.length > 0 ? ` Accepts ${tool.inputFormats.join(", ")}.` : "";
    return `- **${tool.name}** (\`${tool.id}\`) — ${tool.description} Risk: ${tool.risk}. Inputs: ${requiredInputs(tool.inputSchema)}.${formats}${job}`;
  });

  const planLines = definition.plans.map((plan) => {
    const credits = plan.credits
      ? ` · ${plan.credits.included.toLocaleString("en-US")} ${plan.credits.unit} included ${
          plan.credits.reset === "never" ? "in total" : `per ${plan.credits.reset.replace("_", " ")}`
        }`
      : "";
    return `- **${plan.name}** — ${formatServicePlanPrice(plan.price)}${credits}`;
  });

  const header = `| Tool | ${definition.plans.map((plan) => escapeTableCell(plan.name)).join(" | ")} |`;
  const divider = `| --- | ${definition.plans.map(() => "---").join(" | ")} |`;
  const rows = definition.tools.map((tool) => {
    const cells = definition.plans.map((plan) => {
      const row = definition.toolPricing.find(
        (entry) => entry.toolId === tool.id && entry.planId === plan.id
      );
      if (!row) return "Not stated";
      const parts = [SERVICE_ACCESS_LABELS[row.access]];
      if (row.cost.type !== "none") parts.push(formatServiceCost(row.cost));
      if (row.allowance) parts.push(formatServiceAllowance(row.allowance));
      for (const restriction of row.restrictions) parts.push(formatServiceRestriction(restriction));
      return escapeTableCell(parts.join(" · "));
    });
    return `| ${escapeTableCell(tool.name)} | ${cells.join(" | ")} |`;
  });

  const upgradeLines = definition.plans
    .filter((plan): plan is ServicePlan & { upgradeUrl: string } => Boolean(plan.upgradeUrl))
    .map((plan) => `- ${plan.name}: ${plan.upgradeUrl}`);

  const sections = [
    `## Tools\n\n${toolLines.join("\n")}`,
    `## Plans\n\n${planLines.join("\n")}`,
    `## What each plan includes\n\n${[header, divider, ...rows].join("\n")}`,
  ];
  if (upgradeLines.length > 0) sections.push(`## Upgrade\n\n${upgradeLines.join("\n")}`);
  sections.push(
    "Payments and credits are managed by the service itself. Rearvy shows the live cost and asks before any charged tool runs."
  );

  return truncate(sections.join("\n\n"), 20_000);
}

export function buildServiceSetupDraft(pkg: ServiceSetupPackage): ServiceSetupDraft {
  const definition = serviceDefinitionFromPackage(pkg);
  return {
    listing: pkg.listing,
    connection: pkg.connection,
    credentials: pkg.credentials,
    definition,
    agentPrompt: generateServiceAgentPrompt(pkg.listing.name, definition),
    guide: generateServiceGuide(definition),
    readiness: evaluateServiceDefinitionReadiness(definition),
  };
}

export interface DerivedListingPricing {
  pricingModel: BusinessListingPricingModel;
  priceAmount: number | null;
  priceCurrency: string | null;
  priceNote: string | null;
  billingPeriod: BusinessListingBillingPeriod | null;
}

const PERIOD_PREFERENCE: Record<"month" | "year" | "one_time", number> = {
  month: 0,
  year: 1,
  one_time: 2,
};

const PERIOD_TO_BILLING: Record<"month" | "year" | "one_time", BusinessListingBillingPeriod> = {
  month: "monthly",
  year: "yearly",
  one_time: "one_time",
};

/**
 * Derives the catalogue headline ("Free", "Free plan · from USD 12 / month")
 * from the plans, so the listing can never advertise a price its tools do not
 * charge. An unknown price is never rounded down to free: while anything is
 * undecided the headline says so, and readiness keeps the listing out of
 * review until the owner decides.
 */
export function deriveListingPricingFromService(definition: ServiceDefinition): DerivedListingPricing {
  const paidPlans = definition.plans.filter((plan) => plan.type === "paid");
  const hasFreeAccess = definition.toolPricing.some((row) => row.access === "free");
  const hasChargeableRow = definition.toolPricing.some(
    (row) => row.access === "paid" || row.access === "credits" || row.access === "rearvy_credits"
  );
  const hasUnknown =
    definition.toolPricing.some((row) => row.access === "unknown" || row.cost.type === "unknown") ||
    paidPlans.some((plan) => plan.price.status === "unknown");

  if (paidPlans.length === 0 && !hasChargeableRow && !hasUnknown) {
    return {
      pricingModel: "free",
      priceAmount: null,
      priceCurrency: null,
      priceNote: null,
      billingPeriod: null,
    };
  }

  const knownPaid = paidPlans.flatMap((plan) =>
    plan.price.status === "known" ? [{ plan, price: plan.price }] : []
  );
  const headlineCurrency = knownPaid[0]?.price.currency ?? null;
  const cheapest =
    knownPaid
      .filter((entry) => entry.price.currency === headlineCurrency)
      .sort(
        (left, right) =>
          PERIOD_PREFERENCE[left.price.period] - PERIOD_PREFERENCE[right.price.period] ||
          left.price.amount - right.price.amount ||
          left.plan.id.localeCompare(right.plan.id)
      )[0] ?? null;

  const pricingModel: BusinessListingPricingModel = hasFreeAccess
    ? "freemium"
    : cheapest && cheapest.price.period !== "one_time"
      ? "subscription"
      : "paid";

  if (!cheapest) {
    return {
      pricingModel,
      priceAmount: null,
      priceCurrency: null,
      priceNote: hasUnknown ? "Pricing to be confirmed" : "Pay per use",
      billingPeriod: null,
    };
  }

  return {
    pricingModel,
    priceAmount: cheapest.price.amount,
    priceCurrency: cheapest.price.currency,
    priceNote: hasUnknown ? "Some prices to be confirmed" : null,
    billingPeriod: PERIOD_TO_BILLING[cheapest.price.period],
  };
}
