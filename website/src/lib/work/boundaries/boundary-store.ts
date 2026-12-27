import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import type { MissionBoundaries } from "../mission-policy";
import {
  BoundaryValidationError,
  normalizeBoundaryRule,
  normalizeBoundaryRules,
  BOUNDARY_PRESETS,
  BOUNDARY_RULE_LIMIT,
  type BoundaryDocument,
  type BoundaryRule,
} from "./boundary-rules";

function isoNow(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) throw new RangeError("Boundary timestamp is invalid.");
  return date.toISOString();
}

function reference(db: Firestore, userId: string) {
  return db.collection(COLLECTIONS.WORK_BOUNDARIES).doc(userId);
}

const EMPTY = (userId: string): BoundaryDocument => ({
  user_id: userId,
  version: 0,
  rules: [],
  updated_at: "",
});

function readDocument(userId: string, data: Record<string, unknown> | undefined): BoundaryDocument {
  if (!data) return EMPTY(userId);
  if (data.user_id !== userId || !Array.isArray(data.rules)) {
    throw new BoundaryValidationError("Your boundaries are unreadable.", 500);
  }
  return {
    user_id: userId,
    version: Number.isInteger(data.version) ? (data.version as number) : 0,
    rules: normalizeBoundaryRules(data.rules),
    updated_at: typeof data.updated_at === "string" ? data.updated_at : "",
  };
}

export async function getBoundaries(db: Firestore, userId: string): Promise<BoundaryDocument> {
  const snapshot = await reference(db, userId).get();
  return readDocument(userId, snapshot.exists ? snapshot.data() : undefined);
}

/**
 * The rules to enforce on a cycle's actions. A document that is absent means
 * the owner has set none; one that exists but cannot be read or validated means
 * the limits cannot be shown to hold, so the caller refuses everything.
 */
export async function loadMissionBoundaries(
  db: Firestore,
  userId: string
): Promise<MissionBoundaries> {
  try {
    return (await getBoundaries(db, userId)).rules;
  } catch {
    return "unavailable";
  }
}

/**
 * Replaces the owner's rules. Optimistic: a stale window cannot overwrite a
 * newer set, and the version only moves forward.
 */
export async function saveBoundaries(
  db: Firestore,
  userId: string,
  input: { rules: unknown; expectedVersion: unknown; now?: string }
): Promise<BoundaryDocument> {
  const rules = normalizeBoundaryRules(input.rules);
  if (!Number.isInteger(input.expectedVersion) || (input.expectedVersion as number) < 0) {
    throw new BoundaryValidationError("A valid version is required.");
  }
  const now = isoNow(input.now);
  const ref = reference(db, userId);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const current = readDocument(userId, snapshot.exists ? snapshot.data() : undefined);
    if (current.version !== input.expectedVersion) {
      throw new BoundaryValidationError(
        "Your boundaries changed in another window. Refresh and try again.",
        409
      );
    }
    const next: BoundaryDocument = {
      user_id: userId,
      version: current.version + 1,
      rules,
      updated_at: now,
    };
    transaction.set(ref, next);
    return next;
  });
}

/** Builds a rule from a preset with a fresh id; the caller saves it with the rest. */
export function ruleFromPreset(presetId: string, id: string): BoundaryRule {
  const preset = BOUNDARY_PRESETS.find((candidate) => candidate.id === presetId);
  if (!preset) throw new BoundaryValidationError("Unknown preset.", 404);
  return normalizeBoundaryRule({
    ...preset.rule,
    id,
    enabled: true,
    coworkers: [],
    preset: preset.id,
  });
}

export { BOUNDARY_RULE_LIMIT };
