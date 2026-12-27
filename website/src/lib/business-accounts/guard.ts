import { NextRequest, NextResponse } from "next/server";

import { adminAuth } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";
import { businessStore } from "./runtime";
import { decideBusinessAccess } from "./access";
import { memberDocumentId } from "./ids";
import type { BusinessRecord, BusinessRole, MemberRecord } from "./service";

const log = createServerLogger("BusinessGuard");

export type BusinessSession = {
  uid: string;
  businessId: string;
  role: BusinessRole;
  member: MemberRecord;
  business: BusinessRecord;
};

/**
 * Verifies a business member's Firebase token (revocation checked, so a
 * disabled member is refused at once) and confirms their member record.
 */
export async function requireBusinessMember(
  request: NextRequest,
  options: { role?: BusinessRole } = {}
): Promise<{ session: BusinessSession; error: null } | { session: null; error: NextResponse }> {
  const unauthorized = (status: 401 | 403) => ({
    session: null,
    error: NextResponse.json({ error: status === 401 ? "Unauthorized" : "Forbidden" }, { status }),
  });

  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return unauthorized(401);

  try {
    const decoded = await adminAuth.verifyIdToken(header.slice("Bearer ".length), true);
    const claims = decoded as { businessId?: unknown; role?: unknown };
    const store = businessStore();

    const businessId = typeof claims.businessId === "string" ? claims.businessId : "";
    let memberId = typeof (claims as { memberId?: unknown }).memberId === "string" ? (claims as { memberId: string }).memberId : "";
    if (!memberId) {
      // Invited members: the hidden email carries the employee name; the stored member is keyed by it.
      const employeeName = (decoded.email ?? "").split("@")[0] ?? "";
      try {
        memberId = memberDocumentId(businessId, employeeName);
      } catch {
        return unauthorized(403);
      }
    }

    const [member, business] = await Promise.all([store.getMember(memberId), store.getBusiness(businessId)]);
    const decision = decideBusinessAccess({
      claims,
      uid: decoded.uid,
      member,
      business,
      requiredRole: options.role,
    });
    if (!decision.ok || !member || !business) return unauthorized(403);

    return { session: { uid: decoded.uid, businessId: decision.businessId, role: decision.role, member, business }, error: null };
  } catch (error) {
    log.warn("Business member verification failed:", error);
    return unauthorized(401);
  }
}
