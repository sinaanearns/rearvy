export type SubscriptionPlan = "free" | "pro" | "business";

export type CanonicalSubscriptionPlan = "free" | "pro";

export type PlanDefinition = {
  id: CanonicalSubscriptionPlan;
  name: string;
  description: string;
  badge?: string;
  features: string[];
};

/**
 * Rearvy is enterprise only. Accounts are created by the Rearvy team and every
 * account has full access: there is no free tier, no paid tier, and no
 * self-serve billing. Stored "free" values from before this change (and any
 * legacy "business" value) still resolve to full access, so no account loses
 * features and nothing needs migrating. "pro" remains the internal id that the
 * existing access checks read.
 */
export const DEFAULT_PLAN: SubscriptionPlan = "pro";
export const UNSUBSCRIBED_CREDITS = 0;
export const UNSUBSCRIBED_CREDITS_LABEL = "Enterprise access";

export const ENTERPRISE_PLAN: PlanDefinition = {
  id: "pro",
  name: "Rearvy Enterprise",
  description: "Full Rearvy access for your organization, set up by the Rearvy team.",
  badge: "Enterprise",
  features: [
    "Full AI usage",
    "The strongest AI models",
    "Priority AI model routing",
    "Every Rearvy feature",
    "No ads",
  ],
};

export function isSubscriptionPlan(value: unknown): value is SubscriptionPlan {
  return value === "free" || value === "pro" || value === "business";
}

/** Every account is an enterprise account. */
export function normalizeSubscriptionPlan(_plan?: unknown): CanonicalSubscriptionPlan {
  return "pro";
}

/** Every account has full access; kept as a function so existing access checks stay in one place. */
export function hasProAccess(_plan?: unknown): boolean {
  return true;
}

export function getPlanDefinition(_plan?: unknown): PlanDefinition {
  return ENTERPRISE_PLAN;
}
