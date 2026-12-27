/**
 * Raw capture is temporary. Once the AI has distilled events into playbooks and
 * memory, the raw events are deleted; anything not yet distilled is deleted
 * after a short window regardless, so raw data never accumulates.
 */

export interface RawEventStamp {
  id: string;
  /** ISO time the event was captured. */
  capturedAt: string;
}

/** Longest raw events are kept when distilling has not happened yet. */
export const MAX_RAW_AGE_HOURS = 72;

/**
 * Returns the IDs of raw events to delete: everything the AI has already
 * processed (captured at or before the distilled watermark), plus anything
 * older than the maximum age.
 */
export function rawEventsToDelete(input: {
  events: RawEventStamp[];
  /** ISO time up to which events have been distilled, or null if never. */
  distilledThrough: string | null;
  now: Date;
}): string[] {
  const watermark = input.distilledThrough ? Date.parse(input.distilledThrough) : Number.NEGATIVE_INFINITY;
  const cutoff = input.now.getTime() - MAX_RAW_AGE_HOURS * 3_600_000;
  return input.events
    .filter((event) => {
      const at = Date.parse(event.capturedAt);
      if (Number.isNaN(at)) return true; // an event with no valid time cannot be reasoned about, so drop it
      return at <= watermark || at < cutoff;
    })
    .map((event) => event.id);
}

/** How far back "delete recent activity" reaches. */
export const DELETE_WINDOWS = {
  hour: 3_600_000,
  day: 86_400_000,
} as const;

export type DeleteWindow = keyof typeof DELETE_WINDOWS | "all";

export function parseDeleteWindow(value: unknown): DeleteWindow | null {
  return value === "hour" || value === "day" || value === "all" ? value : null;
}

/**
 * Returns the IDs of the person's own events captured within the window. An
 * event with no valid time is included, because it cannot be shown to be older.
 */
export function eventsInDeleteWindow(input: {
  events: RawEventStamp[];
  window: DeleteWindow;
  now: Date;
}): string[] {
  if (input.window === "all") return input.events.map((event) => event.id);
  const cutoff = input.now.getTime() - DELETE_WINDOWS[input.window];
  return input.events
    .filter((event) => {
      const at = Date.parse(event.capturedAt);
      return Number.isNaN(at) || at >= cutoff;
    })
    .map((event) => event.id);
}
