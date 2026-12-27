export type DashboardLoadFailure = {
  reason: "timeout" | "error";
  error: unknown;
};

export type DashboardLoadOptions<T> = {
  timeoutMs: number;
  load: (signal: AbortSignal) => Promise<T>;
  onSuccess: (data: T) => void;
  onFailure: (failure: DashboardLoadFailure) => void;
  onSettled: () => void;
  /**
   * Total attempts, including the first one. Values below 1 are treated as 1.
   * Retries exist so a transient network drop or a cold backend call does not
   * present as a hard failure; they never turn a failed load into a success.
   */
  attempts?: number;
  /** Base delay before the first retry. Each later retry doubles it. */
  retryDelayMs?: number;
  /** Return false to stop retrying a failure that will not recover on its own. */
  shouldRetry?: (failure: DashboardLoadFailure) => boolean;
  /** Called before each retry, mainly so the caller can surface progress. */
  onRetry?: (attempt: number, failure: DashboardLoadFailure) => void;
};

function runAttempt<T>(
  load: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal: AbortSignal
): { promise: Promise<T>; cancel: () => void } {
  const controller = new AbortController();
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  const abortFromParent = () => controller.abort();
  parentSignal.addEventListener("abort", abortFromParent, { once: true });

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error("Dashboard data load timed out."));
    }, Math.max(0, timeoutMs));
  });

  const promise = Promise.race([
    Promise.resolve().then(() => load(controller.signal)),
    timeoutPromise,
  ]).catch((error: unknown) => {
    throw { __dashboardLoadFailure: true, reason: timedOut ? "timeout" : "error", error };
  }) as Promise<T>;

  const cancel = () => {
    clearTimeout(timeoutId);
    parentSignal.removeEventListener("abort", abortFromParent);
    controller.abort();
  };

  return {
    promise: promise.finally(() => {
      clearTimeout(timeoutId);
      parentSignal.removeEventListener("abort", abortFromParent);
    }),
    cancel,
  };
}

function isWrappedFailure(
  value: unknown
): value is { reason: "timeout" | "error"; error: unknown } {
  return Boolean(
    value &&
      typeof value === "object" &&
      "__dashboardLoadFailure" in (value as Record<string, unknown>)
  );
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (ms <= 0 || signal.aborted) {
      resolve();
      return;
    }
    const id = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(id);
        resolve();
      },
      { once: true }
    );
  });
}

export function startDashboardLoad<T>({
  timeoutMs,
  load,
  onSuccess,
  onFailure,
  onSettled,
  attempts = 1,
  retryDelayMs = 0,
  shouldRetry,
  onRetry,
}: DashboardLoadOptions<T>): () => void {
  const parentController = new AbortController();
  const parentSignal = parentController.signal;
  let active = true;
  let cancelCurrentAttempt: (() => void) | undefined;

  const totalAttempts = Math.max(1, Math.floor(attempts));

  void (async () => {
    let lastFailure: DashboardLoadFailure = {
      reason: "error",
      error: new Error("Dashboard data load did not run."),
    };

    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
      if (!active) return;

      const current = runAttempt(load, timeoutMs, parentSignal);
      cancelCurrentAttempt = current.cancel;

      try {
        const data = await current.promise;
        if (active) {
          onSuccess(data);
          onSettled();
        }
        return;
      } catch (thrown: unknown) {
        if (!active) return;

        lastFailure = isWrappedFailure(thrown)
          ? { reason: thrown.reason, error: thrown.error }
          : { reason: "error", error: thrown };

        const canRetry =
          attempt < totalAttempts &&
          (shouldRetry ? shouldRetry(lastFailure) : true);

        if (!canRetry) break;

        onRetry?.(attempt, lastFailure);
        await delay(retryDelayMs * 2 ** (attempt - 1), parentSignal);
      }
    }

    if (active) {
      onFailure(lastFailure);
      onSettled();
    }
  })();

  return () => {
    active = false;
    parentController.abort();
    cancelCurrentAttempt?.();
  };
}

export function startIndependentDashboardLoads<TDashboard, TEntitlement>({
  dashboard,
  entitlement,
}: {
  dashboard: DashboardLoadOptions<TDashboard>;
  entitlement: DashboardLoadOptions<TEntitlement>;
}): () => void {
  const cancelDashboard = startDashboardLoad(dashboard);
  const cancelEntitlement = startDashboardLoad(entitlement);

  return () => {
    cancelDashboard();
    cancelEntitlement();
  };
}
