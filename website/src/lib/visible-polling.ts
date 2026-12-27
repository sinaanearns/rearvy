export type PollSnapshot = {
  /** Only durable data: omit response timestamps that change on every request. */
  fingerprint: string;
  active?: boolean;
  retryAfterMs?: number;
};

export type PollingEnvironment = {
  now: () => number;
  isVisible: () => boolean;
  schedule: (callback: () => void, delayMs: number) => () => void;
  onVisible: (callback: () => void) => () => void;
  onRefresh: (event: string, callback: () => void) => () => void;
};

export const WORK_REFRESH_EVENT = "rearvy:work-changed";

function browserEnvironment(): PollingEnvironment {
  return {
    now: Date.now,
    isVisible: () => document.visibilityState === "visible",
    schedule: (callback, delay) => {
      const timer = window.setTimeout(callback, delay);
      return () => window.clearTimeout(timer);
    },
    onVisible: (callback) => {
      document.addEventListener("visibilitychange", callback);
      return () => document.removeEventListener("visibilitychange", callback);
    },
    onRefresh: (event, callback) => {
      window.addEventListener(event, callback);
      return () => window.removeEventListener(event, callback);
    },
  };
}

/** Serial polling, suspended when hidden, with bounded idle/error backoff. */
export function startVisiblePolling(options: {
  poll: (signal: AbortSignal) => Promise<PollSnapshot | void>;
  intervalMs: number;
  idleIntervalMs?: number;
  maxIdleIntervalMs?: number;
  refreshEvent?: string;
  environment?: PollingEnvironment;
}): () => void {
  const env = options.environment ?? browserEnvironment();
  const idle = Math.max(options.intervalMs, options.idleIntervalMs ?? 60_000);
  const maxIdle = Math.max(idle, options.maxIdleIntervalMs ?? 300_000);
  const controller = new AbortController();
  let cancelTimer: (() => void) | undefined;
  let running = false;
  let refreshRequested = false;
  let previous: string | undefined;
  let delay = idle;
  let retryNotBefore = 0;

  const run = async () => {
    if (controller.signal.aborted || !env.isVisible()) return;
    if (env.now() < retryNotBefore) {
      cancelTimer?.();
      cancelTimer = env.schedule(() => void run(), retryNotBefore - env.now());
      return;
    }
    if (running) {
      refreshRequested = true;
      return;
    }
    cancelTimer?.();
    running = true;
    try {
      const snapshot = await options.poll(controller.signal);
      if (snapshot) {
        const changed = previous !== snapshot.fingerprint;
        previous = snapshot.fingerprint;
        retryNotBefore = env.now() + Math.max(0, snapshot.retryAfterMs ?? 0);
        delay = snapshot.active ? options.intervalMs : changed ? idle : Math.min(maxIdle, delay * 2);
        delay = Math.max(delay, snapshot.retryAfterMs ?? 0);
      } else {
        delay = Math.min(maxIdle, Math.max(idle, delay * 2));
      }
    } catch {
      // Poll callbacks own user-facing error reporting; failures never hot-loop.
      delay = Math.min(maxIdle, Math.max(idle, delay * 2));
    } finally {
      running = false;
      if (!controller.signal.aborted && env.isVisible()) {
        const nextDelay = refreshRequested ? 0 : delay;
        refreshRequested = false;
        cancelTimer = env.schedule(() => void run(), nextDelay);
      }
    }
  };

  const refresh = () => {
    cancelTimer?.();
    if (!env.isVisible()) return;
    delay = idle;
    previous = undefined;
    void run();
  };
  const removeVisible = env.onVisible(refresh);
  const removeRefresh = options.refreshEvent ? env.onRefresh(options.refreshEvent, refresh) : undefined;
  void run();
  return () => {
    controller.abort();
    cancelTimer?.();
    removeVisible();
    removeRefresh?.();
  };
}
