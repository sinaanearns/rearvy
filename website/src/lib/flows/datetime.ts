/**
 * A small timezone-aware date type for expressions and the date/time node.
 *
 * Instants are stored as UTC milliseconds. Calendar arithmetic (days, months,
 * start/end of a unit) works on the wall clock of the chosen IANA zone so a
 * "tomorrow at 9" rule survives daylight-saving changes.
 */

export type DateUnit =
  | "year"
  | "quarter"
  | "month"
  | "week"
  | "day"
  | "hour"
  | "minute"
  | "second"
  | "millisecond";

export type DateDuration = Partial<{
  years: number;
  quarters: number;
  months: number;
  weeks: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  milliseconds: number;
}>;

type Parts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
};

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const formatterCache = new Map<string, Intl.DateTimeFormat>();

export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function formatterFor(zone: string) {
  let formatter = formatterCache.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatterCache.set(zone, formatter);
  }
  return formatter;
}

function wallParts(ms: number, zone: string): Parts {
  if (zone === "UTC") {
    const d = new Date(ms);
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      second: d.getUTCSeconds(),
      millisecond: d.getUTCMilliseconds(),
    };
  }
  const out: Record<string, number> = {};
  for (const part of formatterFor(zone).formatToParts(new Date(ms))) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour === 24 ? 0 : out.hour,
    minute: out.minute,
    second: out.second,
    millisecond: ((ms % 1000) + 1000) % 1000,
  };
}

function offsetMinutesAt(ms: number, zone: string): number {
  if (zone === "UTC") return 0;
  const p = wallParts(ms, zone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000);
}

function wallToUtc(parts: Parts, zone: string): number {
  const guess = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    parts.millisecond
  );
  if (zone === "UTC") return guess;
  let utc = guess - offsetMinutesAt(guess, zone) * 60_000;
  // A second pass settles the answer across a daylight-saving boundary.
  utc = guess - offsetMinutesAt(utc, zone) * 60_000;
  return utc;
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function pad(value: number, length = 2) {
  return String(Math.abs(value)).padStart(length, "0");
}

export class FlowDate {
  readonly ms: number;
  readonly zone: string;

  constructor(ms: number, zone = "UTC") {
    if (!Number.isFinite(ms)) throw new Error("Invalid date.");
    this.ms = ms;
    this.zone = isValidTimeZone(zone) ? zone : "UTC";
  }

  static now(zone = "UTC") {
    return new FlowDate(Date.now(), zone);
  }

