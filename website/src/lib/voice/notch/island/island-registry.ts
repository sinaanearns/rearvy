import {
  elapsedMs,
  formatClock,
  formatDue,
  formatProgress,
  isStale,
  type IslandActivity,
  type IslandActivityKind,
} from "./island-activity";

/**
 * How each kind of activity reads in the compact (390 × 56) island: a title and
 * an optional second line (progress, elapsed time, countdown or next step). The
 * expanded renderers live next to the components; both are keyed by kind, so a
 * new connected use case adds one entry here and one component.
 */
export type CompactParts = { title: string; secondary: string | null; separator: string };

type CompactRenderer = (activity: IslandActivity, now: number) => Omit<CompactParts, "separator"> & { separator?: string };

function join(parts: Array<string | null | undefined>, separator = " · "): string {
  return parts.filter((part): part is string => Boolean(part)).join(separator);
}

/** Title, then real progress, otherwise elapsed time. Never an invented percentage. */
const progressOrElapsed: CompactRenderer = (activity, now) => {
  const progress = formatProgress(activity.progress);
  if (progress) return { title: activity.title, secondary: progress };
  const elapsed = elapsedMs(activity, now);
  return { title: activity.title, secondary: elapsed === null ? null : formatClock(elapsed) };
};

const titleOnly: CompactRenderer = (activity) => ({ title: activity.title, secondary: null });

export const COMPACT_RENDERERS: Record<IslandActivityKind, CompactRenderer> = {
  voice: titleOnly,
  dictation: progressOrElapsed,
  "ai-work": progressOrElapsed,
  approval: titleOnly,
  "meeting-notes": progressOrElapsed,
  reminder: (activity, now) => ({
    title: activity.title,
    secondary: activity.dueAt === undefined ? null : formatDue(activity.dueAt, now),
    separator: " ",
  }),
  suggestion: titleOnly,
  media: (activity) => ({
    title: activity.title,
    secondary: join([activity.status === "paused" ? "Paused" : null, activity.detail]) || null,
  }),
  download: progressOrElapsed,
  device: titleOnly,
  assist: titleOnly,
  agent: titleOnly,
};

/** The two lines the compact island shows. Stale information says so. */
export function compactParts(activity: IslandActivity, now: number): CompactParts {
  const { title, secondary, separator = " · " } = COMPACT_RENDERERS[activity.kind](activity, now);
  const stale = isStale(activity, now);
  return {
    title,
    secondary: stale ? join([secondary, "out of date"]) : secondary,
    separator: stale && !secondary ? " · " : separator,
  };
}

/** The same information on one line, for tooltips, lists and assistive technology. */
export function compactText(activity: IslandActivity, now: number): string {
  const { title, secondary, separator } = compactParts(activity, now);
  return secondary ? `${title}${separator}${secondary}` : title;
}
