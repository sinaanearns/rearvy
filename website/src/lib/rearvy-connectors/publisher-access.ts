const ELIGIBLE_REGISTRATION_STATUSES = new Set([
  "new",
  "reviewed",
  "contacted",
  "approved",
]);

export function normalizePublisherEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized && normalized.includes("@") ? normalized : null;
}

export function isBusinessPublisherProfile(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return (value as Record<string, unknown>).account_kind === "business";
}

export function isEligibleBusinessRegistration(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const status = (value as Record<string, unknown>).status;
  return typeof status === "string" && ELIGIBLE_REGISTRATION_STATUSES.has(status.trim().toLowerCase());
}

/**
 * A developer holding a live Rearvy API key is already a developer of record:
 * they accepted the key terms, and they are rate-limited and audited per key.
 * They are exactly the audience the connector programme is for, so one active
 * key is a third route to publishing, alongside a business profile and a
 * business registration.
 *
 * This grants the right to publish a connector. Listing one in the public
 * catalog still requires passing admin review — see `nextConnectorReviewStatus`.
 */
export function hasActivePublisherApiKey(
  keys: ReadonlyArray<{ status: string }>
): boolean {
  return keys.some((key) => key.status === "active");
}