  /** Parses an ISO string, epoch milliseconds, Date or FlowDate. Returns null when invalid. */
  static from(input: unknown, zone = "UTC"): FlowDate | null {
    if (input instanceof FlowDate) return zone === input.zone ? input : input.toZone(zone);
    if (input instanceof Date) {
      return Number.isFinite(input.getTime()) ? new FlowDate(input.getTime(), zone) : null;
    }
    if (typeof input === "number") {
      return Number.isFinite(input) ? new FlowDate(input, zone) : null;
    }
    if (typeof input === "string") {
      const text = input.trim();
      if (!text) return null;
      if (/^-?\d{10,13}$/.test(text)) {
        const value = Number(text);
        return new FlowDate(text.length <= 10 ? value * 1000 : value, zone);
      }
      const hasZone = /(z|[+-]\d{2}:?\d{2})$/i.test(text);
      const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
      const local = /^\d{4}-\d{2}-\d{2}[t ]\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/i.test(text);
      if (dateOnly || (local && !hasZone)) {
        // No offset was given, so the wall time is read in the working zone.
        const m = /^(\d{4})-(\d{2})-(\d{2})(?:[t ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/i.exec(text);
        if (!m) return null;
        const ms = wallToUtc(
          {
            year: Number(m[1]),
            month: Number(m[2]),
            day: Number(m[3]),
            hour: Number(m[4] ?? 0),
            minute: Number(m[5] ?? 0),
            second: Number(m[6] ?? 0),
            millisecond: Number((m[7] ?? "0").padEnd(3, "0")),
          },
          isValidTimeZone(zone) ? zone : "UTC"
        );
        return new FlowDate(ms, zone);
      }
      const parsed = Date.parse(text);
      return Number.isFinite(parsed) ? new FlowDate(parsed, zone) : null;
    }
    return null;
  }

  private get p() {
    return wallParts(this.ms, this.zone);
  }

  get year() { return this.p.year; }
  get month() { return this.p.month; }
  get day() { return this.p.day; }
  get hour() { return this.p.hour; }
  get minute() { return this.p.minute; }
  get second() { return this.p.second; }
  get millisecond() { return this.p.millisecond; }
  /** ISO weekday: Monday is 1, Sunday is 7. */
  get weekday() {
    const p = this.p;
    const day = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
    return day === 0 ? 7 : day;
  }
  get quarter() { return Math.ceil(this.p.month / 3); }
  get monthLong() { return MONTHS[this.p.month - 1]; }
  get weekdayLong() { return WEEKDAYS[this.weekday - 1]; }
  get offsetMinutes() { return offsetMinutesAt(this.ms, this.zone); }
  get zoneName() { return this.zone; }

  toMillis() { return this.ms; }
  toSeconds() { return Math.floor(this.ms / 1000); }
  valueOf() { return this.ms; }
  toJSON() { return this.toISO(); }
  toString() { return this.toISO(); }

  toZone(zone: string) {
    return new FlowDate(this.ms, zone);
  }

  toISO(): string {
    const p = this.p;
    const offset = this.offsetMinutes;
    const sign = offset >= 0 ? "+" : "-";
    const zoneText =
      offset === 0 && this.zone === "UTC"
        ? "Z"
        : `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
    return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}.${pad(p.millisecond, 3)}${zoneText}`;
  }

  toDate() {
    return `${pad(this.p.year, 4)}-${pad(this.p.month)}-${pad(this.p.day)}`;
  }

  /** Luxon-style tokens: yyyy yy MMMM MMM MM M dd d EEEE EEE HH H hh h mm m ss s SSS a ZZ Z X x. */
  format(pattern = "yyyy-MM-dd HH:mm:ss"): string {
    const p = this.p;
    const offset = this.offsetMinutes;
    const sign = offset >= 0 ? "+" : "-";
    const oh = pad(Math.floor(Math.abs(offset) / 60));
    const om = pad(Math.abs(offset) % 60);
    const hour12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
    const tokens: Record<string, string> = {
      yyyy: pad(p.year, 4),
      yy: pad(p.year % 100),
      MMMM: MONTHS[p.month - 1],
      MMM: MONTHS[p.month - 1].slice(0, 3),
      MM: pad(p.month),
      M: String(p.month),
      dd: pad(p.day),
      d: String(p.day),
      EEEE: WEEKDAYS[this.weekday - 1],
      EEE: WEEKDAYS[this.weekday - 1].slice(0, 3),
      HH: pad(p.hour),
      H: String(p.hour),
      hh: pad(hour12),
      h: String(hour12),
      mm: pad(p.minute),
      m: String(p.minute),
      ss: pad(p.second),
      s: String(p.second),
      SSS: pad(p.millisecond, 3),
      a: p.hour < 12 ? "AM" : "PM",
      ZZ: `${sign}${oh}:${om}`,
      Z: `${sign}${oh}${om}`,
      X: String(this.toSeconds()),
      x: String(this.ms),
    };
    // Single quotes escape literal text, as in Luxon.
    return pattern.replace(
      /'([^']*)'|yyyy|yy|MMMM|MMM|MM|M|dd|d|EEEE|EEE|HH|H|hh|h|mm|m|ss|s|SSS|a|ZZ|Z|X|x/g,
      (match, literal: string | undefined) => (literal !== undefined ? literal : tokens[match] ?? match)
    );
  }

  plus(duration: DateDuration): FlowDate {
    const p = this.p;
    const months =
      (duration.years ?? 0) * 12 + (duration.quarters ?? 0) * 3 + (duration.months ?? 0);
    let year = p.year;
    let month = p.month;
    if (months) {
      const total = year * 12 + (month - 1) + Math.trunc(months);
      year = Math.floor(total / 12);
      month = (total % 12 + 12) % 12 + 1;
    }
    const day = Math.min(p.day, daysInMonth(year, month));
    const dayShift = (duration.weeks ?? 0) * 7 + (duration.days ?? 0);
    const wall = new Date(
      Date.UTC(year, month - 1, day + Math.trunc(dayShift), p.hour, p.minute, p.second, p.millisecond)
    );
    const ms = wallToUtc(
      {
        year: wall.getUTCFullYear(),
        month: wall.getUTCMonth() + 1,
        day: wall.getUTCDate(),
        hour: wall.getUTCHours(),
        minute: wall.getUTCMinutes(),
        second: wall.getUTCSeconds(),
        millisecond: wall.getUTCMilliseconds(),
      },
      this.zone
    );
    const elapsed =
      (duration.hours ?? 0) * 3_600_000 +
      (duration.minutes ?? 0) * 60_000 +
      (duration.seconds ?? 0) * 1000 +
      (duration.milliseconds ?? 0);
    return new FlowDate(ms + elapsed, this.zone);
  }

