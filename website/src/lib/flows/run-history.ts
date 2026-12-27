/**
 * Per-day run counts for the Automations page. Pure, so the browser can bucket
 * by the viewer's own calendar day and tests can pin the clock.
 */

export const RUN_HISTORY_DAYS = 30;

export type RunHistoryDay = { date: string; total: number; failed: number };
export type RunActivity = { at: string; failed: boolean };

/** "YYYY-MM-DD" of `date` in UTC, or in the runtime's local time with `local`. */
export function dayKey(date: Date, local = false): string {
  if (!local) return date.toISOString().slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** One bucket per day, oldest first, ending on `now`'s day. */
export function buildRunHistory(runs: RunActivity[], now: Date, options: { days?: number; local?: boolean } = {}): RunHistoryDay[] {
  const days = options.days ?? RUN_HISTORY_DAYS;
  const local = options.local === true;
  const buckets = new Map<string, RunHistoryDay>();
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const day = local
      ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset, 12)
      : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset));
    const date = dayKey(day, local);
    buckets.set(date, { date, total: 0, failed: 0 });
  }
  for (const run of runs) {
    const at = new Date(run.at);
    if (Number.isNaN(at.getTime())) continue;
    const bucket = buckets.get(dayKey(at, local));
    if (!bucket) continue;
    bucket.total += 1;
    if (run.failed) bucket.failed += 1;
  }
  return [...buckets.values()];
}
