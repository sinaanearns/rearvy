import { COUNTRY_RULES, isSupportedCountry } from "./compliance";

/**
 * The recipient's local time, for the calling-hours rule. A country with several
 * time zones is checked in all of them, and the strictest answer wins: if a call
 * would be too early or too late anywhere the number could be, it is treated as
 * outside calling hours.
 */

const ZONES: Record<string, readonly string[]> = {
  IN: ["Asia/Kolkata"],
  GB: ["Europe/London"],
  // +1 numbers are not tied to where the person is, so every US zone counts.
  US: ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"],
};

export function localHourIn(timeZone: string, at: Date): number {
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" })
    .formatToParts(at)
    .find((part) => part.type === "hour")?.value;
  return Number(hour);
}

/**
 * One hour to give the compliance gate: the first zone's hour if every zone is
 * inside calling hours, otherwise an hour from a zone that is outside them.
 */
export function strictestRecipientHour(country: string, at: Date): number {
  const code = country.toUpperCase();
  const zones = ZONES[code];
  if (!zones || !isSupportedCountry(code)) return -1; // an hour no rule accepts
  const { start, end } = COUNTRY_RULES[code].hours;
  const hours = zones.map((zone) => localHourIn(zone, at));
  return hours.find((hour) => hour < start || hour >= end) ?? hours[0];
}
