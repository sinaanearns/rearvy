export type NotificationRequest = (
  url: string,
  init?: RequestInit
) => Promise<Record<string, unknown>>;

/** Device tokens and preferences use the same bearer authentication as Work. */
export function createNotificationRequest(
  getAuthToken: () => Promise<string | null>,
  fetcher: typeof fetch = fetch
): NotificationRequest {
  return async (url, init) => {
    if (url !== "/api/notifications/tokens" && url !== "/api/notifications/preferences") {
      throw new Error("Invalid notification endpoint.");
    }
    const token = await getAuthToken();
    if (!token) throw new Error("Sign in to enable notifications.");
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (init?.body) headers.set("Content-Type", "application/json");
    const response = await fetcher(url, { ...init, headers, cache: "no-store" });
    const payload: unknown = await response.json().catch(() => null);
    const record = payload && typeof payload === "object" && !Array.isArray(payload)
      ? payload as Record<string, unknown>
      : {};
    if (!response.ok) {
      throw new Error(typeof record.error === "string"
        ? record.error
        : "Rearvy could not update notification settings.");
    }
    return record;
  };
}

/** Signing out stays responsive even if push teardown cannot reach the network. */
export async function runNotificationCleanup(
  cleanup: (signal: AbortSignal) => Promise<unknown>,
  timeoutMs = 2_000
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve(); }, timeoutMs);
  });
  try {
    await Promise.race([
      Promise.resolve().then(() => cleanup(controller.signal)).catch(() => {}),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
