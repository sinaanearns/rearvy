import type { Firestore, Transaction } from "firebase-admin/firestore";

import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { wakesOnItsOwn } from "./continuous/continuous-mode";
import {
  applyWorkMissionContractPatch,
  authorizeWorkMissionAutopilot,
  normalizeWorkMissionCreateInput,
  normalizeWorkMissionDocument,
  revokeWorkMissionAutopilot,
  transitionWorkMission,
  WorkMissionValidationError,
  type WorkMissionCreateInput,
} from "./missions";
import { emitMissionLog } from "./mission-telemetry";
import type { WorkMissionPlan } from "./mission-plan";
import {
  assertAgentMayStartWork,
  resolveAgentEntitlement,
  type AgentEntitlement,
} from "./agent/agent-entitlement";
import { ensureAgentProfile } from "./agent/agent-profile";
import { assertCoworkerActiveInTransaction } from "./coworkers/coworker-store";
import { releaseUnstartedCycleUsage } from "./agent/agent-run-usage";
import { isMissingFirestoreIndexError } from "@/lib/assistant-alerts-resilience";
import {
  assertOpenTaskCapacity,
  assertScheduleCapacity,
} from "./agent/agent-schedule-capacity";

export type WorkMissionControlAction = "pause" | "resume" | "cancel";

function persistedMission(mission: WorkMission) {
  const { id: _id, ...document } = mission;
  return document;
}

function timestampIso(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new WorkMissionValidationError("Mission update timestamp is invalid.");
  }
  return date.toISOString();
}

function assertExpectedVersion(mission: WorkMission, expectedVersion: number) {
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) {
    throw new WorkMissionValidationError("A valid expected mission version is required.");
  }
  if (mission.version !== expectedVersion) {
    throw new WorkMissionValidationError(
      `Mission version conflict: expected ${expectedVersion}, current ${mission.version}.`
    );
  }
}

const TERMINAL_CYCLE_STATUSES = new Set(["completed", "failed", "skipped"]);

async function readActiveCycleRevocation(
  db: Firestore,
  transaction: Transaction,
  mission: WorkMission
) {
  if (
    !mission.active_cycle_id ||
    mission.active_cycle_id.includes("/") ||
    !mission.lease_owner
  ) {
    return null;
  }

  const cycleRef = db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .doc(mission.active_cycle_id);
  const cycleSnapshot = await transaction.get(cycleRef);
  const cycle = cycleSnapshot.data();
  if (
    !cycleSnapshot.exists ||
    !cycle ||
    cycle.user_id !== mission.user_id ||
    cycle.mission_id !== mission.id ||
    cycle.worker_id !== mission.lease_owner
  ) {
    return null;
  }

  const cycleStatus =
    typeof cycle.status === "string" ? cycle.status : "unknown";
  const slotId =
    typeof cycle.user_slot_id === "string" &&
    cycle.user_slot_id &&
    !cycle.user_slot_id.includes("/")
      ? cycle.user_slot_id
      : null;
  if (!slotId) {
    return {
      cycleRef,
      cycleIsTerminal: TERMINAL_CYCLE_STATUSES.has(cycleStatus),
      slotRef: null,
    };
  }

  const slotRef = db
    .collection(COLLECTIONS.WORK_SCHEDULER_LEASES)
    .doc(slotId);
  const slotSnapshot = await transaction.get(slotRef);
  const slot = slotSnapshot.data();
  const slotStillBelongsToCycle =
    slotSnapshot.exists &&
    slot?.owner_id === mission.lease_owner &&
    slot?.cycle_id === mission.active_cycle_id;

  return {
    cycleRef,
    cycleIsTerminal: TERMINAL_CYCLE_STATUSES.has(cycleStatus),
    slotRef: slotStillBelongsToCycle ? slotRef : null,
  };
}

function revokeActiveCycle(
  transaction: Transaction,
  revocation: Awaited<ReturnType<typeof readActiveCycleRevocation>>,
  updatedAt: string,
  summary: string
) {
  if (!revocation) return;
  if (!revocation.cycleIsTerminal) {
    transaction.set(
      revocation.cycleRef,
      {
        status: "skipped",
        summary,
        error: null,
        updated_at: updatedAt,
        finished_at: updatedAt,
      },
      { merge: true }
    );
  }
  if (revocation.slotRef) {
    transaction.set(
      revocation.slotRef,
      {
        status: "released",
        expires_at: updatedAt,
        updated_at: updatedAt,
      },
      { merge: true }
    );
  }
}

