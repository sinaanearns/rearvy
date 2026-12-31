const SHOPIFY_DOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.myshopify\.com$/;

export function normalizeShopifyDomain(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  const noProtocol = trimmed.replace(/^https?:\/\//, "");
  const hostOnly = noProtocol.split("/")[0];
  const normalized = hostOnly.endsWith(".myshopify.com")
    ? hostOnly
    : `${hostOnly}.myshopify.com`;

  if (!SHOPIFY_DOMAIN_REGEX.test(normalized)) {
    return null;
  }

  return normalized;
}
