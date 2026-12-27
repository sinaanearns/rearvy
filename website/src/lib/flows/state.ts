import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { packJson, unpackJson } from "./json";
import { FLOW_LIMITS } from "./limits";
import { nowIso } from "./store";
import { FlowError } from "./types";
import type { StateGateway } from "./services-types";

/**
 * Per-automation persistent state: named variables, and the "already seen"
 * keys that let a scheduled automation process only new items.
 */

type Raw = Record<string, unknown>;
const MAX_SCOPES = 20;

export function createStateStore(db: Firestore, userId: string, flowId: string): StateGateway {
  const ref = db.collection(COLLECTIONS.FLOW_STATE).doc(flowId);

  async function mutate<T>(fn: (variables: Record<string, unknown>, seen: Record<string, string[]>) => T): Promise<T> {
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const data = (snapshot.data() ?? {}) as Raw;
      if (snapshot.exists && data.user_id !== userId) throw new FlowError("validation", "That automation's state belongs to someone else.");
      const variables = unpackJson<Record<string, unknown>>(data.variables_json, {});
      const seen = unpackJson<Record<string, string[]>>(data.seen_json, {});
      const result = fn(variables, seen);
      for (const [name, value] of Object.entries(variables)) packJson(value, FLOW_LIMITS.maxVariableBytes, `Variable '${name}'`);
      transaction.set(ref, {
        user_id: userId,
        flow_id: flowId,
        variables_json: JSON.stringify(variables),
        seen_json: JSON.stringify(seen),
        updated_at: nowIso(),
      });
      return result;
    });
  }

  return {
    async variables() {
      const snapshot = await ref.get();
      const data = snapshot.data();
      if (!snapshot.exists || !data || data.user_id !== userId) return {};
      return unpackJson<Record<string, unknown>>(data.variables_json, {});
    },

    setVariable: (name, value) =>
      mutate((variables) => {
        if (Object.keys(variables).length >= 50 && !(name in variables)) {
          throw new FlowError("limit", "An automation can keep at most 50 variables.");
        }
        variables[name] = value;
      }),

    deleteVariable: (name) =>
      mutate((variables) => {
        delete variables[name];
      }),

    async seen(scope, keys) {
      const snapshot = await ref.get();
      const data = snapshot.data();
      if (!snapshot.exists || !data || data.user_id !== userId) return keys.map(() => false);
      const known = new Set(unpackJson<Record<string, string[]>>(data.seen_json, {})[scope] ?? []);
      return keys.map((key) => known.has(key));
    },

    remember: (scope, keys) =>
      mutate((_variables, seen) => {
        if (!(scope in seen) && Object.keys(seen).length >= MAX_SCOPES) {
          throw new FlowError("limit", `An automation can keep at most ${MAX_SCOPES} separate "seen" memories.`);
        }
        const list = seen[scope] ?? [];
        const have = new Set(list);
        for (const key of keys) if (!have.has(key)) list.push(key);
        seen[scope] = list.slice(-FLOW_LIMITS.maxSeenKeys);
      }),
  };
}
