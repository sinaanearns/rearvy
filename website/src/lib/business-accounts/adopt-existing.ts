import {
  BusinessIdentityError,
  memberDocumentId,
  normalizeBusinessId,
  normalizeEmployeeName,
} from "./ids";
import {
  BusinessAccountsError,
  normalizeBusinessDisplayName,
  type AuditSink,
  type BusinessRecord,
  type BusinessStore,
  type MemberAuthPort,
  type MemberRecord,
} from "./service";

/**
 * Turns someone who already signs in to Rearvy into the owner of a new
 * business, keeping their existing login. The platform admin approves them; they
 * do not get a second account or a new password.
 *
 * Their business membership is carried by the member record plus the sign-in
 * claims `businessId`, `role` and `memberId`. The stored member is still the
 * authority (it must carry the same uid), so disabling it takes effect at once.
 */

export type ExistingUser = {
  uid: string;
  email: string | null;
  displayName: string | null;
  /** The person's current sign-in claims. A user who already has a business is refused. */
  claims: Record<string, unknown> | undefined;
};

export type AdoptDeps = {
  store: BusinessStore;
  auth: Pick<MemberAuthPort, "setClaims" | "revokeSessions"> & {
    getUser(uid: string): Promise<ExistingUser | null>;
  };
  audit: AuditSink;
  now?: () => Date;
};

/** A member name the business rules accept, taken from the person's own name or email. */
export function memberNameFor(user: Pick<ExistingUser, "email" | "displayName">): string {
  const source = (user.displayName || user.email?.split("@")[0] || "owner").toLowerCase();
  const cleaned = source
    .replace(/[^a-z0-9._]+/g, ".")
    .replace(/[._]{2,}/g, ".")
    .replace(/^[._]+|[._]+$/g, "")
    .slice(0, 32)
    .replace(/[._]+$/g, "");
  try {
    return normalizeEmployeeName(cleaned);
  } catch {
    return "owner";
  }
}

function normalizeCeiling(value: unknown): number {
  const amount = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 100_000) {
    throw new BusinessAccountsError("The monthly ceiling must be between 0 and 100,000 dollars.");
  }
  return Math.round(amount * 100) / 100;
}

export function createAdoptExistingUser(deps: AdoptDeps) {
  const clock = () => (deps.now ? deps.now() : new Date());

  return async function adoptExistingUser(input: {
    uid: unknown;
    businessId: unknown;
    businessName: unknown;
    platformCeilingUsdMonthly: unknown;
  }): Promise<{ business: BusinessRecord; member: MemberRecord }> {
    if (typeof input.uid !== "string" || !input.uid.trim() || input.uid.length > 128) {
      throw new BusinessAccountsError("Choose the person to make a business account.");
    }
    let businessId: string;
    let name: string;
    try {
      businessId = normalizeBusinessId(input.businessId);
      name = normalizeBusinessDisplayName(input.businessName);
    } catch (error) {
      if (error instanceof BusinessIdentityError) throw new BusinessAccountsError(error.message);
      throw error;
    }
    const ceiling = normalizeCeiling(input.platformCeilingUsdMonthly);

    const user = await deps.auth.getUser(input.uid);
    if (!user) throw new BusinessAccountsError("That person was not found.", 404);
    if (typeof user.claims?.businessId === "string") {
      throw new BusinessAccountsError("That person already belongs to a business account.", 409);
    }

    const now = clock().toISOString();
    const business: BusinessRecord = {
      id: businessId,
      name,
      status: "active",
      platformCeilingUsdMonthly: ceiling,
      createdAt: now,
      updatedAt: now,
    };
    if (!(await deps.store.createBusiness(business))) {
      throw new BusinessAccountsError("That Business ID is already taken.", 409);
    }

    const employeeName = memberNameFor(user);
    const member: MemberRecord = {
      id: memberDocumentId(businessId, employeeName),
      businessId,
      employeeName,
      uid: user.uid,
      role: "owner",
      status: "active",
      createdAt: now,
    };
    if (!(await deps.store.createMember(member))) {
      throw new BusinessAccountsError("That name is already taken in this business.", 409);
    }

    try {
      await deps.auth.setClaims(user.uid, { businessId, role: "owner", memberId: member.id });
      // Their next token carries the new claims; signing them out makes that happen right away.
      await deps.auth.revokeSessions(user.uid);
    } catch (error) {
      // Without claims the member could never be used; keep it from lingering as an active owner.
      await deps.store.setMemberStatus(member.id, "disabled").catch(() => undefined);
      throw error;
    }

    await deps.audit({
      action: "business.adopt",
      resourceId: businessId,
      metadata: { memberId: member.id, uid: user.uid, platformCeilingUsdMonthly: ceiling },
    });
    return { business, member };
  };
}
