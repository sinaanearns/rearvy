import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { writeAuditEvent } from "@/lib/audit/writer";
import { createAdoptExistingUser } from "./adopt-existing";
import { createMemberUser } from "./create-member-user";
import { createFirestoreBusinessStore } from "./firestore-store";
import { MEMBER_EMAIL_DOMAIN } from "./ids";
import { createBusinessAccounts, type BusinessAccountsDeps } from "./service";

/** Audit actor for actions taken from the platform admin console. */
export const PLATFORM_ADMIN_ACTOR = "platform-admin";

export function createFirebaseBusinessDeps(actor: string): BusinessAccountsDeps {
  return {
    store: createFirestoreBusinessStore(adminDb),
    auth: {
      createUser: (input) =>
        createMemberUser(
          {
            create: async ({ email, password, displayName }) => {
              const user = await adminAuth.createUser({ email, password, displayName, emailVerified: true });
              return { uid: user.uid };
            },
            findByEmail: async (email) => {
              try {
                const user = await adminAuth.getUserByEmail(email);
                return { uid: user.uid, claims: user.customClaims };
              } catch (error) {
                if ((error as { code?: string }).code === "auth/user-not-found") return null;
                throw error;
              }
            },
            remove: (uid) => adminAuth.deleteUser(uid),
          },
          input
        ),
      async setClaims(uid, claims) {
        await adminAuth.setCustomUserClaims(uid, claims);
      },
      async deleteUser(uid) {
        await adminAuth.deleteUser(uid);
      },
      async setDisabled(uid, disabled) {
        await adminAuth.updateUser(uid, { disabled });
      },
      async revokeSessions(uid) {
        await adminAuth.revokeRefreshTokens(uid);
      },
    },
    audit: async (event) => {
      await writeAuditEvent({
        userId: actor,
        category: "business_accounts",
        action: event.action,
        resourceId: event.resourceId,
        metadata: event.metadata,
        severity: "medium",
      });
    },
  };
}

/** Makes someone who already signs in to Rearvy the owner of a new business, keeping their login. */
export function adoptExistingUserFor(actor: string) {
  return createAdoptExistingUser({
    store: createFirestoreBusinessStore(adminDb),
    auth: {
      getUser: async (uid) => {
        try {
          const user = await adminAuth.getUser(uid);
          return { uid: user.uid, email: user.email ?? null, displayName: user.displayName ?? null, claims: user.customClaims };
        } catch (error) {
          if ((error as { code?: string }).code === "auth/user-not-found") return null;
          throw error;
        }
      },
      setClaims: (uid, claims) => adminAuth.setCustomUserClaims(uid, claims),
      revokeSessions: (uid) => adminAuth.revokeRefreshTokens(uid),
    },
    audit: createFirebaseBusinessDeps(actor).audit,
  });
}

/**
 * People who have signed in to Rearvy and are not yet part of any business,
 * newest sign-in first. This is who the platform admin can approve. Business
 * members' hidden sign-ins are left out.
 */
export async function listApprovablePeople(options: { query?: string; limit?: number } = {}) {
  const needle = (options.query ?? "").trim().toLowerCase();
  const people: Array<{ uid: string; email: string; name: string; createdAt: string | null; lastSignInAt: string | null }> = [];
  let pageToken: string | undefined;
  // Bounded: two pages of 1,000 is more than this deployment has people.
  for (let page = 0; page < 2; page += 1) {
    const result = await adminAuth.listUsers(1000, pageToken);
    for (const user of result.users) {
      const email = user.email ?? "";
      if (!email || user.disabled || typeof user.customClaims?.businessId === "string") continue;
      if (email.toLowerCase().endsWith(`@${MEMBER_EMAIL_DOMAIN}`) || email.toLowerCase().includes(`.${MEMBER_EMAIL_DOMAIN}`)) continue;
      const name = user.displayName ?? "";
      if (needle && !email.toLowerCase().includes(needle) && !name.toLowerCase().includes(needle)) continue;
      people.push({
        uid: user.uid,
        email,
        name,
        createdAt: user.metadata.creationTime ? new Date(user.metadata.creationTime).toISOString() : null,
        lastSignInAt: user.metadata.lastSignInTime ? new Date(user.metadata.lastSignInTime).toISOString() : null,
      });
    }
    pageToken = result.pageToken;
    if (!pageToken) break;
  }
  return people
    .sort((a, b) => (b.lastSignInAt ?? "").localeCompare(a.lastSignInAt ?? ""))
    .slice(0, Math.max(1, Math.min(options.limit ?? 200, 500)));
}

export function businessAccountsFor(actor: string) {
  return createBusinessAccounts(createFirebaseBusinessDeps(actor));
}

export function businessStore() {
  return createFirestoreBusinessStore(adminDb);
}
