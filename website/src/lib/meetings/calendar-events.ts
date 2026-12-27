type ScheduledCalendarEvent = { id: string; summary: string; start: string };

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function readScheduledCalendarEvent(value: unknown): ScheduledCalendarEvent | null {
  const event = asRecord(value);
  if (!event || typeof event.id !== "string" || !event.id || event.status === "cancelled") return null;
  if (Array.isArray(event.attendees) && event.attendees.some((value) => {
    const attendee = asRecord(value);
    return attendee?.self === true && attendee.responseStatus === "declined";
  })) return null;

  const start = asRecord(event.start);
  const date = start?.dateTime ?? start?.date;
  if (typeof date !== "string" || !Number.isFinite(Date.parse(date))) return null;
  return {
    id: event.id,
    summary: typeof event.summary === "string" && event.summary.trim() ? event.summary.trim().slice(0, 160) : "Untitled event",
    start: date,
  };
}

export const MEETING_REMINDER_LEAD_MS = 5 * 60_000;

export function findDueMeetingReminders(items: unknown[], nowMs: number) {
  return items.flatMap((value) => {
    const eventType = asRecord(value)?.eventType;
    const event = readScheduledCalendarEvent(value);
    if (!event || event.start.length === 10 || (eventType && eventType !== "default")) return [];
    const startsAt = Date.parse(event.start);
    const remaining = startsAt - nowMs;
    if (remaining <= 0 || remaining > MEETING_REMINDER_LEAD_MS) return [];
    const minutes = Math.ceil(remaining / 60_000);
    return [{
      title: event.summary,
      startsAt,
      minutes,
      key: `${event.id}:${new Date(startsAt).toISOString()}`,
    }];
  });
}
