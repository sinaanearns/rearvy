import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { normalizeMissionCycle } from "./mission-runtime-contracts";
import { isMissingFirestoreIndexError } from "@/lib/assistant-alerts-resilience";

export async function listRecentMissionCycles(
  db: Firestore,
  userId: string,
  limit = 50,
  missionIds?: readonly string[]
) {
  const ids = missionIds ? Array.from(new Set(missionIds)) : undefined;
  if (ids?.length === 0) return [];
  const safeLimit = Math.min(Math.max(Math.floor(limit) || 50, 1), 100);
  const base = db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .where("user_id", "==", userId)
    .where("cycle_type", "==", "execution");
  // Avoid multiple queries for large histories: one bounded owner query is
  // cheaper than downloading up to 100 records for each IN-query group.
  const narrowed = ids && ids.length <= 30;
  const query = narrowed ? base.where("mission_id", "in", ids) : base;
  let snapshot;
  try {
    snapshot = await query.orderBy("created_at", "desc").limit(safeLimit).get();
  } catch (error) {
    if (!narrowed || !isMissingFirestoreIndexError(error)) throw error;
    snapshot = await base.orderBy("created_at", "desc").limit(safeLimit).get();
  }
  return snapshot.docs.flatMap((document) => {
    try {
      const cycle = normalizeMissionCycle(document.id, document.data());
      return cycle.user_id === userId && (!ids || ids.includes(cycle.mission_id)) ? [cycle] : [];
    } catch {
      return [];
    }
  });
}
