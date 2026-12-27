import {
  hasProAccess,
  isSubscriptionPlan,
  normalizeSubscriptionPlan,
  type CanonicalSubscriptionPlan,
} from "@/lib/plans";

export type SubscriptionEntitlement = {
  plan: CanonicalSubscriptionPlan;
  hasProAccess: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function createSubscriptionEntitlement(
  storedPlan: unknown
): SubscriptionEntitlement {
  const plan = normalizeSubscriptionPlan(storedPlan);

  return {
    plan,
    hasProAccess: hasProAccess(plan),
  };
}

export function parseSubscriptionEntitlement(
  value: unknown
): SubscriptionEntitlement | null {
  if (
    !isRecord(value) ||
    !isSubscriptionPlan(value.plan) ||
    typeof value.hasProAccess !== "boolean"
  ) {
    return null;
  }

  const entitlement = createSubscriptionEntitlement(value.plan);
  return entitlement.hasProAccess === value.hasProAccess ? entitlement : null;
}