export async function listWorkMissions(
  db: Firestore,
  userId: string,
  limit = 50,
  coworkerId?: string
) {
  const safeLimit = Math.min(Math.max(Math.floor(limit) || 50, 1), 100);
  const base = db
    .collection(COLLECTIONS.WORK_MISSIONS)
    .where("user_id", "==", userId);
  const query = coworkerId ? base.where("coworker_id", "==", coworkerId) : base;
  let snapshot;
  try {
    snapshot = await query.orderBy("updated_at", "desc").limit(safeLimit).get();
  } catch (error) {
    if (!coworkerId || !isMissingFirestoreIndexError(error)) throw error;
    snapshot = await base.orderBy("updated_at", "desc").limit(safeLimit).get();
  }

  return snapshot.docs.flatMap((document) => {
    try {
      const mission = normalizeWorkMissionDocument(document.id, document.data());
      return !coworkerId || mission.coworker_id === coworkerId ? [mission] : [];
    } catch {
      return [];
    }
  });
}

export async function getWorkMission(
  db: Firestore,
  userId: string,
  missionId: string
) {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_MISSIONS)
    .doc(missionId)
    .get();
  const data = snapshot.data();
  if (!snapshot.exists || !data) return null;

  const mission = normalizeWorkMissionDocument(snapshot.id, data);
  return mission.user_id === userId ? mission : null;
}

const USER_TASK_SCAN_LIMIT = 200;

/**
 * Creates a draft task under the owner's one agent.
 *
 * The account must be entitled to start agent work, the agent profile is
 * created on first use, and the unfinished-task cap is checked in the same
 * transaction that writes the task so two requests cannot both slip under it.
 */
export async function createWorkMission(
  db: Firestore,
  userId: string,
  input: WorkMissionCreateInput | unknown,
  options: {
    tenantId?: string | null;
    now?: string;
    entitlement?: AgentEntitlement;
    /** The roster worker the task belongs to. The caller has verified ownership. */
    coworkerId?: string | null;
  } = {}
) {
  const entitlement =
    options.entitlement ?? (await resolveAgentEntitlement(db, userId));
  assertAgentMayStartWork(entitlement);

  const reference = db.collection(COLLECTIONS.WORK_MISSIONS).doc();
  const document = {
    ...normalizeWorkMissionCreateInput(input, {
      userId,
      tenantId: options.tenantId ?? userId,
      now: options.now,
    }),
    coworker_id: options.coworkerId ?? null,
  };
  await ensureAgentProfile(db, userId, {
    tenantId: document.tenant_id,
    now: options.now,
  });
  await db.runTransaction(async (transaction) => {
    await assertCoworkerActiveInTransaction(db, transaction, userId, options.coworkerId);
    const existing = await transaction.get(
      db
        .collection(COLLECTIONS.WORK_MISSIONS)
        .where("user_id", "==", userId)
        .limit(USER_TASK_SCAN_LIMIT)
    );
    assertOpenTaskCapacity(existing.docs.map((task) => task.data()?.status));
    transaction.set(reference, document);
  });
  return { id: reference.id, ...document };
}

/**
 * Persists a task that is already approved and active, for callers that build
 * the plan themselves (the chat scheduling tool). It takes exactly the gates a
 * task created through the API takes, so no entry point is quieter than another.
 */
