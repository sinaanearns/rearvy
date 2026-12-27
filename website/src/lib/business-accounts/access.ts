import type { BusinessRecord, BusinessRole, MemberRecord } from "./service";

export type AccessDecision =
  | { ok: true; role: BusinessRole; businessId: string }
  | { ok: false; status: 403 };

/**
 * Pure access decision. The token's claims say who the person claims to be;
 * the stored member and business decide whether that is still allowed, so
 * disabling a member or suspending a business takes effect immediately.
 */
export function decideBusinessAccess(input: {
  claims: { businessId?: unknown; role?: unknown } | null;
  uid: string;
  member: MemberRecord | null;
  business: BusinessRecord | null;
  requiredRole?: BusinessRole;
}): AccessDecision {
  const { claims, member, business, uid } = input;
  const businessId = typeof claims?.businessId === "string" ? claims.businessId : "";
  const role = claims?.role === "owner" || claims?.role === "employee" ? claims.role : null;
  if (!businessId || !role) return { ok: false, status: 403 };
  if (!member || member.uid !== uid || member.businessId !== businessId) return { ok: false, status: 403 };
  if (member.status !== "active" || member.role !== role) return { ok: false, status: 403 };
  if (!business || business.status !== "active") return { ok: false, status: 403 };
  if (input.requiredRole && role !== input.requiredRole) return { ok: false, status: 403 };
  return { ok: true, role, businessId };
}
