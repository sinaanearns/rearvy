import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import { normalizeMissionActionReceipt } from "../mission-runtime-contracts";

/**
 * What a worker did, was refused, or is waiting to do, read from the immutable
 * action receipts the mission engine already writes for every action it judges.
 * Nothing here is a second record: the receipt is written before an action runs
 * and finalized after, so this feed cannot show an action that was not recorded.
 */
export type AuditOutcome = "permitted" | "refused" | "failed" | "waiting";

export type AuditEvent = {
  id: string;
  at: string;
  missionId: string;
  missionTitle: string;
  /** The planned step this receipt belongs to, so live views can match them up. */
  actionId: string;
  cycleId: string;
  coworkerId: string | null;
  /** Native tool name, or `server/operation` for a connector action. */
  action: string;
  capability: string;
  risk: string;
  outcome: AuditOutcome;
  /** What was asked of the tool, already redacted when it was recorded. */
  input: string;
  /** What came back, or why the action did not run. */
  result: string | null;
  /** The rules that decided it: the contract, the floor, or a boundary of the owner's. */
  reasons: string[];
};

const MAX_MISSIONS = 15;
const PER_MISSION = 30;
const DEFAULT_LIMIT = 100;

function outcomeOf(status: string): AuditOutcome {
  switch (status) {
    case "succeeded":
    case "started":
      return "permitted";
    case "denied":
      return "refused";
    case "failed":
      return "failed";
    default:
      return "waiting";
  }
}

function clean(value: string | null, max: number) {
  return value === null ? null : redactSensitiveMemoryText(value).slice(0, max);
}

/**
 * The owner's recent audit trail, newest first. Scoped to one worker when a
 * `coworkerId` is given; `includeUnassigned` adds the work that predates the
 * roster, which belongs to the default worker.
 */
export async function listAuditEvents(
  db: Firestore,
  userId: string,
  missions: readonly WorkMission[],
  options: { coworkerId?: string; includeUnassigned?: boolean; limit?: number } = {}
): Promise<AuditEvent[]> {
  const limit = Math.min(Math.max(Math.floor(options.limit ?? DEFAULT_LIMIT), 1), 200);
  const scoped = missions
    .filter((mission) => mission.user_id === userId)
    .filter((mission) => {
      if (!options.coworkerId) return true;
      if (mission.coworker_id === null) return options.includeUnassigned === true;
      return mission.coworker_id === options.coworkerId;
    })
    .slice(0, MAX_MISSIONS);

  const batches = await Promise.all(
    scoped.map(async (mission) => {
      const snapshot = await db
        .collection(COLLECTIONS.WORK_ACTION_RECEIPTS)
        .where("mission_id", "==", mission.id)
        .orderBy("created_at", "desc")
        .limit(PER_MISSION)
        .get();
      return snapshot.docs.flatMap((document) => {
        try {
          const receipt = normalizeMissionActionReceipt(document.id, document.data());
          // Never trust the query alone for tenant isolation.
          if (receipt.user_id !== userId || receipt.mission_id !== mission.id) return [];
          const event: AuditEvent = {
            id: receipt.id,
            at: receipt.finished_at ?? receipt.created_at,
            missionId: mission.id,
            missionTitle: mission.title,
            actionId: receipt.action_id,
            cycleId: receipt.cycle_id,
            coworkerId: mission.coworker_id,
            action:
              receipt.tool_name ??
              `${receipt.mcp_server_id ?? "connector"}/${receipt.operation_name ?? "operation"}`,
            capability: receipt.capability_id,
            risk: receipt.risk,
            outcome: outcomeOf(receipt.status),
            input: clean(receipt.input_summary, 600) ?? "",
            result: clean(receipt.error ?? receipt.output_summary, 600),
            reasons: receipt.policy_reasons.map((reason) => clean(reason, 300) ?? ""),
          };
          return [event];
        } catch {
          return [];
        }
      });
    })
  );

  return batches
    .flat()
    .sort((left, right) => right.at.localeCompare(left.at) || left.id.localeCompare(right.id))
    .slice(0, limit);
}
