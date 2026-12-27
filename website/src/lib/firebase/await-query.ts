import type { Query, QueryDocumentSnapshot } from "firebase-admin/firestore";

/**
 * Runs `attempt` on the documents a query matches, and again each time the
 * matches change, until it returns a value or `waitMs` passes.
 *
 * Long polls use this instead of re-querying on a timer. A listener costs one
 * read for its first result and one per changed document after that, while a
 * one-second re-query costs at least one read every second the request is open.
 * That difference took the project past its daily Firestore read quota.
 *
 * A query without listener support (the in-memory test double) is read once.
 */
export function awaitQueryMatch<T>(
  query: Query,
  waitMs: number,
  attempt: (docs: QueryDocumentSnapshot[]) => Promise<T | null>
): Promise<T | null> {
  if (waitMs <= 0 || typeof (query as Partial<Query>).onSnapshot !== "function") {
    return query.get().then((snapshot) => attempt(snapshot.docs));
  }

  return new Promise<T | null>((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let busy = false;
    let latest: QueryDocumentSnapshot[] | null = null;
    let unsubscribe: (() => void) | null = null;

    const settle = (value: T | null, error?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      if (error !== undefined) reject(error);
      else resolve(value);
    };

    // An attempt may be mid-claim when time runs out; wait for it so a claimed
    // match is returned rather than dropped.
    const timer = setTimeout(() => {
      timedOut = true;
      if (!busy) settle(null);
    }, waitMs);

    const drain = async () => {
      if (busy) return;
      busy = true;
      try {
        while (latest && !settled) {
          const docs = latest;
          latest = null;
          const match = await attempt(docs);
          if (match !== null) return settle(match);
          if (timedOut) return settle(null);
        }
      } catch (error) {
        settle(null, error);
      } finally {
        busy = false;
        if (timedOut) settle(null);
      }
    };

    unsubscribe = query.onSnapshot(
      (snapshot) => {
        latest = snapshot.docs;
        void drain();
      },
      (error) => settle(null, error)
    );
    if (settled) unsubscribe();
  });
}
