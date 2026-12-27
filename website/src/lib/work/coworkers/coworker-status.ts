import type { WorkMission } from "@/lib/firebase/schema";

/**
 * What a worker is doing right now, worked out from its tasks. Pure, so the
 * roster, the channel header and the tests all read the same answer.
 */
export type CoworkerState =
  /** A task is running a cycle or is due to take its next one on its own. */
  | "working"
  /** A task is parked on an action only its owner can approve. */
  | "needs_you"
  /** Tasks exist but every one of them is stopped. */
  | "stopped"
  /** Tasks wake on a schedule and are asleep until then. */
  | "scheduled"
  | "idle";

export type CoworkerStatus = {
  state: CoworkerState;
  label: string;
  /** Tasks that are still alive (not finished, canceled or stopped). */
  liveTasks: number;
  /** The soonest time a sleeping task will wake, when there is one. */
  nextWakeAt: string | null;
};

const LIVE_STATUSES = new Set<WorkMission["status"]>([
  "active",
  "running",
  "sleeping",
  "awaiting_action_approval",
  "waiting_external",
  "evaluating",
]);

export function missionBelongsTo(
  mission: Pick<WorkMission, "coworker_id">,
  coworkerId: string,
  isDefault: boolean
) {
  return mission.coworker_id === coworkerId || (isDefault && mission.coworker_id === null);
}

export function deriveCoworkerStatus(
  missions: readonly WorkMission[],
  coworkerId: string,
  isDefault: boolean
): CoworkerStatus {
  const mine = missions.filter((mission) => missionBelongsTo(mission, coworkerId, isDefault));
  const live = mine.filter((mission) => LIVE_STATUSES.has(mission.status));
  const wakes = live
    .map((mission) => mission.next_wake_at)
    .filter((value): value is string => typeof value === "string")
    .sort();
  const nextWakeAt = wakes[0] ?? null;

  if (live.some((mission) => mission.status === "awaiting_action_approval")) {
    return { state: "needs_you", label: "Needs you", liveTasks: live.length, nextWakeAt };
  }
  if (
    live.some(
      (mission) =>
        mission.status === "running" ||
        mission.status === "waiting_external" ||
        mission.status === "evaluating" ||
        // A continuous worker is never "asleep": it is between two cycles.
        mission.schedule.mode === "continuous"
    )
  ) {
    return { state: "working", label: "Working", liveTasks: live.length, nextWakeAt };
  }
  if (live.length > 0) {
    return { state: "scheduled", label: "Scheduled", liveTasks: live.length, nextWakeAt };
  }
  if (mine.some((mission) => mission.status === "paused")) {
    return { state: "stopped", label: "Stopped", liveTasks: 0, nextWakeAt: null };
  }
  return { state: "idle", label: "Idle", liveTasks: 0, nextWakeAt: null };
}

/** The tasks that Stop would pause, and Resume would wake. */
export function stoppableMissions(
  missions: readonly WorkMission[],
  coworkerId: string,
  isDefault: boolean
) {
  return missions.filter(
    (mission) =>
      missionBelongsTo(mission, coworkerId, isDefault) && LIVE_STATUSES.has(mission.status)
  );
}

export function resumableMissions(
  missions: readonly WorkMission[],
  coworkerId: string,
  isDefault: boolean
) {
  return missions.filter(
    (mission) =>
      missionBelongsTo(mission, coworkerId, isDefault) &&
      mission.status === "paused" &&
      mission.schedule.mode === "continuous"
  );
}

/**
 * Whether an open workspace should nudge this task to take its next cycle now.
 * The server scheduler is the primary clock; this only stops an open tab from
 * sitting idle beside a worker that is due, and a lease or a pending approval
 * keeps the nudge from doing anything the server would refuse anyway.
 */
export function isDueForNudge(mission: WorkMission, now: Date) {
  if (mission.schedule.mode !== "continuous") return false;
  // A cycle that is "running" past its lease has lost its worker: nudging it
  // recovers the task instead of leaving it showing "Working" forever.
  if (
    mission.status === "running" &&
    mission.lease_expires_at &&
    new Date(mission.lease_expires_at).getTime() <= now.getTime()
  ) {
    return true;
  }
  if (mission.status !== "sleeping" && mission.status !== "active") return false;
  if (!mission.next_wake_at) return false;
  if (new Date(mission.next_wake_at).getTime() > now.getTime()) return false;
  if (
    mission.lease_owner &&
    mission.lease_expires_at &&
    new Date(mission.lease_expires_at).getTime() > now.getTime()
  ) {
    return false;
  }
  return true;
}
