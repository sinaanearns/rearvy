import type { Firestore, Transaction } from "firebase-admin/firestore";

import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { wakesOnItsOwn } from "../continuous/continuous-mode";
import { AGENT_MAX_OPEN_TASKS } from "./agent-config";
import type { AgentEntitlement } from "./agent-entitlement";
import { AgentLimitError } from "./agent-errors";

/** Statuses in which a mission's schedule can still wake and run. */
const SCHEDULE_HOLDING_STATUSES = new Set([
  "active",
  "sleeping",
  "running",
  "awaiting_action_approval",
  "waiting_external",
  "evaluating",
]);

const TERMINAL_STATUSES = new Set(["completed", "canceled"]);

const USER_TASK_SCAN_LIMIT = 200;

function holdsActiveSchedule(data: Record<string, unknown> | undefined) {
  if (!data) return false;
  const schedule = data.schedule as { mode?: unknown } | undefined;
  return (
    (schedule?.mode === "interval" || schedule?.mode === "continuous") &&
    typeof data.status === "string" &&
    SCHEDULE_HOLDING_STATUSES.has(data.status)
  );
}

/**
 * Whether activating `mission` would leave the owner over their active-schedule
 * allowance. Only sponsored accounts are limited. Reads inside the caller's
 * transaction, so two activations cannot both squeeze under the cap.
 */
export async function assertScheduleCapacity(
  transaction: Transaction,
  db: Firestore,
  input: {
    userId: string;
    mission: Pick<WorkMission, "id" | "schedule">;
    entitlement: AgentEntitlement;
    /** Atomic team assignments admit all their new schedules together. */
    adding?: number;
  }
) {
  if (!input.entitlement.sponsored) return;
  if (!wakesOnItsOwn(input.mission.schedule.mode)) return;

  const snapshot = await transaction.get(
    db
      .collection(COLLECTIONS.WORK_MISSIONS)
      .where("user_id", "==", input.userId)
      .limit(USER_TASK_SCAN_LIMIT)
  );
  const others = snapshot.docs.filter(
    (document) =>
      document.id !== input.mission.id && holdsActiveSchedule(document.data())
  ).length;
  const limit = input.entitlement.allowance.activeSchedules;
  if (others + (input.adding ?? 1) > limit) {
    throw new AgentLimitError(
      "schedule_limit",
      `You already have ${limit} active schedules, the most the free beta allows. Pause one of them, or run this task manually.`,
      { limit, used: others }
    );
  }
}

/** Refuses a new task once the owner has too many unfinished ones. */
export function assertOpenTaskCapacity(
  existingTaskStatuses: readonly unknown[]
) {
  const open = existingTaskStatuses.filter(
    (status) => typeof status === "string" && !TERMINAL_STATUSES.has(status)
  ).length;
  if (open >= AGENT_MAX_OPEN_TASKS) {
    throw new AgentLimitError(
      "task_limit",
      `Your agent already has ${AGENT_MAX_OPEN_TASKS} unfinished tasks. Finish or cancel one before adding another.`,
      { limit: AGENT_MAX_OPEN_TASKS, used: open }
    );
  }
}
