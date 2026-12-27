import type { Firestore } from "firebase-admin/firestore";

import { safeDocId } from "@/lib/firebase/doc-utils";
import { COLLECTIONS } from "@/lib/firebase/schema";
import type { MissionLoopSignal } from "./mission-loop-guard";

/**
 * Durable, bounded loop history for one mission.
 *
 * Kept in its own key-addressed document rather than on the mission contract so
 * a guard signal can never be mistaken for granted authority, and so history
 * survives a worker restart without widening the mission schema.
 */
const MAX_SIGNALS = 8;

export function missionLoopHistoryDocumentId(missionId: string) {
  return safeDocId("mission-loop", missionId).slice(0, 240);
}

function isSignal(value: unknown): value is MissionLoopSignal {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.cycleId === "string" &&
    typeof record.planDigest === "string" &&
    Array.isArray(record.actionDigests) &&
    typeof record.failed === "boolean" &&
    typeof record.progressed === "boolean"
  );
}

export async function readMissionLoopHistory(
  db: Firestore,
  missionId: string,
  contractVersion: number
): Promise<MissionLoopSignal[]> {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_MISSION_MEMORIES)
    .doc(missionLoopHistoryDocumentId(missionId))
    .get();
  const data = snapshot.data();
  if (!snapshot.exists || !data) return [];
  // A contract change invalidates the old history: the mission is allowed to
  // retry an approach the user has since rescoped.
  if (data.contract_version !== contractVersion) return [];
  const signals = Array.isArray(data.signals) ? data.signals : [];
  return signals
    .filter(isSignal)
    .map((signal) => ({
      cycleId: signal.cycleId,
      planDigest: signal.planDigest,
      actionDigests: signal.actionDigests.map((digest) => String(digest)),
      failed: signal.failed,
      errorDigest:
        typeof signal.errorDigest === "string" ? signal.errorDigest : null,
      progressed: signal.progressed,
    }))
    .slice(-MAX_SIGNALS);
}

export async function appendMissionLoopSignal(
  db: Firestore,
  input: {
    missionId: string;
    userId: string;
    contractVersion: number;
    signal: MissionLoopSignal;
    now: string;
  }
) {
  const reference = db
    .collection(COLLECTIONS.WORK_MISSION_MEMORIES)
    .doc(missionLoopHistoryDocumentId(input.missionId));
  const existing = await readMissionLoopHistory(
    db,
    input.missionId,
    input.contractVersion
  );
  const signals = [
    ...existing.filter((entry) => entry.cycleId !== input.signal.cycleId),
    input.signal,
  ].slice(-MAX_SIGNALS);
  await reference.set({
    user_id: input.userId,
    mission_id: input.missionId,
    contract_version: input.contractVersion,
    signals,
    updated_at: input.now,
  });
  return signals;
}
