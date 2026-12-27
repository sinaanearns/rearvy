import type { Firestore } from "firebase-admin/firestore";

import { reviewMissionActionRequest } from "../mission-action-store";
import { runMissionCycle } from "../mission-runtime";
import { notifyAgentCycle } from "./agent-notifications";

/**
 * Records the owner's decision on one waiting action and carries on with the
 * cycle that was waiting for it.
 *
 * The in-app approval button and a reply in a linked chat channel are the same
 * decision and must have the same effect, so both go through here. Ownership,
 * staleness and the exact-action digest are all checked by
 * `reviewMissionActionRequest`; nothing here widens what an approval means.
 */
export async function reviewAndResumeMissionAction(
  db: Firestore,
  userId: string,
  input: {
    missionId: string;
    requestId: string;
    action: "approve" | "reject";
    isDesktopApp?: boolean;
  }
) {
  const reviewed = await reviewMissionActionRequest(
    db,
    userId,
    input.missionId,
    input.requestId,
    input.action
  );
  if (!reviewed) return null;
  const result = await runMissionCycle(db, {
    missionId: reviewed.mission.id,
    cycleId: reviewed.cycle.id,
    workerId: reviewed.cycle.worker_id,
    resumeActionRequestId: reviewed.actionRequest.id,
    isDesktopApp: input.isDesktopApp ?? false,
  });
  await notifyAgentCycle(db, result.mission, result.cycle);
  return { ...result, actionRequest: reviewed.actionRequest };
}
