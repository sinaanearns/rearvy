import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { deleteWorkMission } from "../mission-store";
import { resetAgentComputer } from "./computer/agent-computer";

const PAGE = 400;
const MISSION_PAGE = 100;

/**
 * Everything an owner has built or said to their agent that is keyed by their
 * uid in a `user_id` field. Deliberately NOT here: the usage ledger and
 * platform ledger (spend must stay countable), invites (an entitlement, not
 * agent data), kill switches (an operator control), and paired devices (the
 * owner revokes a device on its own screen). Queued local jobs and process
 * sessions are here because they are work the reset has to stop.
 */
export const AGENT_RESET_COLLECTIONS = [
  COLLECTIONS.WORK_AGENT_MESSAGES,
  COLLECTIONS.WORK_MISSION_MEMORIES,
  COLLECTIONS.WORK_MISSION_PROCEDURES,
  COLLECTIONS.WORK_MISSION_BROWSER_SESSIONS,
  COLLECTIONS.WORK_ARTIFACTS,
  COLLECTIONS.WORK_TASKS,
  COLLECTIONS.WORK_LISTENERS,
  COLLECTIONS.WORK_SCHEDULED_AUTOMATIONS,
  COLLECTIONS.WORK_AUTOMATION_RUNS,
  COLLECTIONS.WORK_CHANNEL_CONNECTIONS,
  COLLECTIONS.WORK_CHANNEL_MESSAGES,
  COLLECTIONS.WORK_LOCAL_JOBS,
  COLLECTIONS.WORK_PROCESS_SESSIONS,
  COLLECTIONS.WORK_SOURCE_TASKS,
  COLLECTIONS.WORK_SOURCE_CANDIDATES,
  COLLECTIONS.WORK_DIARY_ENTRIES,
  COLLECTIONS.WORK_COWORKERS,
  COLLECTIONS.WORK_COWORKER_GROUPS,
  COLLECTIONS.WORK_COWORKER_QUALITIES,
  COLLECTIONS.WORK_COWORKER_REVIEWS,
  COLLECTIONS.WORK_COWORKER_ASSIGNMENTS,
] as const;

/** Documents whose id is the owner's uid. */
const OWNER_KEYED_COLLECTIONS = [
  COLLECTIONS.WORK_AGENTS,
  COLLECTIONS.WORK_BOUNDARIES,
] as const;

export type AgentResetResult = {
  missionsDeleted: number;
  recordsDeleted: number;
  computerDeleted: boolean;
  /** Parts that could not finish. The reset is safe to run again. */
  failures: string[];
};

async function deleteOwned(db: Firestore, collection: string, userId: string) {
  let deleted = 0;
  for (;;) {
    const snapshot = await db
      .collection(collection)
      .where("user_id", "==", userId)
      .limit(PAGE)
      .get();
    if (snapshot.empty) return deleted;
    const batch = db.batch();
    for (const entry of snapshot.docs) batch.delete(entry.ref);
    await batch.commit();
    deleted += snapshot.size;
    if (snapshot.size < PAGE) return deleted;
  }
}

/**
 * The owner's Reset. It stops running work first (revoking leases so an
 * in-flight cycle cannot commit), then deletes tasks with their cycles,
 * approvals, receipts and memories, and then the conversation, schedules,
 * sources, channel bindings, roster, boundaries, browser contexts, artifacts
 * and cloud computer. It needs no entitlement and no allowance, so it still
 * works after a monthly limit or a closed program.
 *
 * Every step is independent and idempotent: a failure is reported and the same
 * call finishes the rest next time.
 */
export async function resetAgent(
  db: Firestore,
  userId: string,
  deps: {
    now?: string;
    resetComputer?: typeof resetAgentComputer;
    deleteAttachments?: (userId: string) => Promise<void>;
  } = {}
): Promise<AgentResetResult> {
  const result: AgentResetResult = {
    missionsDeleted: 0,
    recordsDeleted: 0,
    computerDeleted: false,
    failures: [],
  };

  // Missions first, so no schedule can wake while the rest is being removed.
  const failedMissions = new Set<string>();
  for (;;) {
    const snapshot = await db
      .collection(COLLECTIONS.WORK_MISSIONS)
      .where("user_id", "==", userId)
      .limit(MISSION_PAGE + failedMissions.size)
      .get();
    const pending = snapshot.docs.filter((entry) => !failedMissions.has(entry.id));
    if (pending.length === 0) break;
    for (const entry of pending) {
      try {
        const deleted = await deleteWorkMission(db, userId, entry.id, {
          now: deps.now,
          force: true,
        });
        if (deleted) {
          result.missionsDeleted += 1;
          result.recordsDeleted += deleted.deletedRelated;
        }
      } catch {
        failedMissions.add(entry.id);
      }
    }
  }
  if (failedMissions.size > 0) {
    result.failures.push(`${failedMissions.size} task(s) could not be removed`);
  }

  for (const collection of AGENT_RESET_COLLECTIONS) {
    try {
      result.recordsDeleted += await deleteOwned(db, collection, userId);
    } catch {
      result.failures.push(collection);
    }
  }

  for (const collection of OWNER_KEYED_COLLECTIONS) {
    try {
      await db.collection(collection).doc(userId).delete();
    } catch {
      result.failures.push(collection);
    }
  }

  try {
    const deleteAttachments =
      deps.deleteAttachments ??
      (await import("./agent-attachment-storage")).deleteAgentAttachments;
    await deleteAttachments(userId);
  } catch {
    result.failures.push("attachments");
  }

  try {
    const computer = await (deps.resetComputer ?? resetAgentComputer)(db, userId);
    result.computerDeleted = computer.deleted;
  } catch {
    result.failures.push("cloud computer");
  }

  return result;
}
