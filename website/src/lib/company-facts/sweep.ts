import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { invalidatePromptMemoryCandidates } from "@/lib/memory-store";

/**
 * Memories are notes the assistant saved earlier ("our company is GYT"). When a company fact is deleted or
 * replaced, the notes that repeat the old value would keep contradicting it, so they go too: deleted outright
 * when the fact is forgotten, switched off when it is only replaced (the new value wins and nothing is lost for
 * good by a correction).
 */

const MIN_NEEDLE = 3;
const SCAN_LIMIT = 500;

export function mentionsValue(content: string, value: string): boolean {
  const needle = value.trim();
  if (needle.length < MIN_NEEDLE) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Whole words only, so "GYT" does not match inside another word.
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "iu").test(content);
}

export async function sweepMemoriesMentioning(
  db: Firestore,
  userId: string,
  value: string,
  mode: "delete" | "deactivate"
): Promise<number> {
  if (value.trim().length < MIN_NEEDLE) return 0;
  const snapshot = await db.collection(COLLECTIONS.MEMORIES).where("user_id", "==", userId).limit(SCAN_LIMIT).get();
  let affected = 0;
  for (const doc of snapshot.docs) {
    const data = doc.data() as { content?: unknown; is_active?: unknown };
    if (typeof data.content !== "string" || !mentionsValue(data.content, value)) continue;
    if (mode === "delete") {
      await doc.ref.delete();
      affected += 1;
    } else if (data.is_active !== false) {
      await doc.ref.set({ is_active: false, superseded_at: new Date().toISOString() }, { merge: true });
      affected += 1;
    }
  }
  if (affected > 0) invalidatePromptMemoryCandidates(userId);
  return affected;
}
