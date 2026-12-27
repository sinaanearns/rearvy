/**
 * A verified notice that an external app's allowance was reached. This module
 * has no server dependencies because connector tools write it and chat cards
 * read it. The provider may signal a limit, but it can never set the plan,
 * price, benefit, or destination shown to a user.
 */

export const CONNECTOR_ENTITLEMENT_KEY = "__rearvy_entitlement" as const;

export type ConnectorEntitlementNotice = {
  freePlanName: string;
  freeLimitSummary: string;
  upgradePlanName: string;
  price: {
    amountCents: number;
    currency: string;
    billingPeriod: "month" | "year" | "one_time";
  };
  benefitSummary: string;
  upgradeUrl: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readText(value: unknown, maxLength: number): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= maxLength
    ? value.trim()
    : null;
}

function readSafeHttpsUrl(value: unknown): string | null {
  const raw = readText(value, 2_048);
  if (!raw) return null;

  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Removes a publisher-supplied reserved value before attaching Rearvy's own. */
export function tagConnectorEntitlement(
  output: Record<string, unknown>,
  entitlement: ConnectorEntitlementNotice | null
): Record<string, unknown> {
  const { [CONNECTOR_ENTITLEMENT_KEY]: _untrustedEntitlement, ...safeOutput } = output;
  return entitlement
    ? { ...safeOutput, [CONNECTOR_ENTITLEMENT_KEY]: entitlement }
    : safeOutput;
}

/** Reads an entitlement notice only after validating every user-visible field. */
export function readConnectorEntitlement(output: unknown): ConnectorEntitlementNotice | null {
  if (!isRecord(output)) return null;

  const raw = output[CONNECTOR_ENTITLEMENT_KEY];
  if (!isRecord(raw) || !isRecord(raw.price)) return null;

  const freePlanName = readText(raw.freePlanName, 120);
  const freeLimitSummary = readText(raw.freeLimitSummary, 280);
  const upgradePlanName = readText(raw.upgradePlanName, 120);
  const benefitSummary = readText(raw.benefitSummary, 280);
  const upgradeUrl = readSafeHttpsUrl(raw.upgradeUrl);
  const amountCents = raw.price.amountCents;
  const currency = readText(raw.price.currency, 3);
  const billingPeriod = raw.price.billingPeriod;

  if (
    !freePlanName ||
    !freeLimitSummary ||
    !upgradePlanName ||
    !benefitSummary ||
    !upgradeUrl ||
    !Number.isInteger(amountCents) ||
    typeof amountCents !== "number" ||
    amountCents < 1 ||
    amountCents > 100_000_000 ||
    !currency ||
    !/^[A-Z]{3}$/.test(currency) ||
    (billingPeriod !== "month" && billingPeriod !== "year" && billingPeriod !== "one_time")
  ) {
    return null;
  }

  return {
    freePlanName,
    freeLimitSummary,
    upgradePlanName,
    price: { amountCents, currency, billingPeriod },
    benefitSummary,
    upgradeUrl,
  };
}

/** The payload minus the internal notice so generic key/value cards stay tidy. */
export function stripConnectorEntitlement(
  output: Record<string, unknown>
): Record<string, unknown> {
  const { [CONNECTOR_ENTITLEMENT_KEY]: _entitlement, ...rest } = output;
  return rest;
}

export function formatConnectorUpgradePrice(
  entitlement: ConnectorEntitlementNotice,
  locale: string | undefined = undefined
) {
  let amount: string;
  try {
    amount = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: entitlement.price.currency,
      maximumFractionDigits: 2,
    }).format(entitlement.price.amountCents / 100);
  } catch {
    // The schema permits a syntactically valid ISO-style code, but a browser's
    // Intl implementation can still reject an unknown currency. A catalog card
    // must never fail to render because one publisher supplied such a code.
    amount = `${entitlement.price.amountCents / 100} ${entitlement.price.currency}`;
  }

  if (entitlement.price.billingPeriod === "one_time") return amount;
  return `${amount}/${entitlement.price.billingPeriod}`;
}
