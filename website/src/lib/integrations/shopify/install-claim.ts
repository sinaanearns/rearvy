import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * An App Store install finishes OAuth before the merchant has signed in to
 * Rearvy, so the callback parks the store as a pending integration. Only the
 * browser that completed that OAuth flow may link it to an account: it holds
 * a random claim token in an httpOnly cookie, and the pending record stores
 * only the token's hash. Without this, any signed-in user who knew the shop
 * domain could claim the store and its access token.
 */
export const SHOPIFY_INSTALL_CLAIM_COOKIE = "rearvy_shopify_install_claim";
export const SHOPIFY_INSTALL_CLAIM_TTL_MS = 60 * 60 * 1000;

export function hashShopifyInstallClaimToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function createShopifyInstallClaim(now = Date.now()) {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    tokenHash: hashShopifyInstallClaimToken(token),
    expiresAt: new Date(now + SHOPIFY_INSTALL_CLAIM_TTL_MS),
  };
}

function toMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (value && typeof (value as { toMillis?: unknown }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return Number.NaN;
}

export function isValidShopifyInstallClaim(input: {
  token: string | null | undefined;
  storedHash: unknown;
  expiresAt: unknown;
  now?: number;
}): boolean {
  if (typeof input.token !== "string" || !input.token || typeof input.storedHash !== "string") {
    return false;
  }

  const expiresAt = toMillis(input.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= (input.now ?? Date.now())) {
    return false;
  }

  const expected = Buffer.from(input.storedHash, "hex");
  const actual = Buffer.from(hashShopifyInstallClaimToken(input.token), "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