export async function provisionApprovedWorkMission(
  db: Firestore,
  userId: string,
  input: { mission: WorkMission; plan: WorkMissionPlan },
  options: { now?: string; entitlement?: AgentEntitlement } = {}
) {
  if (input.mission.user_id !== userId || input.plan.user_id !== userId) {
    throw new WorkMissionValidationError(
      "A task can only be provisioned for its own owner."
    );
  }
  const entitlement =
    options.entitlement ?? (await resolveAgentEntitlement(db, userId));
  assertAgentMayStartWork(entitlement);
  await ensureAgentProfile(db, userId, {
    tenantId: input.mission.tenant_id,
    now: options.now,
  });

  const { id: missionId, ...missionDocument } = input.mission;
  const { id: planId, ...planDocument } = input.plan;
  await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(
      db
        .collection(COLLECTIONS.WORK_MISSIONS)
        .where("user_id", "==", userId)
        .limit(USER_TASK_SCAN_LIMIT)
    );
    assertOpenTaskCapacity(existing.docs.map((task) => task.data()?.status));
    await assertScheduleCapacity(transaction, db, {
      userId,
      mission: input.mission,
      entitlement,
    });
    transaction.set(
      db.collection(COLLECTIONS.WORK_MISSIONS).doc(missionId),
      missionDocument
    );
    transaction.set(
      db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc(planId),
      planDocument
    );
  });
  return input.mission;
}

export async function updateWorkMissionContract(
  db: Firestore,
  userId: string,
  missionId: string,
  patch: unknown,
  options: { expectedVersion: number; now?: string }
) {
  const reference = db.collection(COLLECTIONS.WORK_MISSIONS).doc(missionId);
  let stoppedCycleId: string | null = null;

  const updated = await db.runTransaction(async (transaction) => {
    stoppedCycleId = null;
    const snapshot = await transaction.get(reference);
    const data = snapshot.data();
    if (!snapshot.exists || !data) return null;

    const current = normalizeWorkMissionDocument(snapshot.id, data);
    if (current.user_id !== userId) return null;

    const result = applyWorkMissionContractPatch(current, patch, options);
    if (result.changed) {
      const revocation = await readActiveCycleRevocation(
        db,
        transaction,
        current
      );
      transaction.set(reference, persistedMission(result.mission));
      revokeActiveCycle(
        transaction,
        revocation,
        timestampIso(result.mission.updated_at),
        "Cycle stopped because the mission contract changed."
      );
      if (revocation) stoppedCycleId = current.active_cycle_id;
    }
    return result.mission;
  });
  // A cycle stopped before it began never reached the provider: refund its run.
  await releaseUnstartedCycleUsage(db, { userId, cycleId: stoppedCycleId });
  return updated;
}

export async function controlWorkMission(
  db: Firestore,
  userId: string,
  missionId: string,
  action: WorkMissionControlAction,
  options: { expectedVersion: number; now?: string }
) {
  const reference = db.collection(COLLECTIONS.WORK_MISSIONS).doc(missionId);
  // Resuming wakes a schedule, which a sponsored account may only hold so many
  // of. Pause and cancel never ask for an entitlement.
  const entitlement =
    action === "resume" ? await resolveAgentEntitlement(db, userId) : null;
  let stoppedCycleId: string | null = null;

  const result = await db.runTransaction(async (transaction) => {
    stoppedCycleId = null;
    const snapshot = await transaction.get(reference);
    const data = snapshot.data();
    if (!snapshot.exists || !data) return null;

    const current = normalizeWorkMissionDocument(snapshot.id, data);
    if (current.user_id !== userId) return null;
    assertExpectedVersion(current, options.expectedVersion);

    const nextStatus =
      action === "pause"
        ? "paused"
        : action === "resume"
          ? current.paused_from_status === "awaiting_plan_approval"
            ? "awaiting_plan_approval"
            : "active"
          : "canceled";
    if (action === "resume") await assertCoworkerActiveInTransaction(db, transaction, userId, current.coworker_id);
    const revocation =
      action === "pause" || action === "cancel"
        ? await readActiveCycleRevocation(db, transaction, current)
        : null;
    const transitioned = transitionWorkMission(current, nextStatus, options.now);
    if (entitlement && nextStatus === "active") {
      await assertScheduleCapacity(transaction, db, {
        userId,
        mission: current,
        entitlement,
      });
    }
    const updated =
      action === "resume" && nextStatus === "active"
        ? {
            ...transitioned,
            next_wake_at:
              wakesOnItsOwn(transitioned.schedule.mode)
                ? timestampIso(transitioned.updated_at)
                : null,
          }
        : transitioned;
    if (updated !== current) {
      transaction.set(reference, persistedMission(updated));
      revokeActiveCycle(
        transaction,
        revocation,
        timestampIso(updated.updated_at),
        action === "pause"
          ? "Cycle stopped because the user paused the mission."
          : "Cycle stopped because the user canceled the mission."
      );
      if (revocation) stoppedCycleId = current.active_cycle_id;
    }
    return updated;
  });
  await releaseUnstartedCycleUsage(db, { userId, cycleId: stoppedCycleId });
  return result;
}

