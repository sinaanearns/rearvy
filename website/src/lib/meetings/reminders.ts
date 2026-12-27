import "server-only";

import type { Firestore } from "firebase-admin/firestore";
import { createAssistantAlertRecord } from "@/lib/assistant-alerts-store";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { listCalendarEvents } from "@/lib/integrations/google-calendar/client";
import { sendAlertPush } from "@/lib/notifications/push-store";
import { createServerLogger } from "@/lib/server-logger";
import { findDueMeetingReminders, MEETING_REMINDER_LEAD_MS } from "./calendar-events";

const log = createServerLogger("MeetingReminders");
const PAGE_SIZE = 200;
const CONCURRENCY = 12;

async function remindUser(db: Firestore, userId: string) {
  const now = Date.now();
  const calendar = await listCalendarEvents({
    userId,
    requireCalendarIntegration: true,
    activeCalendarOnly: true,
    timeMin: new Date(now).toISOString(),
    timeMax: new Date(now + MEETING_REMINDER_LEAD_MS + 1).toISOString(),
    maxResults: 250,
    signal: AbortSignal.timeout(8_000),
  });
  const reminders = findDueMeetingReminders(Array.isArray(calendar?.items) ? calendar.items : [], Date.now());
  let created = 0;
  for (const reminder of reminders) {
    if (reminder.startsAt <= Date.now()) continue;
    const summary = `“${reminder.title}” starts in ${reminder.minutes} ${reminder.minutes === 1 ? "minute" : "minutes"}.`;
    const alert = await createAssistantAlertRecord({
      db, userId, title: "Upcoming meeting", summary, messageText: summary,
      source: "meeting-reminder",
      idempotencyKey: reminder.key,
      deliverPush: async (alert) => {
        await sendAlertPush(alert, { expiresAt: reminder.startsAt });
      },
    });
    if (alert) created++;
  }
  return created;
}

export async function runMeetingReminders(db: Firestore) {
  const query = db.collection(COLLECTIONS.INTEGRATIONS)
    .where("provider", "==", "google_calendar")
    .select("user_id", "status")
    .limit(PAGE_SIZE);
  const seen = new Set<string>();
  let alerts = 0;
  let failed = 0;
  let page = await query.get();
  while (!page.empty) {
    const userIds = page.docs.flatMap((doc) => {
      const { user_id, status } = doc.data();
      if (status !== "active" || typeof user_id !== "string" || !user_id || seen.has(user_id)) return [];
      seen.add(user_id);
      return [user_id];
    });
    for (let index = 0; index < userIds.length; index += CONCURRENCY) {
      const results = await Promise.allSettled(userIds.slice(index, index + CONCURRENCY).map((userId) => remindUser(db, userId)));
      for (const result of results) {
        if (result.status === "fulfilled") alerts += result.value;
        else failed++;
      }
    }
    if (page.size < PAGE_SIZE) break;
    page = await query.startAfter(page.docs[page.docs.length - 1]).get();
  }
  if (failed > 0) log.warn("Some connected calendars could not be checked", { failed });
  return { calendars: seen.size, alerts, failed };
}
