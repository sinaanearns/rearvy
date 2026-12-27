import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";

/**
 * Remembers which island suggestions a user dismissed or postponed. The
 * collection is server-only (the default-deny rules keep clients out) and every
 * document id is derived from the user id, so one user can never read or
 * overwrite another's choices.
 *
 * A dismissal is tied to the evidence fingerprint it was made against. The
 * suggestion comes back only when that fingerprint changes materially, or when
 * a "later" postponement ends.
 */
export const LATER_DELAY_MS = 4 * 60 * 60 * 1000;

export type DismissalRecord = {
  key: string;
  fingerprint: string;
  /** Null for a permanent dismissal; an instant for "Later". */
  snoozedUntil: number | null;
  handoffTaskId: string | null;
};

type DismissalDoc = {
  user_id: string;
  key: string;
  fingerprint: string;
  snoozed_until: number | null;
  handoff_task_id: string | null;
  updated_at: string;
};

export function dismissalId(userId: string, key: string): string {
  return `dismissal_${createHash("sha256").update(userId).update("\0").update(key).digest("hex")}`;
}

export async function recordDismissal(
  db: Firestore,
  userId: string,
  input: { key: string; fingerprint: string; mode: "dismiss" | "later" | "handoff"; now: number; taskId?: string }
): Promise<void> {
  const doc: DismissalDoc = {
    user_id: userId,
    key: input.key,
    fingerprint: input.fingerprint,
    snoozed_until: input.mode === "later" ? input.now + LATER_DELAY_MS : null,
    handoff_task_id: input.taskId ?? null,
    updated_at: new Date(input.now).toISOString(),
  };
  await db.collection(COLLECTIONS.ASSISTANT_ISLAND_DISMISSALS).doc(dismissalId(userId, input.key)).set(doc);
}

export async function loadDismissals(db: Firestore, userId: string, keys: readonly string[]): Promise<Map<string, DismissalRecord>> {
  const out = new Map<string, DismissalRecord>();
  const unique = Array.from(new Set(keys)).slice(0, 100);
  if (unique.length === 0) return out;
  const refs = unique.map((key) => db.collection(COLLECTIONS.ASSISTANT_ISLAND_DISMISSALS).doc(dismissalId(userId, key)));
  const snapshots = await Promise.all(refs.map((ref) => ref.get()));
  for (const snapshot of snapshots) {
    const data = snapshot.data() as DismissalDoc | undefined;
    // The id already binds the user, but a mismatch must still never apply.
    if (!snapshot.exists || !data || data.user_id !== userId) continue;
    out.set(data.key, {
      key: data.key,
      fingerprint: data.fingerprint,
      snoozedUntil: typeof data.snoozed_until === "number" ? data.snoozed_until : null,
      handoffTaskId: data.handoff_task_id ?? null,
    });
  }
  return out;
}

/** True when a remembered dismissal still applies to the suggestion as it stands now. */
export function isSuppressed(record: DismissalRecord | undefined, fingerprint: string, now: number): boolean {
  if (!record) return false;
  // The supporting evidence changed materially: surface it again.
  if (record.fingerprint !== fingerprint) return false;
  if (record.snoozedUntil === null) return true;
  return now < record.snoozedUntil;
}