/**
 * Turns unattended running on or off for one owned mission.
 *
 * Authorizing is the whole consent event for an autopilot mission, so it is
 * recorded with the exact ceilings the caller echoed back and it activates the
 * mission in the same transaction. Revoking has to be immediate: the active
 * cycle is skipped and its scheduler slot released, because a cycle that keeps
 * running under a withdrawn grant would keep spending under it too.
 */
export async function setWorkMissionAutopilot(
  db: Firestore,
  userId: string,
  missionId: string,
  options: {
    action: "authorize" | "revoke";
    expectedVersion: number;
    acknowledgedModelCostLimitCents?: number;
    acknowledgedExternalSpendLimitCents?: number;
    acknowledgedFullAccess?: boolean;
    now?: string;
  }
): Promise<WorkMission | null> {
  const reference = db.collection(COLLECTIONS.WORK_MISSIONS).doc(missionId);
  const entitlement =
    options.action === "authorize"
      ? await resolveAgentEntitlement(db, userId)
      : null;
  let stoppedCycleId: string | null = null;

  const result = await db.runTransaction(async (transaction) => {
    stoppedCycleId = null;
    const snapshot = await transaction.get(reference);
    const data = snapshot.data();
    if (!snapshot.exists || !data) return null;

    const current = normalizeWorkMissionDocument(snapshot.id, data);
    if (current.user_id !== userId) return null;
    assertExpectedVersion(current, options.expectedVersion);

    if (options.action === "authorize") {
      await assertCoworkerActiveInTransaction(db, transaction, userId, current.coworker_id);
      if (entitlement) {
        await assertScheduleCapacity(transaction, db, {
          userId,
          mission: current,
          entitlement,
        });
      }
      if (
        options.acknowledgedModelCostLimitCents === undefined ||
        options.acknowledgedExternalSpendLimitCents === undefined
      ) {
        throw new WorkMissionValidationError(
          "Authorizing autopilot requires acknowledging the mission budget ceilings."
        );
      }
      const authorized = authorizeWorkMissionAutopilot(current, {
        expectedVersion: options.expectedVersion,
        acknowledgedModelCostLimitCents:
          options.acknowledgedModelCostLimitCents,
        acknowledgedExternalSpendLimitCents:
          options.acknowledgedExternalSpendLimitCents,
        acknowledgedFullAccess: options.acknowledgedFullAccess,
        now: options.now,
      });
      transaction.set(reference, persistedMission(authorized));
      return authorized;
    }

    const revocation = await readActiveCycleRevocation(db, transaction, current);
    const revoked = revokeWorkMissionAutopilot(current, {
      expectedVersion: options.expectedVersion,
      now: options.now,
    });
    transaction.set(reference, persistedMission(revoked));
    revokeActiveCycle(
      transaction,
      revocation,
      timestampIso(revoked.updated_at),
      "Cycle stopped because the user revoked autopilot."
    );
    if (revocation) stoppedCycleId = current.active_cycle_id;
    return revoked;
  });
  await releaseUnstartedCycleUsage(db, { userId, cycleId: stoppedCycleId });

  if (result) {
    emitMissionLog({
      event:
        options.action === "authorize"
          ? "mission.autopilot.authorized"
          : "mission.autopilot.revoked",
      level: options.action === "authorize" ? "warn" : "info",
      missionId: result.id,
      userId: result.user_id,
      tenantId: result.tenant_id,
      contractVersion: result.version,
      outcome: options.action,
      reason:
        options.action === "authorize"
          ? `Unattended running authorized with ${result.budget.model_cost_limit_cents} model cents and ${result.budget.external_spend_limit_cents} external spend cents.`
          : "Unattended running revoked by the mission owner.",
      at: timestampIso(result.updated_at),
    });
  }
  return result;
}

