/**
 * One reusable browser connection per Browserbase session.
 *
 * Stagehand 4 couples two things in a handle from `browserbase.connect()`: its
 * only public teardown, `close()`, closes the CDP WebSocket *and* releases the
 * provider session (`REQUEST_RELEASE`), while `Stagehand.close()` leaves the
 * WebSocket open. A runner that connects once per command therefore either
 * ends the user's live session (by calling `close()`) or leaks one WebSocket
 * per command (by not calling it).
 *
 * Instead, each provider session keeps a single connection for the life of the
 * process. Commands on it are serialized, because a handle can only be
 * attached to one Stagehand instance at a time. The connection is released
 * with `close()` only when the session itself is stopped. A connection that
 * is already dead is dropped without `close()`: its socket is gone, and
 * `close()` would release a session the user may still be using.
 */

export type PooledBrowserConnection = {
  readonly closed: boolean;
  close(): Promise<void>;
};

type PoolEntry<B extends PooledBrowserConnection> = {
  connection: Promise<B>;
  queue: Promise<unknown>;
  lastUsedAt: number;
};

const CONNECTION_CLOSED_ERROR_NAMES = new Set(["CDPConnectionClosedError"]);

/** True when an error means the connection itself is gone, not just the command. */
export function isBrowserConnectionLost(error: unknown): boolean {
  for (let current: unknown = error, depth = 0; current && depth < 5; depth += 1) {
    if (current instanceof Error && CONNECTION_CLOSED_ERROR_NAMES.has(current.name)) {
      return true;
    }
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

export function createBrowserConnectionPool<B extends PooledBrowserConnection>(options: {
  /**
   * Entries idle for longer than this are forgotten. Set it past the provider
   * session timeout: by then the session has ended and its socket is closed,
   * so the entry is only dead weight.
   */
  idleTtlMs: number;
  now?: () => number;
}) {
  const entries = new Map<string, PoolEntry<B>>();
  const now = options.now ?? Date.now;

  function sweepIdleEntries() {
    const cutoff = now() - options.idleTtlMs;
    for (const [sessionId, entry] of entries) {
      if (entry.lastUsedAt < cutoff) entries.delete(sessionId);
    }
  }

  function dropIfCurrent(sessionId: string, entry: PoolEntry<B>) {
    if (entries.get(sessionId) === entry) entries.delete(sessionId);
  }

  function entryFor(sessionId: string, connect: () => Promise<B>) {
    const existing = entries.get(sessionId);
    if (existing) return existing;

    const entry: PoolEntry<B> = {
      connection: connect(),
      queue: Promise.resolve(),
      lastUsedAt: now(),
    };
    // A failed connection attempt must not poison the session forever.
    entry.connection.catch(() => dropIfCurrent(sessionId, entry));
    entries.set(sessionId, entry);
    return entry;
  }

  /** Runs `task` on the session's connection, one task at a time. */
  async function run<T>(
    sessionId: string,
    connect: () => Promise<B>,
    task: (connection: B) => Promise<T>
  ): Promise<T> {
    sweepIdleEntries();
    let entry = entryFor(sessionId, connect);

    // A connection closed since its last use cannot be reattached.
    const settled = await entry.connection.catch(() => null);
    if (settled?.closed) {
      dropIfCurrent(sessionId, entry);
      entry = entryFor(sessionId, connect);
    }

    const activeEntry = entry;
    activeEntry.lastUsedAt = now();
    const result = activeEntry.queue.then(async () => {
      const connection = await activeEntry.connection;
      try {
        return await task(connection);
      } catch (error) {
        // Only a dead connection is dropped. An ordinary command failure (an
        // element not found, a model error) leaves a healthy socket that the
        // next command should reuse rather than leak.
        if (connection.closed || isBrowserConnectionLost(error)) {
          dropIfCurrent(sessionId, activeEntry);
        }
        throw error;
      } finally {
        activeEntry.lastUsedAt = now();
      }
    });
    activeEntry.queue = result.catch(() => undefined);
    return result;
  }

  /**
   * Closes and forgets the session's connection. Call this only when the
   * session is being stopped: `close()` releases the provider session.
   */
  async function release(sessionId: string) {
    const entry = entries.get(sessionId);
    if (!entry) return;
    entries.delete(sessionId);
    await entry.queue.catch(() => undefined);
    const connection = await entry.connection.catch(() => null);
    await connection?.close().catch(() => undefined);
  }

  return { run, release, size: () => entries.size };
}
