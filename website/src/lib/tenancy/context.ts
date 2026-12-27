
import { decideBusinessAccess } from "@/lib/business-accounts/access";
import { memberDocumentId } from "@/lib/business-accounts/ids";
import type { BusinessRecord, MemberRecord } from "@/lib/business-accounts/service";
import type { TenantRole } from "./visibility";

/**
 * Whose data a request is about, and what the caller may see of it.
 *
 * - solo:     a person using Rearvy for themselves. Their data is theirs; they are the owner.
 * - business: a member of a business account. The data belongs to the business, and what they see depends on
 *             whether they are the owner or an employee.
 *
 * A business context is only produced after the member and the business are checked in the database, not from the
 * token alone, so removing a member or suspending a business takes effect at once.
 */
export type TenantContext = {
  kind: "solo" | "business";
  /** The id the company's data is stored under: the business id, or the person's own id when solo. */
  tenantId: string;
  userId: string;
  role: TenantRole;
};

/** A signed-in member of a business, at a role. Callers that have verified the membership (see resolveTenantContext). */
export const memberTenant = (tenantId: string, userId: string, role: "owner" | "employee"): TenantContext => ({ kind: "business", tenantId, userId, role });

export const soloTenant = (userId: string): TenantContext => ({ kind: "solo", tenantId: userId, userId, role: "owner" });

/** An outsider (such as a client) being spoken to on a company's behalf. Sees public data only. */
export const publicTenant = (tenantId: string, userId = ""): TenantContext => ({ kind: "business", tenantId, userId, role: "public" });

export type TenantLookup = {
  getMember(memberId: string): Promise<MemberRecord | null>;
  getBusiness(businessId: string): Promise<BusinessRecord | null>;
};

/**
 * Resolves the caller's tenant from their verified token claims. Anyone without business claims, or whose
 * membership no longer checks out, is treated as a solo user with only their own data: a failed check never
 * grants a business's data.
 */
export async function resolveTenantContext(input: {
  uid: string;
  email?: string | null;
  claims?: { businessId?: unknown; role?: unknown; memberId?: unknown } | null;
  lookup: TenantLookup;
}): Promise<TenantContext> {
  const { uid, claims, lookup } = input;
  const businessId = typeof claims?.businessId === "string" ? claims.businessId : "";
  if (!businessId) return soloTenant(uid);
  try {
    let memberId = typeof claims?.memberId === "string" ? claims.memberId : "";
    if (!memberId) memberId = memberDocumentId(businessId, (input.email ?? "").split("@")[0] ?? "");
    const [member, business] = await Promise.all([lookup.getMember(memberId), lookup.getBusiness(businessId)]);
    const decision = decideBusinessAccess({ claims: claims ?? null, uid, member, business });
    if (!decision.ok) return soloTenant(uid);
    return { kind: "business", tenantId: decision.businessId, userId: uid, role: decision.role };
  } catch {
    return soloTenant(uid);
  }
}

/** The database-backed lookup used by the API routes. Imported lazily so tests need no Firebase. */
export async function lookupFromDatabase(): Promise<TenantLookup> {
  const { businessStore } = await import("@/lib/business-accounts/runtime");
  const store = businessStore();
  return { getMember: (id) => store.getMember(id), getBusiness: (id) => store.getBusiness(id) };
}

export async function resolveRequestTenant(user: {
  uid: string;
  email?: string | null;
  claims?: { businessId?: unknown; role?: unknown; memberId?: unknown } | null;
}): Promise<TenantContext> {
  if (typeof user.claims?.businessId !== "string" || !user.claims.businessId) return soloTenant(user.uid);
  return resolveTenantContext({ ...user, lookup: await lookupFromDatabase() });
}

