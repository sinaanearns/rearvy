import type { Firestore } from "firebase-admin/firestore";
import {
  MAX_SNOOZE_MINUTES,
  ReminderError,
  cancelReminder,
  completeReminder,
  snoozeReminder,
  type ReminderRecord,
} from "./store";

/** What the notch can do with a reminder that has come due. */
export type ReminderAction =
  | { action: "snooze"; minutes: number }
  | { action: "complete" }
  | { action: "dismiss" };

export const DEFAULT_SNOOZE_MINUTES = 10;

/** Validates an untrusted request body into a ReminderAction. */
export function parseReminderAction(body: unknown): ReminderAction {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ReminderError("Send a JSON object with an action.", "invalid");
  }
  const { action, minutes } = body as { action?: unknown; minutes?: unknown };
  if (action === "complete") return { action: "complete" };
  if (action === "dismiss") return { action: "dismiss" };
  if (action === "snooze") {
    if (minutes === undefined) return { action: "snooze", minutes: DEFAULT_SNOOZE_MINUTES };
    if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_SNOOZE_MINUTES) {
      throw new ReminderError(`Snooze between 1 minute and ${MAX_SNOOZE_MINUTES / 60} hours.`, "invalid");
    }
    return { action: "snooze", minutes };
  }
  throw new ReminderError("Action must be snooze, complete or dismiss.", "invalid");
}

export function applyReminderAction(
  db: Firestore,
  userId: string,
  id: string,
  request: ReminderAction,
  now: Date = new Date()
): Promise<ReminderRecord> {
  if (request.action === "snooze") return snoozeReminder(db, userId, id, request.minutes, now);
  if (request.action === "complete") return completeReminder(db, userId, id, now);
  return cancelReminder(db, userId, id, now);
}

/** HTTP status for a store error. */
export function reminderErrorStatus(error: ReminderError): number {
  if (error.code === "not_found") return 404;
  if (error.code === "not_pending") return 409;
  if (error.code === "limit") return 429;
  return 400;
}
