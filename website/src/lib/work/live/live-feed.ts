import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import { listAuditEvents, type AuditEvent } from "../audit/audit-feed";
import { missionBelongsTo } from "../coworkers/coworker-status";
import { listRecentMissionCycles } from "../mission-cycle-store";
import type { WorkMissionCycle } from "../mission-runtime-contracts";

/**
 * What a worker is doing right now, read from the records the engine writes as
 * it goes: the cycle that is running, the steps it planned, and the receipt of
 * each step as it starts and finishes. Nothing is inferred or invented; a step
 * with no receipt yet is shown as waiting, not as done.
 */
export type LiveStepState = "waiting" | "running" | "done" | "failed" | "blocked" | "needs_you";

export type LiveStep = {
  id: string;
  title: string;
  tool: string;
  state: LiveStepState;
  /** What the tool printed or returned, once it has. */
  output: string | null;
};

export type LiveMission = {
  missionId: string;
  title: string;
  status: WorkMission["status"];
  mode: WorkMission["schedule"]["mode"];
  nextWakeAt: string | null;
  cycle: {
    id: string;
    status: WorkMissionCycle["status"];
    startedAt: string | null;
    note: string | null;
  } | null;
  steps: LiveStep[];
};

export type LiveFeed = {
  /** True while a cycle is queued or running. */
  working: boolean;
  missions: LiveMission[];
  recent: AuditEvent[];
  at: string;
};

const LIVE = new Set<WorkMission["status"]>([
  "active", "running", "sleeping", "awaiting_action_approval", "waiting_external", "evaluating",
]);

function stepState(event: AuditEvent | undefined, cycleRunning: boolean): LiveStepState {
  if (!event) return "waiting";
  switch (event.outcome) {
    case "permitted":
      // A receipt written before the tool finishes is "started": still running.
      return event.result === null && cycleRunning ? "running" : "done";
    case "failed":
      return "failed";
    case "refused":
      return "blocked";
    default:
      return "needs_you";
  }
}

export async function buildLiveFeed(
  db: Firestore,
  userId: string,
  missions: readonly WorkMission[],
  worker: { id: string; isDefault: boolean }
): Promise<LiveFeed> {
  const mine = missions.filter(
    (mission) => mission.user_id === userId && missionBelongsTo(mission, worker.id, worker.isDefault)
  );
  const live = mine.filter((mission) => LIVE.has(mission.status)).slice(0, 4);
  const cycles = live.length ? await listRecentMissionCycles(db, userId, 40, live.map((mission) => mission.id)).catch(() => []) : [];
  const events = await listAuditEvents(db, userId, mine, {
    coworkerId: worker.id,
    includeUnassigned: worker.isDefault,
    limit: 60,
  }).catch(() => [] as AuditEvent[]);

  const result: LiveMission[] = [];
  for (const mission of live) {
    const cycle = cycles.find((candidate) => candidate.mission_id === mission.id) ?? null;
    const running = cycle ? cycle.status === "running" || cycle.status === "queued" : false;
    let steps: LiveStep[] = [];
    if (cycle?.plan_id) {
      try {
        const plan = (await db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc(cycle.plan_id).get()).data();
        const actions = Array.isArray(plan?.actions) ? (plan.actions as Array<Record<string, unknown>>) : [];
        steps = actions
          .filter((action) => typeof action.id === "string" && cycle.action_ids.includes(action.id))
          .map((action) => {
            const id = String(action.id);
            const event = events.find((entry) => entry.cycleId === cycle.id && entry.actionId === id);
            return {
              id,
              title: redactSensitiveMemoryText(String(action.title ?? "Step")).slice(0, 160),
              tool: String(action.tool_name ?? action.operation_name ?? "tool"),
              state: stepState(event, running),
              output: event?.result ?? null,
            };
          });
      } catch {
        steps = [];
      }
    }
    result.push({
      missionId: mission.id,
      title: mission.title,
      status: mission.status,
      mode: mission.schedule.mode,
      nextWakeAt: mission.next_wake_at,
      cycle: cycle
        ? {
            id: cycle.id,
            status: cycle.status,
            startedAt: cycle.started_at,
            note: cycle.summary ? redactSensitiveMemoryText(cycle.summary).slice(0, 600) : cycle.error,
          }
        : null,
      steps,
    });
  }

  return {
    working: result.some((entry) => entry.cycle?.status === "running" || entry.cycle?.status === "queued"),
    missions: result,
    recent: events.slice(0, 12),
    at: new Date().toISOString(),
  };
}
