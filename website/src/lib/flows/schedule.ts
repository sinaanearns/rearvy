import { getNextCronRunAt, parseCronExpression } from "@/lib/work/schedule";

import { containsExpression } from "./expr";

/**
 * Turns the friendly schedule settings on a schedule trigger into concrete
 * fire times. Cron-style modes reuse the Work platform's cron engine so a
 * schedule means the same thing everywhere in Rearvy.
 */

export const SCHEDULE_MODES = ["interval", "hourly", "daily", "weekly", "monthly", "cron"] as const;
export type ScheduleMode = (typeof SCHEDULE_MODES)[number];

export type ScheduleParams = {
  mode: ScheduleMode;
  everyMinutes?: number;
  minute?: number;
  time?: string;
  days?: string[];
  dayOfMonth?: number;
  cron?: string;
};

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};

export const WEEKDAY_NAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

function parseTime(time: string | undefined): { hour: number; minute: number } | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec((time ?? "").trim());
  return match ? { hour: Number(match[1]), minute: Number(match[2]) } : null;
}

export function weekdayNumbers(days: string[] | undefined): number[] | null {
  if (!days || days.length === 0) return null;
  const numbers = days.map((d) => WEEKDAYS[String(d).trim().toLowerCase()]);
  if (numbers.some((n) => n === undefined)) return null;
  return Array.from(new Set(numbers)).sort((a, b) => a - b);
}

/** Problems with literal schedule settings. Schedules cannot use expressions. */
export function validateScheduleParams(params: Record<string, unknown>): string[] {
  const issues: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string" && containsExpression(value)) {
      issues.push(`'${key}' cannot use an expression; a schedule must be fixed when the automation is saved.`);
    }
  }
  if (issues.length > 0) return issues;
  const mode = params.mode as ScheduleMode | undefined;
  switch (mode) {
    case "interval": {
      const every = Number(params.everyMinutes);
      if (!Number.isFinite(every) || every < 1) issues.push("interval needs 'everyMinutes' (a whole number of minutes).");
      break;
    }
    case "hourly":
      if (params.minute !== undefined && !(Number(params.minute) >= 0 && Number(params.minute) <= 59)) {
        issues.push("hourly 'minute' must be between 0 and 59.");
      }
      break;
    case "daily":
      if (!parseTime(params.time as string | undefined)) issues.push("daily needs 'time' like \"09:00\".");
      break;
    case "weekly":
      if (!parseTime(params.time as string | undefined)) issues.push("weekly needs 'time' like \"09:00\".");
      if (!weekdayNumbers(params.days as string[] | undefined)) issues.push("weekly needs 'days' such as [\"mon\", \"thu\"].");
      break;
    case "monthly":
      if (!parseTime(params.time as string | undefined)) issues.push("monthly needs 'time' like \"09:00\".");
      if (!(Number(params.dayOfMonth) >= 1 && Number(params.dayOfMonth) <= 31)) issues.push("monthly needs 'dayOfMonth' between 1 and 31.");
      break;
    case "cron":
      try {
        parseCronExpression(String(params.cron ?? ""));
      } catch (error) {
        issues.push(`cron is invalid: ${error instanceof Error ? error.message : "check the 5 fields"}.`);
      }
      break;
    default:
      issues.push(`mode must be one of ${SCHEDULE_MODES.join(", ")}.`);
  }
  return issues;
}

export function scheduleToCron(params: ScheduleParams): string | null {
  switch (params.mode) {
    case "hourly":
      return `${Math.trunc(Number(params.minute ?? 0))} * * * *`;
    case "daily": {
      const t = parseTime(params.time);
      return t ? `${t.minute} ${t.hour} * * *` : null;
    }
    case "weekly": {
      const t = parseTime(params.time);
      const days = weekdayNumbers(params.days);
      return t && days ? `${t.minute} ${t.hour} * * ${days.join(",")}` : null;
    }
    case "monthly": {
      const t = parseTime(params.time);
      return t ? `${t.minute} ${t.hour} ${Math.trunc(Number(params.dayOfMonth))} * *` : null;
    }
    case "cron":
      return params.cron ? parseCronExpression(params.cron).expression : null;
    default:
      return null;
  }
}

/** The next fire time strictly after `from`, as an ISO string. */
export function nextScheduleRun(params: ScheduleParams, timezone: string, from: Date): string {
  if (params.mode === "interval") {
    const minutes = Math.max(1, Math.trunc(Number(params.everyMinutes ?? 60)));
    return new Date(from.getTime() + minutes * 60_000).toISOString();
  }
  const cron = scheduleToCron(params);
  if (!cron) throw new Error("The schedule settings are incomplete.");
  return getNextCronRunAt(cron, timezone, from);
}

/** Shortest gap between two runs, used to enforce a plan's minimum interval. */
export function minimumIntervalMinutes(params: ScheduleParams, timezone: string): number {
  if (params.mode === "interval") return Math.max(1, Math.trunc(Number(params.everyMinutes ?? 60)));
  const cron = scheduleToCron(params);
  if (!cron) return Number.POSITIVE_INFINITY;
  const parsed = parseCronExpression(cron);
  const minutes = Array.from(parsed.fields.minute).sort((a, b) => a - b);
  // Within one hour the closest two firings decide the shortest gap.
  if (parsed.fields.hour.size === 24 && minutes.length > 1) {
    let gap = 60 - minutes[minutes.length - 1] + minutes[0];
    for (let i = 1; i < minutes.length; i += 1) gap = Math.min(gap, minutes[i] - minutes[i - 1]);
    return Math.max(1, gap);
  }
  if (parsed.fields.hour.size === 24) return 60;
  const first = new Date(Date.UTC(2026, 0, 5, 0, 0, 0));
  const a = getNextCronRunAt(cron, timezone, first);
  const b = getNextCronRunAt(cron, timezone, new Date(a));
  const c = getNextCronRunAt(cron, timezone, new Date(b));
  return Math.max(1, Math.min(Date.parse(b) - Date.parse(a), Date.parse(c) - Date.parse(b)) / 60_000);
}

export function describeSchedule(params: ScheduleParams, timezone: string): string {
  const tz = timezone === "UTC" ? "UTC" : timezone;
  switch (params.mode) {
    case "interval": return `every ${params.everyMinutes} minute${Number(params.everyMinutes) === 1 ? "" : "s"}`;
    case "hourly": return `every hour at :${String(params.minute ?? 0).padStart(2, "0")} (${tz})`;
    case "daily": return `every day at ${params.time} (${tz})`;
    case "weekly": return `every ${(params.days ?? []).join(", ")} at ${params.time} (${tz})`;
    case "monthly": return `on day ${params.dayOfMonth} of each month at ${params.time} (${tz})`;
    case "cron": return `on cron "${params.cron}" (${tz})`;
    default: return "on a schedule";
  }
}
