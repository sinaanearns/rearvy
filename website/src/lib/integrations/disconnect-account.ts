import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  promoteDefaultAfterRemoval,
  requestedIntegrationId,
  resolveAccountDoc,
} from "./accounts";
import { enqueueSyncJob, triggerSyncWorker, type SyncProvider } from "./sync-jobs";

/**
 * Removes ONE connected account of a platform: the one the request names
 * (`integration_id`), or the platform's default. The other accounts stay
 * connected, and if the removed one was the default the oldest remaining
 * account becomes the default.
 *
 * Synced data for most platforms is stored per person, not per account, so
 * it is cleared and the remaining accounts are re-synced to rebuild it.
 */

const SYNCED_PROVIDERS: readonly string[] = [
  "shopify",
  "youtube",
  "instagram",
  "facebook",
  "linkedin",
  "github",
  "google_analytics",
  "razorpay",
  "gmail",
];

/** Deletes every document of a collection matching the filters, in pages. */
export async function deleteWhere(collection: string, filters: Array<[string, string]>) {
  for (;;) {
    let query: FirebaseFirestore.Query = adminDb.collection(collection);
    for (const [field, value] of filters) query = query.where(field, "==", value);
    const snapshot = await query.limit(400).get();
    if (snapshot.empty) return;
    const batch = adminDb.batch();
    snapshot.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    if (snapshot.size < 400) return;
  }
}

export async function disconnectAccount(input: {
  request: Request;
  userId: string;
  provider: string;
  /** Shown when nothing is connected. */
  label: string;
  /** Data synced per person for this platform (all its accounts). Rebuilt from the remaining accounts. */
  clearUserData?: (userId: string) => Promise<void>;
  /** Data stored per account, keyed by integration id. */
  clearAccountData?: (integrationId: string) => Promise<void>;
  /** Replaces the default deletion of the account record, e.g. to revoke at the provider first. */
  removeAccount?: (integrationId: string) => Promise<void>;
  /** Answer success when nothing is connected, so retries are harmless. */
  idempotent?: boolean;
}): Promise<NextResponse> {
  const integrationId = await requestedIntegrationId(input.request);
  const target = await resolveAccountDoc(adminDb, input.userId, input.provider, { integrationId });
  if (!target) {
    return input.idempotent
      ? NextResponse.json({ success: true, remaining: 0 })
      : NextResponse.json({ error: `No ${input.label} account found` }, { status: 404 });
  }

  if (input.removeAccount) await input.removeAccount(target.id);
  else await target.ref.delete();
  await deleteWhere(COLLECTIONS.INTEGRATION_SYNC_JOBS, [
    ["integration_id", target.id],
    ["provider", input.provider],
  ]);
  if (input.clearAccountData) await input.clearAccountData(target.id);

  const remaining = await promoteDefaultAfterRemoval(adminDb, input.userId, input.provider);

  if (input.clearUserData) {
    await input.clearUserData(input.userId);
    if (remaining.length > 0 && SYNCED_PROVIDERS.includes(input.provider)) {
      const provider = input.provider as SyncProvider;
      for (const doc of remaining) {
        await enqueueSyncJob(adminDb, { userId: input.userId, integrationId: doc.id, provider });
      }
      void triggerSyncWorker(provider);
    }
  }

  return NextResponse.json({ success: true, removed: target.id, remaining: remaining.length });
}
