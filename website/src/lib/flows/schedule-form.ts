/**
 * The trigger editor's form, and its exact translation to and from the
 * automation engine's schedule parameters (`lib/flows/schedule.ts`). Kept pure
 * so the round trip is unit-tested.
 */

export type ScheduleParams = {
  mode: "interval" | "hourly" | "daily" | "weekly" | "monthly" | "cron";
  everyMinutes?: number;
  minute?: number;
  time?: string;
  days?: string[];
  dayOfMonth?: number;
  cron?: string;
};

export type Frequency = "hourly" | "daily" | "weekly" | "monthly" | "manual";

export type ScheduleForm = {
  frequency: Frequency;
  /** 0 = Sunday … 6 = Saturday; used by hourly and weekly. */
  days: number[];
  /** Hourly window, inclusive, 0-23. */
  startHour: number;
  endHour: number;
  /** HH:MM for daily, weekly and monthly. */
  time: string;
  dayOfMonth: number;
};

export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Display order: Monday first. */
export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const DEFAULT_FORM: ScheduleForm = {
  frequency: "daily",
  days: ALL_DAYS,
  startHour: 0,
  endHour: 23,
  time: "09:00",
  dayOfMonth: 1,
};

function sortedDays(days: number[]) {
  return [...new Set(days)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
}

function isEveryDay(days: number[]) {
  return sortedDays(days).length === 7;
}

export function toParams(form: ScheduleForm): ScheduleParams | null {
  const days = sortedDays(form.days);
  switch (form.frequency) {
    case "manual":
      return null;
    case "hourly": {
      const start = Math.min(form.startHour, form.endHour);
      const end = Math.max(form.startHour, form.endHour);
      if (isEveryDay(days) && start === 0 && end === 23) return { mode: "hourly", minute: 0 };
      const hours = start === end ? String(start) : `${start}-${end}`;
      return { mode: "cron", cron: `0 ${hours} * * ${isEveryDay(days) ? "*" : days.join(",")}` };
    }
    case "daily":
      return isEveryDay(days) ? { mode: "daily", time: form.time } : { mode: "weekly", days: days.map((d) => DAY_KEYS[d]), time: form.time };
    case "weekly":
      return { mode: "weekly", days: days.map((d) => DAY_KEYS[d]), time: form.time };
    case "monthly":
      return { mode: "monthly", dayOfMonth: form.dayOfMonth, time: form.time };
  }
}

/** The form for saved parameters, or null when the schedule is one the form cannot show (it is kept as is). */
export function fromParams(params: ScheduleParams | null): ScheduleForm | null {
  if (!params) return { ...DEFAULT_FORM, frequency: "manual" };
  switch (params.mode) {
    case "hourly":
      return (params.minute ?? 0) === 0 ? { ...DEFAULT_FORM, frequency: "hourly" } : null;
    case "daily":
      return { ...DEFAULT_FORM, frequency: "daily", time: params.time ?? DEFAULT_FORM.time };
    case "weekly": {
      const days = (params.days ?? []).map((d) => DAY_KEYS.indexOf(d.slice(0, 3).toLowerCase())).filter((d) => d >= 0);
      if (days.length === 0) return null;
      return { ...DEFAULT_FORM, frequency: "weekly", days: sortedDays(days), time: params.time ?? DEFAULT_FORM.time };
    }
    case "monthly":
      return { ...DEFAULT_FORM, frequency: "monthly", dayOfMonth: params.dayOfMonth ?? 1, time: params.time ?? DEFAULT_FORM.time };
    case "cron": {
      const match = /^0 (\d{1,2})(?:-(\d{1,2}))? \* \* (\*|\d(?:,\d)*)$/.exec((params.cron ?? "").trim());
      if (!match) return null;
      const start = Number(match[1]);
      const end = match[2] !== undefined ? Number(match[2]) : start;
      if (start > 23 || end > 23 || start > end) return null;
      const days = match[3] === "*" ? ALL_DAYS : sortedDays(match[3].split(",").map(Number));
      return { ...DEFAULT_FORM, frequency: "hourly", startHour: start, endHour: end, days };
    }
    default:
      return null;
  }
}

export function hourLabel(hour: number, endOfHour = false) {
  const suffix = hour < 12 ? "AM" : "PM";
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}:${endOfHour ? "59" : "00"} ${suffix}`;
}

export function timeLabel(time: string) {
  const [h, m] = time.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return time;
  const suffix = h < 12 ? "AM" : "PM";
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function daysLabel(days: number[]) {
  const sorted = sortedDays(days);
  if (sorted.length === 7) return "Every day";
  if (sorted.join() === "1,2,3,4,5") return "Weekdays";
  if (sorted.join() === "0,6") return "Weekends";
  if (sorted.length === 0) return "No days";
  return DAY_ORDER.filter((d) => sorted.includes(d)).map((d) => DAY_SHORT[d]).join(", ");
}

const FREQUENCY_LABEL: Record<Frequency, string> = {
  hourly: "Hourly",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  manual: "Only when I run it",
};

export function frequencyLabel(frequency: Frequency) {
  return FREQUENCY_LABEL[frequency];
}

/** One line for the automations table, e.g. "Hourly, 12:00 AM–11:59 PM". */
export function describeForm(form: ScheduleForm) {
  switch (form.frequency) {
    case "manual":
      return "Manual";
    case "hourly": {
      const days = isEveryDay(form.days) ? "" : ` on ${daysLabel(form.days)}`;
      return `Hourly${days}, ${hourLabel(form.startHour)}–${hourLabel(form.endHour, true)}`;
    }
    case "daily":
      return `Daily${isEveryDay(form.days) ? "" : ` on ${daysLabel(form.days)}`} at ${timeLabel(form.time)}`;
    case "weekly":
      return `Weekly on ${daysLabel(form.days)} at ${timeLabel(form.time)}`;
    case "monthly":
      return `Monthly on day ${form.dayOfMonth} at ${timeLabel(form.time)}`;
  }
}
