/**
 * The desktop window's half of the paired-PC job queue (`work_local_jobs`).
 * It pairs this Rearvy Desktop install with the signed-in account, polls the
 * queue (each poll is also the heartbeat that keeps the PC "online"), hands
 * claimed jobs to the Electron main process, and reports each outcome back.
 * It runs while the main window is open.
 */

export type LocalJob = {
  id: string;
  job_type: string;
  payload: Record<string, unknown>;
};

export type LocalJobOutcome = {
  status: "completed" | "failed" | "canceled";
  result: Record<string, unknown> | null;
  error: string | null;
};

export type LocalJobIdentity = {
  installId: string;
  deviceName: string;
  platform: string;
  capabilities: string[];
};

export type LocalJobBridge = {
  identity: () => Promise<LocalJobIdentity>;
  run: (job: LocalJob) => Promise<LocalJobOutcome>;
};

export type LocalJobLoopOptions = {
  bridge: LocalJobBridge;
  /** The signed-in user and a fresh ID token, or null when signed out. */
  getAuth: () => Promise<{ userId: string; token: string } | null>;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

const PAIRING_PATH = "/api/work/pairing";
const JOBS_PATH = "/api/work/pairing/jobs";
/** Well inside the 5-minute window after which the PC reads as offline. */
export const POLL_INTERVAL_MS = 10_000;
/**
 * How long the server holds a poll open waiting for work (the route's 60 s
 * maxDuration leaves headroom). Jobs still arrive at once; an idle PC costs a
 * couple of Firestore reads per minute instead of a dozen.
 */
export const LOCAL_JOB_POLL_WAIT_MS = 50_000;
/** A poll answered faster than this did not wait (a busy PC, or an older server). */
const MIN_HELD_POLL_MS = 5_000;
export const MAX_CONCURRENT_JOBS = 3;
const SIGNED_OUT_RECHECK_MS = 30_000;
/** A PC the owner removed is asked again rarely; it stays removed until they re-add it. */
const REVOKED_RECHECK_MS = 10 * 60_000;
const MAX_BACKOFF_MS = 60_000;
const FINISH_ATTEMPTS = 5;

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`Local job request failed with HTTP ${status}.`);
  }
}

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

function isJob(value: unknown): value is LocalJob {
  if (!value || typeof value !== "object") return false;
  const job = value as Record<string, unknown>;
  return typeof job.id === "string" && typeof job.job_type === "string";
}

function failedOutcome(error: unknown): LocalJobOutcome {
  return {
    status: "failed",
    result: null,
    error: error instanceof Error ? error.message : "The desktop app could not run the job.",
  };
}

export async function runLocalJobLoop(options: LocalJobLoopOptions): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? abortableSleep;
  const { signal, bridge } = options;
  const inFlight = new Set<string>();
  type PairedDevice = { userId: string; deviceId: string };
  let device: PairedDevice | null = null;
  let backoffMs = 0;

  async function request(path: string, token: string, init: RequestInit = {}) {
    const response = await fetchImpl(path, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "x-rearvy-desktop": "1" },
      cache: "no-store",
      signal,
    });
    if (!response.ok) throw new HttpError(response.status);
    return (await response.json()) as Record<string, unknown>;
  }

  async function register(auth: { userId: string; token: string }): Promise<PairedDevice> {
    const identity = await bridge.identity();
    const payload = await request(PAIRING_PATH, auth.token, {
      method: "POST",
      body: JSON.stringify({
        action: "register-desktop",
        installId: identity.installId,
        deviceName: identity.deviceName,
        capabilities: identity.capabilities,
      }),
    });
    const registered = payload.device as { id?: unknown } | undefined;
    if (typeof registered?.id !== "string") throw new Error("Pairing returned no device.");
    return { userId: auth.userId, deviceId: registered.id };
  }

  /** Reports one outcome, retrying through brief network loss so a finished job never sits "running". */
  async function finish(job: LocalJob, outcome: LocalJobOutcome, owner: { userId: string; deviceId: string }) {
    for (let attempt = 0; attempt < FINISH_ATTEMPTS && !signal.aborted; attempt += 1) {
      const auth = await options.getAuth().catch(() => null);
      // Signed out or switched account: this device's report would be refused.
      if (!auth || auth.userId !== owner.userId) return;
      try {
        await request(JOBS_PATH, auth.token, {
          method: "POST",
          body: JSON.stringify({
            action: "finish",
            deviceId: owner.deviceId,
            jobId: job.id,
            status: outcome.status,
            result: outcome.result,
            error: outcome.error,
          }),
        });
        return;
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) return;
        await sleep(Math.min(2_000 * 2 ** attempt, MAX_BACKOFF_MS), signal);
      }
    }
  }

  function start(job: LocalJob, owner: { userId: string; deviceId: string }) {
    inFlight.add(job.id);
    void bridge
      .run(job)
      .catch(failedOutcome)
      .then((outcome) => finish(job, outcome, owner))
      .finally(() => inFlight.delete(job.id));
  }

  while (!signal.aborted) {
    const auth = await options.getAuth().catch(() => null);
    if (!auth) {
      await sleep(SIGNED_OUT_RECHECK_MS, signal);
      continue;
    }
    try {
      const owner: PairedDevice = device && device.userId === auth.userId ? device : await register(auth);
      device = owner;
      const limit = Math.max(MAX_CONCURRENT_JOBS - inFlight.size, 0);
      const query = new URLSearchParams({ waitMs: String(limit > 0 ? LOCAL_JOB_POLL_WAIT_MS : 0), deviceId: owner.deviceId, limit: String(limit) });
      const startedAt = Date.now();
      const payload = await request(`${JOBS_PATH}?${query}`, auth.token);
      backoffMs = 0;
      const jobs = Array.isArray(payload.jobs) ? payload.jobs.filter(isJob) : [];
      for (const job of jobs) if (!inFlight.has(job.id)) start(job, owner);
      // A held poll that ended empty can be re-sent at once; never re-send a quick one in a loop.
      if (jobs.length === 0 && Date.now() - startedAt < MIN_HELD_POLL_MS) await sleep(POLL_INTERVAL_MS, signal);
    } catch (error) {
      if (signal.aborted) break;
      if (error instanceof HttpError && error.status === 403) {
        device = null;
        await sleep(REVOKED_RECHECK_MS, signal);
        continue;
      }
      // The device row is gone (or was never written): pair again on the next turn.
      if (error instanceof HttpError && error.status === 404) device = null;
      backoffMs = Math.min(Math.max(backoffMs * 2, 2_000), MAX_BACKOFF_MS);
      await sleep(backoffMs, signal);
    }
  }
}
