import type { Firestore } from "firebase-admin/firestore";

import { safeDocId } from "@/lib/firebase/doc-utils";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { WorkMissionValidationError } from "./missions";
import { getCoworker } from "./coworkers/coworker-store";

/**
 * Operator kill switches for the autonomous mission engine.
 *
 * A kill switch prevents new cycle claims and new side-effecting actions at the
 * scope it names. It never rewrites mission state on its own: reconciliation of
 * work that is already in flight stays truthful so a user still sees what
 * actually happened. Switches fail closed — an unreadable or malformed switch
 * record blocks rather than silently permits.
 */
export type MissionKillSwitchScope =
  | "global"
  | "provider"
  | "tenant"
  | "user"
  | "mission";

export const MISSION_KILL_SWITCH_SCOPES: MissionKillSwitchScope[] = [
  "global",
  "provider",
  "tenant",
  "user",
  "mission",
];

export type MissionKillSwitch = {
  id: string;
  scope: MissionKillSwitchScope;
  target_id: string | null;
  active: boolean;
  reason: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
};

export type MissionKillSwitchContext = {
  userId: string;
  tenantId: string;
  missionId: string;
  providerIds?: string[];
};

export type MissionKillSwitchDecision = {
  blocked: boolean;
  scope: MissionKillSwitchScope | null;
  targetId: string | null;
  reason: string | null;
};

const ALLOWED = Object.freeze({
  blocked: false,
  scope: null,
  targetId: null,
  reason: null,
}) as MissionKillSwitchDecision;

function isoOrNull(value: unknown) {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function text(value: unknown, fallback: string, maxLength: number) {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, maxLength)
    : fallback;
}

/** Deterministic document id so a switch is read by key, never by query. */
export function missionKillSwitchDocumentId(
  scope: MissionKillSwitchScope,
  targetId?: string | null
) {
  if (scope === "global") return "global";
  const target = typeof targetId === "string" ? targetId.trim() : "";
  if (!target) {
    throw new WorkMissionValidationError(
      `A '${scope}' kill switch requires a target identifier.`
    );
  }
  return safeDocId(scope, target).slice(0, 240);
}

export function normalizeMissionKillSwitch(
  id: string,
  input: unknown
): MissionKillSwitch {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new WorkMissionValidationError("Kill switch record is invalid.");
  }
  const data = input as Record<string, unknown>;
  const scope = MISSION_KILL_SWITCH_SCOPES.includes(
    data.scope as MissionKillSwitchScope
  )
    ? (data.scope as MissionKillSwitchScope)
    : null;
  if (!scope) {
    throw new WorkMissionValidationError("Kill switch scope is unrecognized.");
  }
  const targetId =
    scope === "global" ? null : text(data.target_id, "", 240) || null;
  if (scope !== "global" && !targetId) {
    throw new WorkMissionValidationError(
      "A scoped kill switch must name its target."
    );
  }
  const createdAt = isoOrNull(data.created_at);
  const updatedAt = isoOrNull(data.updated_at);
  if (!createdAt || !updatedAt) {
    throw new WorkMissionValidationError(
      "Kill switch timestamps are missing or invalid."
    );
  }
  return {
    id: text(id, "", 240),
    scope,
    target_id: targetId,
    active: data.active === true,
    reason: text(data.reason, "No reason recorded.", 500),
    created_by: text(data.created_by, "operator", 240),
    created_at: createdAt,
    updated_at: updatedAt,
    expires_at: isoOrNull(data.expires_at),
  };
}

function switchApplies(
  entry: MissionKillSwitch,
  context: MissionKillSwitchContext,
  now: string
) {
  if (!entry.active) return false;
  if (entry.expires_at && entry.expires_at <= now) return false;
  switch (entry.scope) {
    case "global":
      return true;
    case "tenant":
      return entry.target_id === context.tenantId;
    case "user":
      return entry.target_id === context.userId;
    case "mission":
      return entry.target_id === context.missionId;
    case "provider":
      return (context.providerIds ?? []).some(
        (providerId) => providerId === entry.target_id
      );
    default:
      return false;
  }
}

/**
 * Pure evaluation. The broadest active scope wins so an operator reading the
 * reason sees the switch that actually stopped the work.
 */
