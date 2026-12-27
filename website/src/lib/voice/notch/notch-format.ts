/** Wording for the notch cards. Times render in the viewer's timezone unless one is given. */

function formatter(options: Intl.DateTimeFormatOptions, timeZone?: string) {
  return new Intl.DateTimeFormat("en-US", { ...options, ...(timeZone ? { timeZone } : {}) });
}

function dayKey(date: Date, timeZone?: string) {
  return formatter({ year: "numeric", month: "2-digit", day: "2-digit" }, timeZone).format(date);
}

function clock(date: Date, timeZone?: string, withMeridiem = true) {
  const text = formatter({ hour: "numeric", minute: "2-digit", hour12: true }, timeZone).format(date);
  return withMeridiem ? text : text.replace(/\s?[AP]M$/i, "");
}

/** "Thursday · 2:00 – 2:30 PM", or "Today · ...", "Tomorrow · ...", or a date when far off. */
export function formatEventWhen(
  startIso: string | null,
  endIso: string | null,
  now: Date = new Date(),
  timeZone?: string
): string {
  if (!startIso) return "Time to be confirmed";
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return "Time to be confirmed";

  const daysAway = Math.round((Date.parse(dayKey(start, timeZone)) - Date.parse(dayKey(now, timeZone))) / 86_400_000);
  let day: string;
  if (daysAway === 0) day = "Today";
  else if (daysAway === 1) day = "Tomorrow";
  else if (daysAway > 1 && daysAway < 7) day = formatter({ weekday: "long" }, timeZone).format(start);
  else day = formatter({ weekday: "short", month: "short", day: "numeric" }, timeZone).format(start);

  const end = endIso ? new Date(endIso) : null;
  if (!end || Number.isNaN(end.getTime()) || end <= start) return `${day} · ${clock(start, timeZone)}`;

  const sameMeridiem =
    formatter({ hour: "numeric", hour12: true }, timeZone).format(start).slice(-2) ===
    formatter({ hour: "numeric", hour12: true }, timeZone).format(end).slice(-2);
  const sameDay = dayKey(start, timeZone) === dayKey(end, timeZone);
  const range = sameDay && sameMeridiem
    ? `${clock(start, timeZone, false)} – ${clock(end, timeZone)}`
    : `${clock(start, timeZone)} – ${clock(end, timeZone)}`;
  return `${day} · ${range}`;
}

/** A file manager's "Date modified": the time today, otherwise the date. */
export function formatModified(iso: string | null, now: Date = new Date(), timeZone?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (dayKey(date, timeZone) === dayKey(now, timeZone)) return clock(date, timeZone);
  const sameYear = formatter({ year: "numeric" }, timeZone).format(date) === formatter({ year: "numeric" }, timeZone).format(now);
  return formatter(
    sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" },
    timeZone
  ).format(date);
}

/** "Today 5:30 PM"-style label for a reminder. */
export function formatReminderTime(iso: string, now: Date = new Date(), timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const daysAway = Math.round((Date.parse(dayKey(date, timeZone)) - Date.parse(dayKey(now, timeZone))) / 86_400_000);
  if (daysAway === 0) return `Today ${clock(date, timeZone)}`;
  if (daysAway === 1) return `Tomorrow ${clock(date, timeZone)}`;
  return `${formatter({ weekday: "short", month: "short", day: "numeric" }, timeZone).format(date)} ${clock(date, timeZone)}`;
}

/** Recipients as the first name or address, then "+N" when there are more. */
export function summarizeRecipients(addresses: readonly string[]): string {
  if (addresses.length === 0) return "";
  return addresses.length === 1 ? addresses[0] : `${addresses[0]} +${addresses.length - 1}`;
}

/** "Zoom" becomes "Zoom meeting detected"; names that already say what they are stay as they are. */
export function formatMeetingHeadline(app: string): string {
  const name = app.trim() || "Meeting";
  return /\b(meeting|call|huddle)$/i.test(name) ? `${name} detected` : `${name} meeting detected`;
}

/** 83000 becomes "1:23"; an hour or more reads "1:02:03". */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}
