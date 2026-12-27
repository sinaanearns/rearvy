import type { BusinessListingKind } from "@/lib/firebase/schema";
import {
  formatServiceAllowance,
  formatServiceCost,
  formatServicePlanPrice,
  formatServiceRestriction,
  type ServiceAccess,
  type ServiceDefinition,
} from "./setup-package";

/**
 * What any signed-in user may see about a published service: who it is, its
 * logo, its tools, and — per tool and per plan — what is free, included, paid,
 * or charged in credits. Never the endpoint, credentials, routing note, or
 * user-reference salt. Client-safe so the Apps page shares the type.
 */

export interface PublicServiceTool {
  id: string;
  name: string;
  description: string;
  risk: "read" | "write" | "publish" | "destructive";
  capabilities: string[];
  input_formats: string[];
  runs_as_job: boolean;
}

export interface PublicServicePlan {
  id: string;
  name: string;
  type: "free" | "paid";
  price_label: string;
  upgrade_url: string | null;
}

export interface PublicServicePricing {
  tool_id: string;
  plan_id: string;
  access: ServiceAccess;
  cost_label: string | null;
  allowance_label: string | null;
  restrictions: string[];
  included_features: string[];
  paid_features: string[];
}

export interface PublicServiceEntry {
  id: string;
  name: string;
  kind: BusinessListingKind;
  url: string;
  category: string;
  description: string;
  logo_url: string;
  accent_color: string | null;
  tools: PublicServiceTool[];
  plans: PublicServicePlan[];
  pricing: PublicServicePricing[];
}

export function toPublicServiceEntry(input: {
  id: string;
  name: string;
  kind: BusinessListingKind;
  url: string;
  category: string;
  description: string;
  definition: ServiceDefinition;
}): PublicServiceEntry {
  const { definition } = input;
  return {
    id: input.id,
    name: input.name,
    kind: input.kind,
    url: input.url,
    category: input.category,
    description: input.description,
    logo_url: definition.branding.logoUrl,
    accent_color: definition.branding.accentColor,
    tools: definition.tools.map((tool) => ({
      id: tool.id,
      name: tool.name,
      description: tool.description,
      risk: tool.risk,
      capabilities: [...tool.capabilities],
      input_formats: [...tool.inputFormats],
      runs_as_job: tool.execution.mode === "job",
    })),
    plans: definition.plans.map((plan) => ({
      id: plan.id,
      name: plan.name,
      type: plan.type,
      price_label: formatServicePlanPrice(plan.price),
      upgrade_url: plan.upgradeUrl,
    })),
    pricing: definition.toolPricing.map((row) => ({
      tool_id: row.toolId,
      plan_id: row.planId,
      access: row.access,
      cost_label: row.cost.type === "none" ? null : formatServiceCost(row.cost),
      allowance_label: row.allowance ? formatServiceAllowance(row.allowance) : null,
      restrictions: row.restrictions.map(formatServiceRestriction),
      included_features: [...row.features.included],
      paid_features: [...row.features.paid],
    })),
  };
}
