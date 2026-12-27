import assert from "node:assert/strict";
import test from "node:test";
import type { Query, QueryDocumentSnapshot } from "firebase-admin/firestore";

import { awaitQueryMatch } from "./await-query";

type Listener = (snapshot: { docs: QueryDocumentSnapshot[] }) => void;

function doc(id: string) {
  return { id } as QueryDocumentSnapshot;
}

/** A query whose listener the test drives by hand; it counts reads the way Firestore bills them. */
function liveQuery() {
  let listener: Listener | null = null;
  const state = { gets: 0, listening: false, unsubscribed: false };
  const query = {
    get: async () => {
      state.gets += 1;
      return { docs: [] };
    },
    onSnapshot: (next: Listener) => {
      listener = next;
      state.listening = true;
      return () => {
        state.unsubscribed = true;
      };
    },
  } as unknown as Query;
  return { query, state, emit: (ids: string[]) => listener?.({ docs: ids.map(doc) }) };
}

test("waits on one listener and returns the first match, never re-querying", async () => {
  const live = liveQuery();
  const pending = awaitQueryMatch(live.query, 5_000, async (docs) => docs[0]?.id ?? null);
  live.emit([]);
  live.emit(["job-1"]);
  assert.equal(await pending, "job-1");
  assert.equal(live.state.gets, 0);
  assert.equal(live.state.unsubscribed, true);
});

test("returns null and stops listening when nothing arrives in time", async () => {
  const live = liveQuery();
  const result = await awaitQueryMatch(live.query, 20, async () => null);
  assert.equal(result, null);
  assert.equal(live.state.unsubscribed, true);
});

test("a claim still in flight at the deadline is returned, not dropped", async () => {
  const live = liveQuery();
  let finishClaim: (value: string) => void = () => undefined;
  const pending = awaitQueryMatch(live.query, 20, () => new Promise<string | null>((resolve) => (finishClaim = resolve)));
  live.emit(["job-1"]);
  await new Promise((resolve) => setTimeout(resolve, 40));
  finishClaim("job-1");
  assert.equal(await pending, "job-1");
});

test("a listener error rejects and a zero wait reads once without listening", async () => {
  const failing = {
    onSnapshot: (_next: Listener, onError: (error: Error) => void) => {
      queueMicrotask(() => onError(new Error("quota")));
      return () => undefined;
    },
  } as unknown as Query;
  await assert.rejects(awaitQueryMatch(failing, 1_000, async () => null), /quota/);

  const live = liveQuery();
  assert.equal(await awaitQueryMatch(live.query, 0, async () => null), null);
  assert.equal(live.state.gets, 1);
  assert.equal(live.state.listening, false);
});
