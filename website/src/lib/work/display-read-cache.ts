import type { Firestore } from "firebase-admin/firestore";
import { AsyncReadCache } from "../async-read-cache";

/** Short-lived display data only. Authorization and execution always read fresh. */
export class WorkDisplayReadCache {
  private readonly databases = new WeakMap<Firestore, AsyncReadCache<unknown>>();

  constructor(private readonly ttlMs = 5_000, private readonly now: () => number = Date.now) {}

  read<T>(db: Firestore, userId: string, resource: readonly string[], load: () => Promise<T>): Promise<T> {
    let cache = this.databases.get(db);
    if (!cache) {
      cache = new AsyncReadCache(this.ttlMs, 250, this.now);
      this.databases.set(db, cache);
    }
    return cache.get(`${JSON.stringify(userId)}:${JSON.stringify(resource)}`, load) as Promise<T>;
  }

  invalidate(db: Firestore, userId: string) {
    this.databases.get(db)?.invalidatePrefix(`${JSON.stringify(userId)}:`);
  }
}

const state = globalThis as typeof globalThis & { __rearvyWorkDisplayReads?: WorkDisplayReadCache };
export const workDisplayReads = state.__rearvyWorkDisplayReads ??= new WorkDisplayReadCache();
