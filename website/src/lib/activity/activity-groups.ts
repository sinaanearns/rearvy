import type { AiActivity } from "./ai-activity";

export type ActivityGroup = {
  /** "Today, 2:08 AM" */
  label: string;
  items: AiActivity[];
};

function dayStart(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function hourKey(date: Date, timeZone: string): string {
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(date);
  return `${dayStart(date, timeZone)}T${hour}`;
}

function dayLabel(date: Date, now: Date, timeZone: string): string {
  const day = dayStart(date, timeZone);
  if (day === dayStart(now, timeZone)) return "Today";
  if (day === dayStart(new Date(now.getTime() - 86_400_000), timeZone)) return "Yesterday";
  const sameYear = day.slice(0, 4) === dayStart(now, timeZone).slice(0, 4);
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

/** "2:08 AM", in the user's time zone. */
export function formatActivityTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(date);
}

/**
 * Groups entries (newest first) by the hour they happened in, each headed like
 * "Today, 2:08 AM" with the time of the newest entry in that hour. Times are
 * stored in UTC and shown in the viewer's own zone.
 */
export function groupActivities(
  items: readonly AiActivity[],
  now: Date = new Date(),
  timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone
): ActivityGroup[] {
  const groups: ActivityGroup[] = [];
  let currentKey = "";
  for (const item of items) {
    const date = new Date(item.created_at);
    if (Number.isNaN(date.getTime())) continue;
    const key = hourKey(date, timeZone);
    if (key !== currentKey || groups.length === 0) {
      currentKey = key;
      groups.push({ label: `${dayLabel(date, now, timeZone)}, ${formatActivityTime(item.created_at, timeZone)}`, items: [] });
    }
    groups[groups.length - 1].items.push(item);
  }
  return groups;
}
