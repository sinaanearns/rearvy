/**
 * Reminder times are stored as UTC instants. People say "tomorrow at 9", which
 * is a wall-clock time in their own timezone, so the tool accepts that and this
 * module turns it into the right instant. Doing it here, with Intl, keeps the
 * model from having to work out UTC offsets (and daylight-saving shifts) itself.
 */

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== "string") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

type WallParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const WALL_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;

function parseWallTime(wall: string): WallParts | null {
  const match = WALL_TIME_PATTERN.exec(wall.trim());
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const parts: WallParts = {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second ?? 0),
  };
  if (parts.month < 1 || parts.month > 12 || parts.day < 1 || parts.day > 31) return null;
  if (parts.hour > 23 || parts.minute > 59 || parts.second > 59) return null;
  // Reject dates the calendar does not have, such as February 30.
  const check = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  if (check.getUTCMonth() !== parts.month - 1 || check.getUTCDate() !== parts.day) return null;
  return parts;
}

/** Milliseconds the timezone is ahead of UTC at the given instant. */
function zoneOffsetMs(instantMs: number, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const values: Record<string, number> = {};
  for (const part of formatter.formatToParts(new Date(instantMs))) {
    if (part.type !== "literal") values[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute, values.second);
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

/**
 * The instant at which a clock in `timeZone` reads `wall` ("2026-10-04T09:00").
 * Returns null for text that is not a wall time or a zone Intl does not know.
 * A time skipped by a spring-forward gap lands just after the gap.
 */
export function resolveWallTime(wall: string, timeZone: string): Date | null {
  const parts = parseWallTime(wall);
  if (!parts || !isValidTimeZone(timeZone)) return null;
  const naive = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  // The offset depends on the answer, so settle it in two passes; the second
  // pass corrects a guess that fell on the wrong side of a daylight-saving change.
  const firstGuess = naive - zoneOffsetMs(naive, timeZone);
  const secondGuess = naive - zoneOffsetMs(firstGuess, timeZone);
  return new Date(secondGuess);
}

/** "Today 5:30 PM", "Tomorrow 9:00 AM", "Thu, Oct 8 9:00 AM" in the given zone. */
export function formatReminderWhen(iso: string, timeZone: string, now: Date = new Date()): string {
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return iso;
  const zone = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const dayKey = (date: Date) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(target);

  const today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getTime() + 24 * 60 * 60 * 1000));
  const targetDay = dayKey(target);
  if (targetDay === today) return `Today ${time}`;
  if (targetDay === tomorrow) return `Tomorrow ${time}`;
  const date = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric" }).format(target);
  return `${date} ${time}`;
}