export function evaluateMissionKillSwitches(
  switches: MissionKillSwitch[],
  context: MissionKillSwitchContext,
  now: string
): MissionKillSwitchDecision {
  for (const scope of MISSION_KILL_SWITCH_SCOPES) {
    const match = switches.find(
      (entry) => entry.scope === scope && switchApplies(entry, context, now)
    );
    if (match) {
      return {
        blocked: true,
        scope,
        targetId: match.target_id,
        reason: `Mission work is halted by the ${scope} kill switch: ${match.reason}`,
      };
    }
  }
  return ALLOWED;
}

/**
 * Reads every switch that could apply to this mission by document key. A read
 * failure is treated as blocked: an operator who cannot be consulted must not
 * be overridden by an autonomous worker.
 */
export async function loadMissionKillSwitches(
  db: Firestore,
  context: MissionKillSwitchContext
): Promise<MissionKillSwitch[]> {
  const collection = db.collection(COLLECTIONS.WORK_MISSION_KILL_SWITCHES);
  const ids = [
    missionKillSwitchDocumentId("global"),
    missionKillSwitchDocumentId("tenant", context.tenantId),
    missionKillSwitchDocumentId("user", context.userId),
    missionKillSwitchDocumentId("mission", context.missionId),
    ...(context.providerIds ?? [])
      .filter((providerId) => typeof providerId === "string" && providerId.trim())
      .slice(0, 20)
      .map((providerId) => missionKillSwitchDocumentId("provider", providerId)),
  ];
  const snapshots = await Promise.all(
    Array.from(new Set(ids)).map((id) => collection.doc(id).get())
  );
  const switches: MissionKillSwitch[] = [];
  for (const snapshot of snapshots) {
    const data = snapshot.data();
    if (!snapshot.exists || !data) continue;
    switches.push(normalizeMissionKillSwitch(snapshot.id, data));
  }
  return switches;
}

export async function resolveMissionKillSwitch(
  db: Firestore,
  context: MissionKillSwitchContext,
  now: string
): Promise<MissionKillSwitchDecision> {
  let switches: MissionKillSwitch[];
  try {
    const mission = (await db.collection(COLLECTIONS.WORK_MISSIONS).doc(context.missionId).get()).data();
    if (mission?.user_id === context.userId && typeof mission.coworker_id === "string") {
      const worker = await getCoworker(db, context.userId, mission.coworker_id);
      if (!worker || worker.retired_at) return { blocked: true, scope: "mission", targetId: context.missionId, reason: "The assigned worker is retired or unavailable." };
    }
    switches = await loadMissionKillSwitches(db, context);
  } catch (error) {
    return {
      blocked: true,
      scope: "global",
      targetId: null,
      reason: `Mission work is halted because the kill switch state could not be read: ${
        error instanceof Error ? error.message.slice(0, 300) : "unknown error"
      }`,
    };
  }
  return evaluateMissionKillSwitches(switches, context, now);
}

export async function setMissionKillSwitch(
  db: Firestore,
  input: {
    scope: MissionKillSwitchScope;
    targetId?: string | null;
    active: boolean;
    reason: string;
    operatorId: string;
    expiresAt?: string | null;
    now?: string;
  }
): Promise<MissionKillSwitch> {
  const now = isoOrNull(input.now) ?? new Date().toISOString();
  const id = missionKillSwitchDocumentId(input.scope, input.targetId);
  const reference = db
    .collection(COLLECTIONS.WORK_MISSION_KILL_SWITCHES)
    .doc(id);
  const existing = await reference.get();
  const previous = existing.data();
  const record: MissionKillSwitch = {
    id,
    scope: input.scope,
    target_id: input.scope === "global" ? null : text(input.targetId, "", 240),
    active: input.active === true,
    reason: text(input.reason, "No reason recorded.", 500),
    created_by: text(input.operatorId, "operator", 240),
    created_at:
      (existing.exists && isoOrNull(previous?.created_at)) || now,
    updated_at: now,
    expires_at: isoOrNull(input.expiresAt),
  };
  const { id: _id, ...document } = record;
  await reference.set(document);
  return record;
}
