import type { Firestore } from "firebase-admin/firestore";

import {
  COLLECTIONS,
  type WorkActionRequest,
} from "@/lib/firebase/schema";
import {
  approveMissionActionRequest,
  normalizeMissionActionRequest,
  rejectMissionActionRequest,
} from "./mission-approval";
import { normalizeMissionCycle } from "./mission-runtime-contracts";
import { normalizeWorkMissionDocument, WorkMissionValidationError } from "./missions";

function persisted<T extends { id: string }>(record: T) {
  const { id: _id, ...document } = record;
  return document;
}

export async function listPendingMissionActionRequests(
  db: Firestore,
  userId: string,
  limit = 100
) {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_ACTION_REQUESTS)
    .where("user_id", "==", userId)
    .where("status", "==", "pending")
    .orderBy("created_at", "desc")
    .limit(Math.min(Math.max(Math.floor(limit), 1), 100))
    .get();
  return snapshot.docs
    .flatMap((document) => {
      try {
        return [normalizeMissionActionRequest(document.id, document.data())];
      } catch {
        return [];
      }
    })
    .sort((left, right) => right.created_at.localeCompare(left.created_at));
}

export async function reviewMissionActionRequest(
  db: Firestore,
  userId: string,
  missionId: string,
  requestId: string,
  action: "approve" | "reject",
  now?: string
) {
  const requestRef = db
    .collection(COLLECTIONS.WORK_ACTION_REQUESTS)
    .doc(requestId);

  return db.runTransaction(async (transaction) => {
    const requestSnapshot = await transaction.get(requestRef);
    const requestData = requestSnapshot.data();
    if (!requestSnapshot.exists || !requestData) return null;
    const request = normalizeMissionActionRequest(
      requestSnapshot.id,
      requestData
    );
    if (request.user_id !== userId) return null;
    if (request.mission_id !== missionId) return null;
    if (!request.cycle_id) {
      throw new WorkMissionValidationError(
        "This action request is not attached to a resumable mission cycle."
      );
    }
    const missionRef = db
      .collection(COLLECTIONS.WORK_MISSIONS)
      .doc(request.mission_id);
    const cycleRef = db
      .collection(COLLECTIONS.WORK_MISSION_CYCLES)
      .doc(request.cycle_id);
    const [missionSnapshot, cycleSnapshot] = await Promise.all([
      transaction.get(missionRef),
      transaction.get(cycleRef),
    ]);
    const missionData = missionSnapshot.data();
    const cycleData = cycleSnapshot.data();
    if (!missionSnapshot.exists || !missionData || !cycleSnapshot.exists || !cycleData) {
      throw new WorkMissionValidationError(
        "The mission cycle for this approval no longer exists."
      );
    }
    const mission = normalizeWorkMissionDocument(missionSnapshot.id, missionData);
    const cycle = normalizeMissionCycle(cycleSnapshot.id, cycleData);
    if (
      mission.user_id !== userId ||
      mission.status !== "awaiting_action_approval" ||
      mission.version !== request.contract_version ||
      cycle.mission_id !== mission.id ||
      cycle.status !== "awaiting_action_approval" ||
      cycle.approval_request_id !== request.id
    ) {
      throw new WorkMissionValidationError(
        "The action approval is stale or no longer matches the active mission cycle."
      );
    }
    const reviewed: WorkActionRequest =
      action === "approve"
        ? approveMissionActionRequest(request, userId, now)
        : rejectMissionActionRequest(request, userId, now);
    transaction.set(requestRef, persisted(reviewed));
    return { actionRequest: reviewed, mission, cycle };
  });
}
