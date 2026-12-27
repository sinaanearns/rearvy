import type { StoredAppFocusEvent, StoredCaptureEvent } from "./ingest";

/**
 * Turns raw app-focus events into a small, deterministic summary the model can
 * reason over. Doing this in plain code keeps the model call cheap: it sees a
 * few hundred tokens of aggregates instead of thousands of raw events.
 */

export interface AppUsage {
  app: string;
  minutes: number;
  sessions: number;
  /** The most common window titles, shortest first among ties. */
  topTitles: string[];
}

export interface ActivitySummary {
  /** Total minutes covered by the events. */
  totalMinutes: number;
  /** ISO times of the earliest and latest event. */
  from: string;
  to: string;
  apps: AppUsage[];
  /** The most common "switched from A to B" moves, e.g. mail → excel. */
  transitions: { from: string; to: string; count: number }[];
  /** Minutes by hour of day (UTC), for noticing routines. */
  byHour: number[];
  /** Folders the person worked in, by how many files were touched, with the file types seen. */
  files: { folder: string; count: number; extensions: string[] }[];
}

const MAX_APPS = 12;
const MAX_TITLES = 4;
const MAX_TRANSITIONS = 8;
/** A gap longer than this between two events means the person stepped away; no transition is counted across it. */
const MAX_GAP_MS = 10 * 60_000;

const MAX_FOLDERS = 8;

/** The first two path segments, e.g. "Documents/Invoices", as the folder a file belongs to. */
function folderOf(path: string): string {
  const segments = path.split("/").filter(Boolean);
  return segments.length <= 1 ? "(top level)" : segments.slice(0, Math.min(2, segments.length - 1)).join("/");
}

function extensionOf(path: string): string | null {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase().slice(0, 8) : null;
}

function summarizeFiles(events: StoredCaptureEvent[]): ActivitySummary["files"] {
  const folders = new Map<string, { count: number; extensions: Map<string, number> }>();
  for (const event of events) {
    if (event.kind !== "file_activity") continue;
    const folder = folderOf(event.path);
    const entry = folders.get(folder) ?? { count: 0, extensions: new Map<string, number>() };
    entry.count += 1;
    const extension = extensionOf(event.path);
    if (extension) entry.extensions.set(extension, (entry.extensions.get(extension) ?? 0) + 1);
    folders.set(folder, entry);
  }
  return [...folders.entries()]
    .map(([folder, entry]) => ({
      folder,
      count: entry.count,
      extensions: [...entry.extensions.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([extension]) => extension),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_FOLDERS);
}

export function summarizeActivity(allEvents: StoredCaptureEvent[]): ActivitySummary | null {
  const events = allEvents.filter((event): event is StoredAppFocusEvent => event.kind === "app_focus");
  if (events.length === 0) return null;
  const sorted = [...events].sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));

  const perApp = new Map<string, { ms: number; sessions: number; titles: Map<string, number> }>();
  const transitions = new Map<string, number>();
  const byHour = new Array<number>(24).fill(0);

  let previous: StoredAppFocusEvent | null = null;
  for (const event of sorted) {
    const usage = perApp.get(event.app) ?? { ms: 0, sessions: 0, titles: new Map<string, number>() };
    usage.ms += event.durationMs;
    usage.sessions += 1;
    if (event.title) usage.titles.set(event.title, (usage.titles.get(event.title) ?? 0) + 1);
    perApp.set(event.app, usage);

    byHour[new Date(event.capturedAt).getUTCHours()] += event.durationMs / 60_000;

    if (previous && previous.app !== event.app) {
      const previousEnd = Date.parse(previous.capturedAt) + previous.durationMs;
      if (Date.parse(event.capturedAt) - previousEnd <= MAX_GAP_MS) {
        const key = `${previous.app}\u0000${event.app}`;
        transitions.set(key, (transitions.get(key) ?? 0) + 1);
      }
    }
    previous = event;
  }

  const apps: AppUsage[] = [...perApp.entries()]
    .map(([app, usage]) => ({
      app,
      minutes: Math.round(usage.ms / 6_000) / 10,
      sessions: usage.sessions,
      topTitles: [...usage.titles.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)
        .slice(0, MAX_TITLES)
        .map(([title]) => title),
    }))
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, MAX_APPS);

  const last = sorted[sorted.length - 1];
  return {
    totalMinutes: Math.round(sorted.reduce((sum, event) => sum + event.durationMs, 0) / 6_000) / 10,
    from: sorted[0].capturedAt,
    to: new Date(Date.parse(last.capturedAt) + last.durationMs).toISOString(),
    apps,
    transitions: [...transitions.entries()]
      .map(([key, count]) => {
        const [from, to] = key.split("\u0000");
        return { from, to, count };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, MAX_TRANSITIONS),
    byHour: byHour.map((minutes) => Math.round(minutes)),
    files: summarizeFiles(allEvents),
  };
}
