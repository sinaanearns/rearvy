/** The SDK's chunk timeout starts after headers; also bound a queued provider. */
export function createProviderFetch(headerTimeoutMs: number, baseFetch: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error("AI provider response headers timed out.")), headerTimeoutMs);
    const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, controller.signal])
      : controller.signal;
    try {
      return await baseFetch(input, { ...init, signal });
    } finally {
      clearTimeout(timeout);
    }
  };
}

function waitForQuota(delayMs: number, signal?: AbortSignal | null): Promise<void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const finish = () => { signal?.removeEventListener("abort", cancel); resolve(); };
    const timer = setTimeout(finish, delayMs);
    const cancel = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}

/** A single retry of a rejected inference request, never a replay of tool work.
 * Wait only for short provider quota resets; daily quotas still fail normally.
 * Each actual HTTP attempt retains its own bounded header timeout.
 */
export function createQuotaAwareProviderFetch(
  headerTimeoutMs: number,
  baseFetch: typeof fetch = fetch,
  wait: typeof waitForQuota = waitForQuota,
): typeof fetch {
  const timedFetch = createProviderFetch(headerTimeoutMs, baseFetch);
  return async (input, init) => {
    const response = await timedFetch(input, init);
    // SDK inference bodies are JSON strings and can be safely resent after 429.
    if (response.status !== 429 || typeof init?.body !== "string") return response;
    let delayMs = Number.NaN;
    const retryAfter = response.headers.get("retry-after");
    if (retryAfter) {
      delayMs = Number.isFinite(Number(retryAfter))
        ? Number(retryAfter) * 1000
        : Date.parse(retryAfter) - Date.now();
    }
    if (!Number.isFinite(delayMs)) {
      try {
        const body = await response.clone().json();
        const message = typeof body?.error?.message === "string" ? body.error.message : "";
        const seconds = message.match(/try again in\s+(\d+(?:\.\d+)?)s/i)?.[1];
        if (seconds) delayMs = Number(seconds) * 1000;
      } catch { /* Preserve the original error response when no reset is known. */ }
    }
    if (!Number.isFinite(delayMs) || delayMs < 0 || delayMs > 60_000) return response;
    await response.body?.cancel();
    const signal = init.signal ?? (input instanceof Request ? input.signal : undefined);
    await wait(Math.ceil(delayMs) + 100, signal);
    return timedFetch(input, init);
  };
}