const MISSION_CHILD_COLLECTIONS = [
  COLLECTIONS.WORK_MISSION_CYCLES,
  COLLECTIONS.WORK_ACTION_REQUESTS,
  COLLECTIONS.WORK_ACTION_RECEIPTS,
  COLLECTIONS.WORK_MISSION_MEMORIES,
  COLLECTIONS.WORK_MISSION_PROCEDURES,
  COLLECTIONS.WORK_MISSION_BROWSER_SESSIONS,
  COLLECTIONS.WORK_AGENT_MESSAGES,
] as const;

const DELETE_BATCH_SIZE = 400;

/**
 * Permanently removes an owned mission and every record derived from it.
 *
 * Refuses while a worker still holds a live lease, because an in-flight cycle
 * would otherwise write cycle and receipt records back against a mission that
 * no longer exists. Cancel or pause the mission first, or wait for the lease to
 * expire.
 */
export async function deleteWorkMission(
  db: Firestore,
  userId: string,
  missionId: string,
  options: { now?: string; force?: boolean } = {}
) {
  if (!missionId || missionId.includes("/")) {
    throw new WorkMissionValidationError("A valid mission id is required.");
  }

  const now = options.now ? new Date(options.now) : new Date();
  if (!Number.isFinite(now.getTime())) {
    throw new WorkMissionValidationError("Mission delete timestamp is invalid.");
  }

  // Fence new claims before deleting derived records. A concurrent worker
  // claim makes this transaction retry and recheck the lease.
  const missionRef = db.collection(COLLECTIONS.WORK_MISSIONS).doc(missionId);
  const mission = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(missionRef);
    const data = snapshot.data();
    if (!snapshot.exists || !data) return null;
    const current = normalizeWorkMissionDocument(snapshot.id, data);
    if (current.user_id !== userId) return null;
    const leaseExpiresAt = current.lease_expires_at
      ? new Date(current.lease_expires_at)
      : null;
    const leaseIsLive =
      Boolean(current.lease_owner) &&
      Boolean(leaseExpiresAt) &&
      Number.isFinite(leaseExpiresAt!.getTime()) &&
      leaseExpiresAt!.getTime() > now.getTime();
    // `force` is the owner's Reset: it stops the work instead of waiting for
    // it, by revoking the lease so the in-flight cycle can no longer commit.
    if (leaseIsLive && options.force !== true) {
      throw new WorkMissionValidationError(
        "This mission is running right now. Pause or cancel it first, then delete it."
      );
    }
    const stopped =
      current.status === "completed" || current.status === "canceled"
        ? current
        : transitionWorkMission(current, "canceled", now.toISOString());
    const fenced = leaseIsLive
      ? { ...stopped, lease_owner: null, lease_expires_at: null }
      : stopped;
    transaction.set(missionRef, { ...persistedMission(fenced), deletion_pending: true });
    return fenced;
  });
  if (!mission) return null;

  let deletedRelated = 0;
  for (const [collectionName, missionField] of [
    ...MISSION_CHILD_COLLECTIONS.map((name) => [name, "mission_id"] as const),
    [COLLECTIONS.WORK_ARTIFACTS, "payload.mission_id"] as const,
  ]) {
    // Filter by both owner and mission before limiting. Otherwise an unrelated
    // owner's record with the same mission id can fill a page and leave this
    // owner's later records behind.
    for (;;) {
      const snapshot = await db
        .collection(collectionName)
        .where("user_id", "==", userId)
        .where(missionField, "==", missionId)
        .limit(DELETE_BATCH_SIZE)
        .get();

      if (snapshot.empty) break;

      const batch = db.batch();
      for (const document of snapshot.docs) {
        batch.delete(document.ref);
      }
      await batch.commit();
      deletedRelated += snapshot.size;
      if (snapshot.size < DELETE_BATCH_SIZE) break;
    }
  }

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(missionRef);
    const data = snapshot.data();
    if (!snapshot.exists || !data || data.user_id !== userId || data.deletion_pending !== true) {
      throw new WorkMissionValidationError("Mission deletion could not be completed. Retry.");
    }
    transaction.delete(missionRef);
  });

  return { missionId, deletedRelated };
}
