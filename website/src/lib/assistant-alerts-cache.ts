import "server-only";
import { AsyncReadCache } from "./async-read-cache";

// Shared across route modules/Hot Reload in this process; auth still runs per request.
const state = globalThis as typeof globalThis & {
  __rearvyAlertReads?: AsyncReadCache<unknown>;
};
const cache = state.__rearvyAlertReads ??= new AsyncReadCache<unknown>(60_000);

export function readCachedAssistantAlerts<T>(
  userId: string,
  filters: readonly unknown[],
  load: () => Promise<T>
): Promise<T> {
  return cache.get(`${JSON.stringify(userId)}:${JSON.stringify(filters)}`, load) as Promise<T>;
}

export function invalidateAssistantAlertCache(userId: string): void {
  cache.invalidatePrefix(`${JSON.stringify(userId)}:`);
}
