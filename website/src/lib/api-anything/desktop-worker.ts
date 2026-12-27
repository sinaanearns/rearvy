/**
 * The desktop window's half of the web API job queue. It long-polls the
 * hosted backend with the signed-in user's token, hands each claimed job to
 * the Electron main process (which runs API Anything on this computer), and
 * posts the outcome back. It runs while the main window is open; the hosted
 * tools treat the desktop as offline about 45 seconds after the last poll.
 */

export type WebApiDesktopJob = {
  id: string;
  kind: string;
  input: Record<string, unknown>;
  sync: { site: string; spec: unknown; sessionText: string | null; forget?: boolean } | null;
};

export type WebApiDesktopOutcome = {
  ok: boolean;
  result?: Record<string, unknown>;
  error?: string;
  sync?: { site: string; spec: unknown; sessionText: string | null } | null;
};

export type WebApiDesktopBridge = {
  run: (request: { userId: string; job: WebApiDesktopJob }) => Promise<WebApiDesktopOutcome>;
};

export type WebApiDesktopLoopOptions = {
  bridge: WebApiDesktopBridge;
  /** The signed-in user and a fresh ID token, or null when signed out. */
  getAuth: () => Promise<{ userId: string; token: string } | null>;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  platform?: string | null;
  appVersion?: string | null;
};

const JOBS_PATH = "/api/web-apis/desktop/jobs";
/** How long one poll is held open; the route's 60 s maxDuration leaves headroom. */
export const DESKTOP_POLL_WAIT_MS = 50_000;
const SIGNED_OUT_RECHECK_MS = 30_000;
const MAX_BACKOFF_MS = 60_000;

function abortableSleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

function isJob(value: unknown): value is WebApiDesktopJob {
  if (!value || typeof value !== "object") return false;
  const job = value as Record<string, unknown>;
  return typeof job.id === "string" && typeof job.kind === "string" && !!job.input && typeof job.input === "object";
}

export async function runWebApiDesktopLoop(options: WebApiDesktopLoopOptions): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? abortableSleep;
  const { signal } = options;
  let backoffMs = 0;

  const query = new URLSearchParams({ waitMs: String(DESKTOP_POLL_WAIT_MS) });
  if (options.platform) query.set("platform", options.platform);
  if (options.appVersion) query.set("appVersion", options.appVersion);

  while (!signal.aborted) {
    const auth = await options.getAuth().catch(() => null);
    if (!auth) {
      await sleep(SIGNED_OUT_RECHECK_MS, signal);
      continue;
    }
    try {
      const response = await fetchImpl(`${JOBS_PATH}?${query}`, {
        headers: { Authorization: `Bearer ${auth.token}` },
        cache: "no-store",
        signal,
      });
      if (!response.ok) throw new Error(`Web API job poll failed with HTTP ${response.status}.`);
      const payload = (await response.json()) as { job?: unknown };
      backoffMs = 0;
      if (!isJob(payload.job)) continue;

      const job = payload.job;
      const outcome = await options.bridge
        .run({ userId: auth.userId, job })
        .catch((error: unknown): WebApiDesktopOutcome => ({
          ok: false,
          error: error instanceof Error ? error.message : "The desktop app could not run the request.",
        }));

      // A sign-in can take minutes; the first token may have expired meanwhile.
      const finishAuth = (await options.getAuth().catch(() => null)) ?? auth;
      if (finishAuth.userId !== auth.userId) continue;
      await fetchImpl(JOBS_PATH, {
        method: "POST",
        headers: { Authorization: `Bearer ${finishAuth.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: job.id,
          ok: outcome.ok,
          result: outcome.result ?? null,
          error: outcome.error ?? null,
          sync: outcome.ok ? outcome.sync ?? null : null,
        }),
        signal,
      });
    } catch {
      if (signal.aborted) break;
      backoffMs = Math.min(Math.max(backoffMs * 2, 2_000), MAX_BACKOFF_MS);
      await sleep(backoffMs, signal);
    }
  }
}
