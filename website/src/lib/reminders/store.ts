import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";

/**
 * Spoken reminders ("remind me to send Maya the deck"). Stored per user in
 * Firestore and read only through the authenticated reminders API, so the
 * collection is server-only and every function here scopes by `userId`.
 */

export type ReminderStatus = "pending" | "done" | "cancelled";

export type ReminderRecord = {
  id: string;
  text: string;
  /** UTC instant, ISO 8601. */
  remindAt: string;
  status: ReminderStatus;
  createdAt: string;
  snoozeCount: number;
  completedAt: string | null;
};

type ReminderDoc = {
  user_id: string;
  text: string;
  remind_at: string;
  status: ReminderStatus;
  created_at: string;
  snooze_count: number;
  completed_at: string | null;
};

export const MAX_PENDING_REMINDERS = 200;
export const MAX_REMINDER_TEXT = 300;
/** Farthest ahead a reminder may be set. */
export const MAX_REMINDER_HORIZON_MS = 366 * 24 * 60 * 60 * 1000;
/** A reminder may be set this far in the past, to absorb clock drift. */
export const REMINDER_PAST_GRACE_MS = 60 * 1000;
export const MAX_SNOOZE_MINUTES = 24 * 60;

export class ReminderError extends Error {
  constructor(
    message: string,
    readonly code: "invalid" | "limit" | "not_found" | "not_pending"
  ) {
    super(message);
    this.name = "ReminderError";
  }
}

function toRecord(id: string, data: ReminderDoc): ReminderRecord {
  return {
    id,
    text: data.text,
    remindAt: data.remind_at,
    status: data.status,
    createdAt: data.created_at,
    snoozeCount: data.snooze_count ?? 0,
    completedAt: data.completed_at ?? null,
  };
}

export function normalizeReminderText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_REMINDER_TEXT);
}

/** Throws a ReminderError unless `remindAt` is a sensible future instant. */
export function assertReminderTime(remindAt: Date, now: Date = new Date()): void {
  if (Number.isNaN(remindAt.getTime())) {
    throw new ReminderError("That is not a time I can set a reminder for.", "invalid");
  }
  if (remindAt.getTime() < now.getTime() - REMINDER_PAST_GRACE_MS) {
    throw new ReminderError("That time has already passed.", "invalid");
  }
  if (remindAt.getTime() > now.getTime() + MAX_REMINDER_HORIZON_MS) {
    throw new ReminderError("Reminders can be set up to a year ahead.", "invalid");
  }
}

export async function createReminder(
  db: Firestore,
  userId: string,
  input: { text: string; remindAt: Date },
  now: Date = new Date()
): Promise<ReminderRecord> {
  const text = normalizeReminderText(input.text);
  if (!text) throw new ReminderError("A reminder needs some text.", "invalid");
  assertReminderTime(input.remindAt, now);

  const collection = db.collection(COLLECTIONS.REMINDERS);
  const pending = await collection
    .where("user_id", "==", userId)
    .where("status", "==", "pending")
    .limit(MAX_PENDING_REMINDERS)
    .get();
  if (pending.size >= MAX_PENDING_REMINDERS) {
    throw new ReminderError("There are too many open reminders. Finish or cancel some first.", "limit");
  }

  const doc: ReminderDoc = {
    user_id: userId,
    text,
    remind_at: input.remindAt.toISOString(),
    status: "pending",
    created_at: now.toISOString(),
    snooze_count: 0,
    completed_at: null,
  };
  const ref = await collection.add(doc);
  return toRecord(ref.id, doc);
}

/** Open reminders, soonest first. Overdue ones come first so none is missed. */
export async function listPendingReminders(
  db: Firestore,
  userId: string,
  limit = 50
): Promise<ReminderRecord[]> {
  // Two equality filters need no composite index, so sorting happens here.
  const snapshot = await db
    .collection(COLLECTIONS.REMINDERS)
    .where("user_id", "==", userId)
    .where("status", "==", "pending")
    .limit(MAX_PENDING_REMINDERS)
    .get();
  return snapshot.docs
    .map((doc) => toRecord(doc.id, doc.data() as ReminderDoc))
    .sort((a, b) => a.remindAt.localeCompare(b.remindAt))
    .slice(0, Math.max(1, Math.min(limit, MAX_PENDING_REMINDERS)));
}

async function loadOwned(db: Firestore, userId: string, id: string) {
  if (!id || id.includes("/") || id.length > 200) {
    throw new ReminderError("Reminder not found.", "not_found");
  }
  const ref = db.collection(COLLECTIONS.REMINDERS).doc(id);
  const snapshot = await ref.get();
  const data = snapshot.exists ? (snapshot.data() as ReminderDoc) : null;
  // The same answer for "missing" and "someone else's", so ids cannot be probed.
  if (!data || data.user_id !== userId) throw new ReminderError("Reminder not found.", "not_found");
  return { ref, data };
}

export async function snoozeReminder(
  db: Firestore,
  userId: string,
  id: string,
  minutes: number,
  now: Date = new Date()
): Promise<ReminderRecord> {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_SNOOZE_MINUTES) {
    throw new ReminderError(`Snooze between 1 minute and ${MAX_SNOOZE_MINUTES / 60} hours.`, "invalid");
  }
  const { ref, data } = await loadOwned(db, userId, id);
  if (data.status !== "pending") throw new ReminderError("That reminder is already finished.", "not_pending");
  const next: ReminderDoc = {
    ...data,
    remind_at: new Date(now.getTime() + minutes * 60_000).toISOString(),
    snooze_count: (data.snooze_count ?? 0) + 1,
  };
  await ref.update({ remind_at: next.remind_at, snooze_count: next.snooze_count });
  return toRecord(id, next);
}

async function finish(
  db: Firestore,
  userId: string,
  id: string,
  status: "done" | "cancelled",
  now: Date
): Promise<ReminderRecord> {
  const { ref, data } = await loadOwned(db, userId, id);
  // Finishing twice is harmless: a second tap from a stale pill should not error.
  if (data.status !== "pending") return toRecord(id, data);
  const next: ReminderDoc = { ...data, status, completed_at: now.toISOString() };
  await ref.update({ status: next.status, completed_at: next.completed_at });
  return toRecord(id, next);
}

export function completeReminder(db: Firestore, userId: string, id: string, now: Date = new Date()) {
  return finish(db, userId, id, "done", now);
}

export function cancelReminder(db: Firestore, userId: string, id: string, now: Date = new Date()) {
  return finish(db, userId, id, "cancelled", now);
}
