import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { queryWithIndexFallback } from "@/lib/rearvy-connectors/data-source-memory";
import { diagnosticExpiry } from "@/lib/storage-policy";
import {
  MAX_DETAIL,
  MAX_TITLE,
  clip,
  toActivityRecord,
  type AiActivity,
  type AiActivityDraft,
} from "./ai-activity";

const DEFAULT_LIMIT = 60;
const MAX_LIMIT = 200;
/** How many recent entries a text search looks through. */
const SEARCH_WINDOW = 400;

function activityId(userId: string, draft: AiActivityDraft, createdAt: string): string | null {
  if (!draft.dedupeKey) return null;
  return createHash("sha256").update(`${userId}:${draft.dedupeKey}`).digest("hex").slice(0, 32);
}

/** Records what the AI did. Failing to log must never fail the work itself. */
export async function recordAiActivities(
  adminDb: Pick<Firestore, "collection" | "batch">,
  userId: string,
  drafts: AiActivityDraft[],
  now: Date = new Date()
): Promise<number> {
  const entries = drafts.filter((draft) => draft.title.trim());
  if (!userId || entries.length === 0) return 0;
  const createdAt = now.toISOString();
  const expiresAt = diagnosticExpiry("ai_activity", now);
  const batch = adminDb.batch();
  const collection = adminDb.collection(COLLECTIONS.AI_ACTIVITY);
  entries.slice(0, 40).forEach((draft, index) => {
    const id = activityId(userId, draft, createdAt);
    const ref = id ? collection.doc(id) : collection.doc();
    batch.set(ref, {
      user_id: userId,
      kind: draft.kind,
      title: clip(draft.title, MAX_TITLE),
      detail: draft.detail ? clip(draft.detail, MAX_DETAIL) : null,
      status: draft.status,
      source: draft.source,
      // Entries from one turn keep their order when listed newest first.
      created_at: new Date(now.getTime() + index).toISOString(),
      expires_at: expiresAt,
    });
  });
  await batch.commit();
  return entries.length;
}

function matchesQuery(activity: AiActivity, query: string): boolean {
  const needle = query.toLowerCase();
  return `${activity.title} ${activity.detail ?? ""} ${activity.kind}`.toLowerCase().includes(needle);
}

export async function listAiActivity(
  adminDb: Pick<Firestore, "collection">,
  userId: string,
  options: { limit?: number; before?: string | null; query?: string | null } = {}
): Promise<AiActivity[]> {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Math.floor(options.limit ?? DEFAULT_LIMIT)));
  const query = options.query?.trim() ?? "";
  const window = query ? SEARCH_WINDOW : limit;
  const before = options.before && !Number.isNaN(Date.parse(options.before)) ? options.before : null;
  const ownerQuery = adminDb.collection(COLLECTIONS.AI_ACTIVITY).where("user_id", "==", userId);
  let base = ownerQuery;
  if (before) base = base.where("created_at", "<", before);

  const docs = await queryWithIndexFallback(
    async () => (await base.orderBy("created_at", "desc").limit(window).get()).docs,
    // The composite index may not be deployed; read this user's entries and sort here.
    async () =>
      (await ownerQuery.limit(window).get()).docs
        .sort((left, right) => String(right.get("created_at")).localeCompare(String(left.get("created_at"))))
        .slice(0, window)
  );

  return docs
    .map((doc) => toActivityRecord(doc.id, doc.data() as Record<string, unknown>))
    .filter((activity): activity is AiActivity => activity !== null)
    .filter((activity) => (before ? activity.created_at < before : true))
    .filter((activity) => (query ? matchesQuery(activity, query) : true))
    .slice(0, limit);
}

/** Deletes one entry the user owns. Returns false when it is not theirs or is gone. */
export async function deleteAiActivity(
  adminDb: Pick<Firestore, "collection">,
  userId: string,
  id: string
): Promise<boolean> {
  const ref = adminDb.collection(COLLECTIONS.AI_ACTIVITY).doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists || snapshot.get("user_id") !== userId) return false;
  await ref.delete();
  return true;
}