  minus(duration: DateDuration): FlowDate {
    const negated: DateDuration = {};
    for (const [key, value] of Object.entries(duration)) {
      (negated as Record<string, number>)[key] = -Number(value);
    }
    return this.plus(negated);
  }

  startOf(unit: DateUnit): FlowDate {
    const p = this.p;
    const base: Parts = { ...p };
    if (unit === "week") {
      const monday = new Date(Date.UTC(p.year, p.month - 1, p.day - (this.weekday - 1)));
      base.year = monday.getUTCFullYear();
      base.month = monday.getUTCMonth() + 1;
      base.day = monday.getUTCDate();
      base.hour = base.minute = base.second = base.millisecond = 0;
    } else if (unit === "quarter") {
      base.month = Math.floor((p.month - 1) / 3) * 3 + 1;
      base.day = 1;
      base.hour = base.minute = base.second = base.millisecond = 0;
    } else {
      const order: DateUnit[] = ["year", "month", "day", "hour", "minute", "second", "millisecond"];
      const level = order.indexOf(unit);
      if (level < 1) base.month = 1;
      if (level < 2) base.day = 1;
      if (level < 3) base.hour = 0;
      if (level < 4) base.minute = 0;
      if (level < 5) base.second = 0;
      if (level < 6) base.millisecond = 0;
    }
    return new FlowDate(wallToUtc(base, this.zone), this.zone);
  }

  endOf(unit: DateUnit): FlowDate {
    const start = this.startOf(unit);
    const next =
      unit === "millisecond"
        ? start.plus({ milliseconds: 1 })
        : start.plus({ [`${unit}s`]: 1 } as DateDuration);
    return new FlowDate(next.ms - 1, this.zone);
  }

  /** Whole-unit difference `this - other`, fractional for fixed-length units. */
  diff(other: FlowDate, unit: DateUnit = "millisecond"): number {
    const delta = this.ms - other.ms;
    switch (unit) {
      case "millisecond": return delta;
      case "second": return delta / 1000;
      case "minute": return delta / 60_000;
      case "hour": return delta / 3_600_000;
      case "day": return delta / 86_400_000;
      case "week": return delta / 604_800_000;
      case "month":
      case "quarter":
      case "year": {
        const a = this.p;
        const b = other.p;
        let months = (a.year - b.year) * 12 + (a.month - b.month);
        const aRest = Date.UTC(2000, 0, a.day, a.hour, a.minute, a.second, a.millisecond);
        const bRest = Date.UTC(2000, 0, b.day, b.hour, b.minute, b.second, b.millisecond);
        if (months > 0 && aRest < bRest) months -= 1;
        if (months < 0 && aRest > bRest) months += 1;
        if (unit === "month") return months;
        return unit === "quarter" ? Math.trunc(months / 3) : Math.trunc(months / 12);
      }
    }
  }

  isBefore(other: FlowDate) { return this.ms < other.ms; }
  isAfter(other: FlowDate) { return this.ms > other.ms; }
  isSame(other: FlowDate, unit: DateUnit = "millisecond") {
    return this.startOf(unit).ms === other.startOf(unit).ms;
  }
}

export const DATE_UNITS: readonly DateUnit[] = [
  "year", "quarter", "month", "week", "day", "hour", "minute", "second", "millisecond",
];

export function normalizeUnit(value: unknown): DateUnit | null {
  if (typeof value !== "string") return null;
  const singular = value.trim().toLowerCase().replace(/s$/, "");
  const alias: Record<string, DateUnit> = {
    ms: "millisecond", sec: "second", min: "minute", hr: "hour", d: "day", w: "week", mo: "month", y: "year",
  };
  const unit = (alias[singular] ?? singular) as DateUnit;
  return DATE_UNITS.includes(unit) ? unit : null;
}
