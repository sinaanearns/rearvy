import type { CloudComputerSession } from "@/lib/firebase/schema";
import { isCloudComputerRunningStatus } from "./types";

/**
 * When a cloud browser counts as idle. A browser that has had no command,
 * upload or download for this long is closed so it stops using free time.
 */
type Env = Record<string, string | undefined>;

export const DEFAULT_CLOUD_BROWSER_IDLE_MINUTES = 3;

export function cloudBrowserIdleMs(env: Env = process.env) {
  const parsed = Number(env.CLOUD_BROWSER_IDLE_MINUTES?.trim());
  const minutes =
    Number.isFinite(parsed) && parsed >= 1 && parsed <= 60
      ? parsed
      : DEFAULT_CLOUD_BROWSER_IDLE_MINUTES;
  return Math.round(minutes * 60_000);
}

/** The last moment something happened in the session. */
export function lastActivityMs(
  session: Pick<CloudComputerSession, "last_activity_at" | "started_at" | "created_at">
) {
  for (const value of [session.last_activity_at, session.started_at, session.created_at]) {
    const parsed = value ? Date.parse(value) : NaN;
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

/** True for a session that is still open but has had no activity for `idleMs`. */
export function isIdleCloudBrowser(
  session: Pick<
    CloudComputerSession,
    "status" | "last_activity_at" | "started_at" | "created_at"
  >,
  nowMs: number,
  idleMs: number
) {
  return (
    isCloudComputerRunningStatus(session.status) &&
    nowMs - lastActivityMs(session) >= idleMs
  );
}
