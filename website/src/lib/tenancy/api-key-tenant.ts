import { publicTenant, resolveTenantContext, soloTenant, type TenantContext, type TenantLookup } from "./context";

/**
 * Which company knowledge a public-API request may read.
 *
 * - absent: the key holder's own personal knowledge only (how the API has always behaved).
 * - "team": the company the key holder belongs to, at their own role (owner or employee), plus nothing personal
 *           that is not theirs. For the company's own tools and back-office apps.
 * - "public": only what the company marked public, as an outsider would see it. For a client-facing assistant
 *             built on the API. It never includes personal memories, staff-only or owner-only data.
 */
export type KnowledgeAudience = "team" | "public";

export type ApiKeyTenantDeps = {
  getClaims(userId: string): Promise<{ email: string | null; claims: Record<string, unknown> | null }>;
  lookup(): Promise<TenantLookup>;
};

async function defaultDeps(): Promise<ApiKeyTenantDeps> {
  const [{ adminAuth }, { lookupFromDatabase }] = await Promise.all([import("@/lib/firebase/admin"), import("./context")]);
  return {
    async getClaims(userId) {
      const user = await adminAuth.getUser(userId);
      return { email: user.email ?? null, claims: (user.customClaims as Record<string, unknown> | undefined) ?? null };
    },
    lookup: lookupFromDatabase,
  };
}

/**
 * The tenant a key's request reads as. The membership is re-checked in the database (a removed member or a
 * suspended business gets nothing), and any failure falls back to the holder's personal knowledge only, so an
 * error can never widen what a key sees.
 */
export async function resolveApiKeyTenant(
  userId: string,
  audience: KnowledgeAudience | null | undefined,
  deps?: ApiKeyTenantDeps
): Promise<TenantContext> {
  if (!audience) return soloTenant(userId);
  try {
    const resolved = deps ?? (await defaultDeps());
    const { email, claims } = await resolved.getClaims(userId);
    const tenant = await resolveTenantContext({ uid: userId, email, claims, lookup: await resolved.lookup() });
    if (tenant.kind !== "business") return soloTenant(userId);
    return audience === "public" ? publicTenant(tenant.tenantId, userId) : tenant;
  } catch {
    return soloTenant(userId);
  }
}
