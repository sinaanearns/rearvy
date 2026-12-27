import "server-only";

import { z } from "zod";

export const partnerId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const httpsUrl = z.url().refine((value) => {
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash;
});
const registration = z.object({
  id: partnerId,
  listingId: partnerId,
  name: z.string().min(1).max(80),
  clientId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  secretHash: z.string().regex(/^[a-f0-9]{64}$/),
  subjectSalt: z.string().min(32),
  verifiedOrigins: z.array(httpsUrl.refine((value) => new URL(value).origin === value)).min(2),
  redirectUri: httpsUrl,
  embedUrl: httpsUrl,
  enabled: z.boolean(),
}).refine((app) => [app.redirectUri, app.embedUrl].every(
  (url) => app.verifiedOrigins.includes(new URL(url).origin),
)).refine((app) => new URL(app.redirectUri).origin !== new URL(app.embedUrl).origin);

export type PartnerApp = z.infer<typeof registration>;
let cached: { raw: string; apps: PartnerApp[] } | undefined;

export function partnerApps(): PartnerApp[] {
  const raw = process.env.REARVY_PARTNER_APPS ?? "[]";
  if (cached?.raw === raw) return cached.apps;
  try {
    const apps = z.array(registration).max(50).parse(JSON.parse(raw));
    for (const prop of ["id", "clientId", "listingId", "subjectSalt"] as const) {
      if (new Set(apps.map((app) => app[prop])).size !== apps.length) throw new Error("Duplicate registration.");
    }
    if (new Set(apps.map((app) => new URL(app.embedUrl).origin)).size !== apps.length) {
      throw new Error("Partner embed origins must be distinct.");
    }
    for (const app of apps) {
      const embed = new URL(app.embedUrl);
      if (embed.origin === partnerIssuer() || /(^|\.)rearvy\.com$/.test(embed.hostname) || embed.hostname === "localhost") {
        throw new Error("Partner embed origins must be isolated from Rearvy.");
      }
    }
    cached = { raw, apps };
    return apps;
  } catch {
    throw new Error("Invalid Rearvy partner registry configuration.");
  }
}

export function partnerIssuer() {
  const value = process.env.REARVY_PARTNER_ISSUER ?? "https://www.rearvy.com";
  const url = new URL(value);
  if (url.origin !== value || url.protocol !== "https:") throw new Error("Invalid partner issuer.");
  return value;
}
