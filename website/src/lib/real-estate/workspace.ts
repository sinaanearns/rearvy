import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS, type OrganizationMember } from "@/lib/firebase/schema";

export type RealEstateWorkspaceScope = {
  workspaceId: string;
  orgId: string | null;
  name: string;
  userId: string;
  canWrite: boolean;
};

export type RealEstateWorkspaceOption = {
  workspaceId: string;
  orgId: string | null;
  name: string;
  canWrite: boolean;
};

export type RealEstateWorkspaceResolution =
  | {
      ok: true;
      scope: RealEstateWorkspaceScope;
      options: RealEstateWorkspaceOption[];
    }
  | {
      ok: false;
      errorCode: "WORKSPACE_NOT_FOUND" | "WORKSPACE_SELECTION_REQUIRED";
      message: string;
      options: RealEstateWorkspaceOption[];
    };

type MembershipAccess = Pick<
  OrganizationMember,
  "org_id" | "role" | "granted_permissions"
>;

function personalWorkspace(userId: string): RealEstateWorkspaceOption {
  return {
    workspaceId: `user:${userId}`,
    orgId: null,
    name: "Personal real estate workspace",
    canWrite: true,
  };
}

function canWriteOrganization(
  ownerUserId: unknown,
  userId: string,
  membership: MembershipAccess | undefined
) {
  if (ownerUserId === userId) {
    return true;
  }

  if (!membership) {
    return false;
  }

  if (["owner", "admin", "manager"].includes(membership.role)) {
    return true;
  }

  return membership.granted_permissions.some(
    (permission) =>
      permission === "*" ||
      permission === "real_estate.write" ||
      permission === "real_estate.*"
  );
}

function normalizeRequestedWorkspaceId(value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }

  return trimmed.startsWith("org:") ? trimmed.slice(4) : trimmed;
}

export async function resolveRealEstateWorkspace(
  db: Firestore,
  userId: string,
  requestedWorkspaceId?: string | null
): Promise<RealEstateWorkspaceResolution> {
  const personal = personalWorkspace(userId);
  const requested = normalizeRequestedWorkspaceId(requestedWorkspaceId);

  if (requested === personal.workspaceId || requested === userId) {
    return { ok: true, scope: { ...personal, userId }, options: [personal] };
  }

  const [ownedSnapshot, membershipSnapshot] = await Promise.all([
    db
      .collection(COLLECTIONS.ORGANIZATIONS)
      .where("owner_user_id", "==", userId)
      .get(),
    db
      .collection(COLLECTIONS.ORGANIZATION_MEMBERS)
      .where("user_id", "==", userId)
      .get(),
  ]);

  const memberships = new Map<string, MembershipAccess>();
  for (const doc of membershipSnapshot.docs) {
    const data = doc.data() as Partial<OrganizationMember>;
    if (
      typeof data.org_id === "string" &&
      typeof data.role === "string" &&
      Array.isArray(data.granted_permissions)
    ) {
      memberships.set(data.org_id, {
        org_id: data.org_id,
        role: data.role,
        granted_permissions: data.granted_permissions.filter(
          (permission): permission is string => typeof permission === "string"
        ),
      });
    }
  }

  const organizationIds = new Set<string>([
    ...ownedSnapshot.docs.map((doc) => doc.id),
    ...memberships.keys(),
  ]);

  const organizationDocs =
    organizationIds.size === 0
      ? []
      : await db.getAll(
          ...Array.from(organizationIds, (orgId) =>
            db.collection(COLLECTIONS.ORGANIZATIONS).doc(orgId)
          )
        );

  const organizationOptions = organizationDocs.flatMap(
    (doc): RealEstateWorkspaceOption[] => {
      if (!doc.exists) {
        return [];
      }

      const data = doc.data() || {};
      const ownerUserId = data.owner_user_id;
      const membership = memberships.get(doc.id);
      if (ownerUserId !== userId && !membership) {
        return [];
      }

      return [
        {
          workspaceId: `org:${doc.id}`,
          orgId: doc.id,
          name:
            typeof data.name === "string" && data.name.trim()
              ? data.name.trim()
              : "Organization workspace",
          canWrite: canWriteOrganization(ownerUserId, userId, membership),
        },
      ];
    }
  );

  const options = [...organizationOptions, personal];

  if (requested) {
    const match = organizationOptions.find(
      (option) => option.orgId === requested || option.workspaceId === requested
    );
    if (!match) {
      return {
        ok: false,
        errorCode: "WORKSPACE_NOT_FOUND",
        message: "That real estate workspace is not available to this account.",
        options,
      };
    }

    return { ok: true, scope: { ...match, userId }, options };
  }

  if (organizationOptions.length === 1) {
    return {
      ok: true,
      scope: { ...organizationOptions[0], userId },
      options,
    };
  }

  if (organizationOptions.length > 1) {
    return {
      ok: false,
      errorCode: "WORKSPACE_SELECTION_REQUIRED",
      message:
        "This account belongs to multiple organizations. Choose which real estate workspace to use.",
      options,
    };
  }

  return { ok: true, scope: { ...personal, userId }, options };
}

export function assertRealEstateWriteAccess(scope: RealEstateWorkspaceScope) {
  if (!scope.canWrite) {
    throw new Error(
      "This account has read-only access to the selected real estate workspace."
    );
  }
}
