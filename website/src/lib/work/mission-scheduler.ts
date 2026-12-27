import { createHash } from "node:crypto";
import type { Firestore, Transaction } from "firebase-admin/firestore";

import { enqueueAgentEvent } from "@/lib/agent-events/store";
import {
  isContinuousMission,
  modelBudgetReached,
  remainingTotalActions,
  wakesOnItsOwn,
} from "./continuous/continuous-mode";
import { safeDocId } from "@/lib/firebase/doc-utils";
import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import {
  normalizePersistedMissionPlan,
  type WorkMissionPlan,
} from "./mission-plan";
import {
  getMissionCyclePlanDocumentId,
  getMissionPlanDocumentId,
} from "./mission-plan-store";
import { resolveMissionKillSwitch } from "./mission-kill-switch";
import { emitMissionLog } from "./mission-telemetry";
import {
  normalizeMissionCycle,
  type WorkMissionCycle,
} from "./mission-runtime-contracts";
import {
  describeMissionAutopilotBlock,
  normalizeWorkMissionDocument,
  transitionWorkMission,
  WorkMissionValidationError,
} from "./missions";
import { nextUtcMonthStart } from "./agent/agent-config";
import {
  resolveAgentEntitlement,
  type AgentEntitlement,
} from "./agent/agent-entitlement";
import { AgentLimitError } from "./agent/agent-errors";
import {
  cycleUsageKey,
  releaseUnstartedCycleUsage,
} from "./agent/agent-run-usage";
import { stageAgentUsageReservation } from "./agent/agent-usage-ledger";

const MISSION_LEASE_MINUTES = 5;

type MissionCycleTrigger = "manual" | "schedule" | "recovery";

type ClaimMissionCycleOptions = {
  trigger: MissionCycleTrigger;
  expectedUserId?: string;
  expectedVersion?: number;
  now?: string;
  /**
   * Set only by a caller that already resolved the kill switch for this exact
   * mission and timestamp. Never set it to skip the check.
   */
  killSwitchAlreadyChecked?: boolean;
};

function asIso(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) {
    throw new WorkMissionValidationError("Mission scheduler timestamp is invalid.");
  }
  return date.toISOString();
}

function persisted<T extends { id: string }>(record: T) {
  const { id: _id, ...document } = record;
  return document;
}

function isExpired(value: unknown, now: string) {
  return typeof value !== "string" || value <= now;
}

function userSlotIds(userId: string, slotCount: number) {
  const userDigest = createHash("sha256").update(userId, "utf8").digest("hex");
  return Array.from({ length: slotCount }, (_, index) =>
    `mission-user_${userDigest}_${index}`
  );
}

/**
 * When a refused scheduled claim should be looked at again. A monthly allowance
 * comes back at the next UTC month; a shared-budget or verification refusal is
 * retried soon, so work resumes as soon as the cause clears.
 */
function retryAfterRefusal(error: AgentLimitError, now: string) {
  const later = (minutes: number) =>
    new Date(new Date(now).getTime() + minutes * 60_000).toISOString();
  switch (error.code) {
    case "monthly_limit":
      return error.resetsAt ?? nextUtcMonthStart(now);
    case "platform_ceiling":
      return later(60);
    case "entitlement_unavailable":
      return later(15);
    default:
      return later(6 * 60);
  }
}

export function getMissionClaimBlockReason(
  mission: WorkMission,
  nowValue?: string,
  options: { ignoreSchedule?: boolean; requireIntervalSchedule?: boolean } = {}
) {
  const now = asIso(nowValue);
  if (mission.status !== "active" && mission.status !== "sleeping") {
    return `Mission status '${mission.status}' is not claimable.`;
  }
  const autopilotBlock = describeMissionAutopilotBlock(mission);
  if (autopilotBlock) return autopilotBlock;
  if (mission.approved_plan_version !== mission.version) {
    return mission.autonomy === "autopilot"
      ? "Autopilot has not been authorized for the current contract."
      : "The current contract has no approved plan.";
  }
  if (
    options.requireIntervalSchedule &&
    !wakesOnItsOwn(mission.schedule.mode)
  ) {
    return "The mission is configured for manual runs only.";
  }
  if (
    !options.ignoreSchedule &&
    (!mission.next_wake_at || mission.next_wake_at > now)
  ) {
    return "The mission is not due yet.";
  }
  if (mission.lease_owner && !isExpired(mission.lease_expires_at, now)) {
    return "The mission already has an active worker lease.";
  }
  if (
    mission.stop_conditions.deadline_at &&
    mission.stop_conditions.deadline_at <= now
  ) {
    return "The mission deadline has been reached.";
  }
  // A continuous mission has no lifetime cycle, action or runtime ceiling; it
  // runs until its owner stops it. Its model-spend ceiling still applies.
  if (!isContinuousMission(mission)) {
    if (mission.usage.cycles >= mission.budget.max_cycles) {
      return "The mission cycle budget is exhausted.";
    }
    if (mission.usage.actions >= mission.budget.max_total_actions) {
      return "The mission action budget is exhausted.";
    }
  }
  if (modelBudgetReached(mission.usage, mission.budget)) {
    return "The mission model budget is exhausted.";
  }
  if (
    !isContinuousMission(mission) &&
    mission.usage.runtime_minutes >= mission.budget.max_runtime_minutes
  ) {
    return "The mission runtime budget is exhausted.";
  }
  return null;
}

function assertApprovedPlan(plan: WorkMissionPlan, mission: WorkMission) {
  if (
    plan.user_id !== mission.user_id ||
    plan.tenant_id !== mission.tenant_id ||
    plan.mission_id !== mission.id ||
    plan.contract_version !== mission.version ||
    plan.status !== "approved"
  ) {
    throw new WorkMissionValidationError(
      "The current mission plan is missing, stale, or not approved."
    );
  }
}

export async function claimMissionCycle(
  db: Firestore,
  missionId: string,
  options: ClaimMissionCycleOptions
) {
  const now = asIso(options.now);
  const cycleId = safeDocId(
    missionId,
    "cycle",
    crypto.randomUUID()
  ).slice(0, 240);
  const workerId = safeDocId("mission-worker", cycleId).slice(0, 240);
  const leaseExpiresAt = new Date(
    new Date(now).getTime() + MISSION_LEASE_MINUTES * 60 * 1000
  ).toISOString();
  const missionRef = db.collection(COLLECTIONS.WORK_MISSIONS).doc(missionId);
  const cycleRef = db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .doc(cycleId);

  // An operator halt is resolved before the claim transaction so a stopped
  // mission never takes a lease. The transaction below still re-validates every
  // other precondition, and the runtime checks the switch again before it acts.
  const preflight = await missionRef.get();
  const preflightData = preflight.data();
  if (!preflight.exists || !preflightData) return null;
  const preflightMission = normalizeWorkMissionDocument(
    preflight.id,
    preflightData
  );
  if (
    options.expectedUserId &&
    preflightMission.user_id !== options.expectedUserId
  ) {
    return null;
  }
  if (!options.killSwitchAlreadyChecked) {
    const halt = await resolveMissionKillSwitch(
      db,
      {
        userId: preflightMission.user_id,
        tenantId: preflightMission.tenant_id,
        missionId: preflightMission.id,
        providerIds: preflightMission.capability_scope.mcp_server_ids,
      },
      now
    );
    if (halt.blocked) {
      emitMissionLog({
        event: "mission.killswitch.blocked",
        missionId: preflightMission.id,
        userId: preflightMission.user_id,
        tenantId: preflightMission.tenant_id,
        contractVersion: preflightMission.version,
        outcome: "claim_refused",
        reason: halt.reason,
        at: now,
      });
      return null;
    }
  }
  // Who pays for this run, and how many tasks may run at once, is decided from
  // the account's server-side entitlement, never from anything the caller sent.
  const entitlement = await resolveAgentEntitlement(
    db,
    preflightMission.user_id
  );

  // A refusal is reported out of the transaction rather than thrown from it, so
  // the parked-schedule write it makes still commits. Reset on every attempt.
  const outcome: { refused: AgentLimitError | null } = { refused: null };
  const result = await db.runTransaction(async (transaction) => {
    outcome.refused = null;
    const missionSnapshot = await transaction.get(missionRef);
    const missionData = missionSnapshot.data();
    if (!missionSnapshot.exists || !missionData) return null;
    const mission = normalizeWorkMissionDocument(
      missionSnapshot.id,
      missionData
    );
    if (options.expectedUserId && mission.user_id !== options.expectedUserId) {
      return null;
    }
    if (
      options.expectedVersion !== undefined &&
      mission.version !== options.expectedVersion
    ) {
      throw new WorkMissionValidationError(
        `Mission version conflict: expected ${options.expectedVersion}, current ${mission.version}.`
      );
    }
    const blockReason = getMissionClaimBlockReason(mission, now, {
      ignoreSchedule: options.trigger === "manual",
      requireIntervalSchedule: options.trigger === "schedule",
    });
    if (blockReason) {
      if (
        options.trigger === "schedule" &&
        mission.schedule.mode === "manual" &&
        mission.next_wake_at
      ) {
        transaction.set(
          missionRef,
          { next_wake_at: null, updated_at: now },
          { merge: true }
        );
      }
      return null;
    }

    // Autopilot plans per cycle instead of reusing one reviewed plan, so there
    // is nothing to read here yet. The document id is still fixed up front so
    // the cycle record points at the plan the runtime is about to write.
    const autopilot = mission.autonomy === "autopilot";
    let planId = getMissionCyclePlanDocumentId(cycleId);
    let plannedActionIds: string[] | null = null;
    let plan: WorkMissionPlan | null = null;
    if (!autopilot) {
      const planRef = db
        .collection(COLLECTIONS.WORK_MISSION_CYCLES)
        .doc(getMissionPlanDocumentId(mission.id, mission.version));
      const planSnapshot = await transaction.get(planRef);
      const planData = planSnapshot.data();
      if (!planSnapshot.exists || !planData) {
        throw new WorkMissionValidationError("The approved mission plan was not found.");
      }
      plan = normalizePersistedMissionPlan(planSnapshot.id, planData);
      assertApprovedPlan(plan, mission);
      planId = plan.id;
      plannedActionIds = plan.actions.map((action) => action.id);
    }

    const slotRefs = userSlotIds(
      mission.user_id,
      Math.max(1, entitlement.concurrentTasks)
    ).map((slotId) =>
      db.collection(COLLECTIONS.WORK_SCHEDULER_LEASES).doc(slotId)
    );
    const slotSnapshots = await Promise.all(
      slotRefs.map((reference) => transaction.get(reference))
    );
    const availableSlotIndex = slotSnapshots.findIndex((snapshot) => {
      if (!snapshot.exists) return true;
      const data = snapshot.data();
      return data?.status === "released" || isExpired(data?.expires_at, now);
    });
    if (availableSlotIndex < 0) return null;
    const userSlotRef = slotRefs[availableSlotIndex];

    const remainingActions = remainingTotalActions(mission);
    const cycleActionLimit = Math.min(
      mission.budget.max_actions_per_cycle,
      remainingActions
    );
    if (cycleActionLimit === 0) return null;
    // An autopilot cycle starts empty and is filled by the runtime once its
    // plan exists; the same ceiling is applied there.
    const actionIds = plannedActionIds
      ? plannedActionIds.slice(0, cycleActionLimit)
      : [];
    if (!autopilot && actionIds.length === 0) return null;

    // Everything that can refuse the claim has been checked; what remains is to
    // pay for it. The reservation joins this transaction, so a run is charged
    // if and only if its lease and cycle are written.
    const refusal = await stageClaimUsage(transaction, db, {
      mission,
      cycleId,
      entitlement,
      now,
    });
    if (refusal.error) {
      // A scheduled wake that cannot be paid for parks until the cause can
      // clear and says why. A manual run only reports it; the schedule stays.
      if (options.trigger !== "manual") {
        transaction.set(
          missionRef,
          {
            next_wake_at: retryAfterRefusal(refusal.error, now),
            last_error: refusal.error.message.slice(0, 1_000),
            updated_at: now,
          },
          { merge: true }
        );
      }
      outcome.refused = refusal.error;
      return null;
    }

    const runningMission: WorkMission = {
      ...transitionWorkMission(mission, "running", now),
      usage: { ...mission.usage, cycles: mission.usage.cycles + 1 },
      next_wake_at: null,
      active_cycle_id: cycleId,
      lease_owner: workerId,
      lease_expires_at: leaseExpiresAt,
    };
    const cycle = normalizeMissionCycle(cycleId, {
      user_id: mission.user_id,
      tenant_id: mission.tenant_id,
      mission_id: mission.id,
      contract_version: mission.version,
      plan_id: planId,
      cycle_type: "execution",
      trigger: options.trigger,
      worker_id: workerId,
      user_slot_id: userSlotRef.id,
      status: "queued",
      action_ids: actionIds,
      receipt_ids: [],
      artifact_id: null,
      approval_request_id: null,
      summary: null,
      error: null,
      lease_expires_at: leaseExpiresAt,
      agent_event_id: null,
      created_at: now,
      updated_at: now,
      started_at: null,
      finished_at: null,
    });

    transaction.set(userSlotRef, {
      owner_id: workerId,
      user_id: mission.user_id,
      mission_id: mission.id,
      cycle_id: cycle.id,
      status: "active",
      expires_at: leaseExpiresAt,
      created_at: now,
      updated_at: now,
    });
    transaction.set(missionRef, persisted(runningMission));
    transaction.set(cycleRef, persisted(cycle));
    refusal.apply();
    return { mission: runningMission, plan, cycle };
  });

  if (outcome.refused) {
    emitMissionLog({
      event: "mission.usage.refused",
      missionId,
      userId: preflightMission.user_id,
      tenantId: preflightMission.tenant_id,
      contractVersion: preflightMission.version,
      outcome: outcome.refused.code,
      reason: outcome.refused.message,
      at: now,
    });
    // Only a person pressing "Run" is told directly. A scheduled wake has
    // already recorded the reason on the mission and simply did not run.
    if (options.trigger === "manual") throw outcome.refused;
    return null;
  }
  return result;
}

/**
 * Charges the run to the owner's sponsored allowance and the platform ceiling,
 * or refuses it. Accounts that pay their own way are not metered here.
 */
async function stageClaimUsage(
  transaction: Transaction,
  db: Firestore,
  input: {
    mission: WorkMission;
    cycleId: string;
    entitlement: AgentEntitlement;
    now: string;
  }
): Promise<{ error: AgentLimitError | null; apply: () => void }> {
  const { entitlement } = input;
  if (entitlement.tier === "none") {
    return {
      error: new AgentLimitError(
        entitlement.code ?? "entitlement_unavailable",
        entitlement.reason ?? "Agent work is not available for this account."
      ),
      apply: () => undefined,
    };
  }
  if (!entitlement.sponsored) return { error: null, apply: () => undefined };

  const staged = await stageAgentUsageReservation(transaction, db, {
    userId: input.mission.user_id,
    key: cycleUsageKey(input.cycleId),
    kind: "background_run",
    units: 1,
    allowance: entitlement.allowance,
    subject: { kind: "cycle", id: input.cycleId },
    now: input.now,
  });
  if (staged.outcome.status === "denied") {
    return { error: staged.outcome.error, apply: () => undefined };
  }
  return { error: null, apply: staged.apply };
}

async function releaseFailedClaim(
  db: Firestore,
  claim: { mission: WorkMission; cycle: WorkMissionCycle },
  message: string
) {
  const now = asIso();
  const missionRef = db
    .collection(COLLECTIONS.WORK_MISSIONS)
    .doc(claim.mission.id);
  const cycleRef = db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .doc(claim.cycle.id);
  const slotRef = db
    .collection(COLLECTIONS.WORK_SCHEDULER_LEASES)
    .doc(claim.cycle.user_slot_id);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(missionRef);
    const data = snapshot.data();
    if (snapshot.exists && data) {
      const current = normalizeWorkMissionDocument(snapshot.id, data);
      if (current.lease_owner === claim.cycle.worker_id) {
        const active = {
          ...transitionWorkMission(current, "active", now),
          usage: {
            ...current.usage,
            cycles: Math.max(0, current.usage.cycles - 1),
          },
          next_wake_at:
            wakesOnItsOwn(current.schedule.mode) ? now : null,
          active_cycle_id: null,
          lease_owner: null,
          lease_expires_at: null,
        };
        transaction.set(missionRef, persisted(active));
      }
    }
    transaction.set(
      cycleRef,
      {
        status: "failed",
        error: message.slice(0, 1_000),
        updated_at: now,
        finished_at: now,
      },
      { merge: true }
    );
    transaction.set(
      slotRef,
      { status: "released", expires_at: now, updated_at: now },
      { merge: true }
    );
  });
  // The provider was never reached, so the run is not spent.
  await releaseUnstartedCycleUsage(db, {
    userId: claim.mission.user_id,
    cycleId: claim.cycle.id,
    now,
  });
}

async function queueClaimedCycle(
  db: Firestore,
  claim: { mission: WorkMission; cycle: WorkMissionCycle }
) {
  try {
    const event = await enqueueAgentEvent(db, {
      userId: claim.mission.user_id,
      type: "mission_cycle",
      source: claim.cycle.trigger === "manual" ? "user_request" : "schedule",
      payload: {
        missionId: claim.mission.id,
        cycleId: claim.cycle.id,
        workerId: claim.cycle.worker_id,
        contractVersion: claim.mission.version,
      },
      dedupeKey: `mission-cycle:${claim.cycle.id}`,
      priority: claim.cycle.trigger === "manual" ? 3 : 6,
      maxAttempts: 3,
    });
    await db
      .collection(COLLECTIONS.WORK_MISSION_CYCLES)
      .doc(claim.cycle.id)
      .set(
        { agent_event_id: event.eventId, updated_at: asIso() },
        { merge: true }
      );
    return event;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to queue mission cycle.";
    await releaseFailedClaim(db, claim, message);
    throw error;
  }
}

export async function recoverExpiredMissionCycle(
  db: Firestore,
  missionId: string,
  options: { now?: string } = {}
) {
  const now = asIso(options.now);
  const missionRef = db.collection(COLLECTIONS.WORK_MISSIONS).doc(missionId);

  return db.runTransaction(async (transaction) => {
    const missionSnapshot = await transaction.get(missionRef);
    const missionData = missionSnapshot.data();
    if (!missionSnapshot.exists || !missionData) return null;
    const mission = normalizeWorkMissionDocument(
      missionSnapshot.id,
      missionData
    );
    // A mission parked on external work carries the same lease, so an expired
    // lease there means a dispatched device or browser action never reported a
    // terminal result.
    const recoverableStatus =
      mission.status === "running" || mission.status === "waiting_external";
    if (
      !recoverableStatus ||
      !mission.lease_expires_at ||
      mission.lease_expires_at > now
    ) {
      return null;
    }
    const abandonedExternal = mission.status === "waiting_external";

    const cycleRef = mission.active_cycle_id
      ? db
          .collection(COLLECTIONS.WORK_MISSION_CYCLES)
          .doc(mission.active_cycle_id)
      : null;
    const cycleSnapshot = cycleRef
      ? await transaction.get(cycleRef)
      : null;
    const cycleData = cycleSnapshot?.data();
    const cycle =
      cycleSnapshot?.exists && cycleData
        ? normalizeMissionCycle(cycleSnapshot.id, cycleData)
        : null;
    const nextFailures = mission.consecutive_failures + 1;
    // The real-world outcome of an abandoned external action is unknown — the
    // device may well have performed it — so the mission pauses for the owner
    // instead of resuming and risking a duplicate side effect. `waiting_external`
    // cannot transition to `active` for the same reason.
    // A continuous worker is not parked by a streak of expired leases either:
    // it only stops when a dispatched external action is left unresolved.
    const targetStatus =
      abandonedExternal ||
      (!isContinuousMission(mission) &&
        nextFailures >= mission.stop_conditions.max_consecutive_failures)
        ? "paused"
        : "active";
    const recoveredMission: WorkMission = {
      ...transitionWorkMission(mission, targetStatus, now),
      active_cycle_id: null,
      lease_owner: null,
      lease_expires_at: null,
      next_wake_at:
        targetStatus === "active" && wakesOnItsOwn(mission.schedule.mode)
          ? now
          : null,
      consecutive_failures: nextFailures,
      last_error: abandonedExternal
        ? "Mission paused: an external action was dispatched but never reported a result. Confirm whether it ran before resuming."
        : targetStatus === "paused"
          ? "Mission paused after repeated expired worker leases."
          : "Recovered an expired mission worker lease.",
    };
    transaction.set(missionRef, persisted(recoveredMission));

    let failedCycle: WorkMissionCycle | null = null;
    if (cycle && !terminalCycleStatus(cycle.status) && cycleRef) {
      failedCycle = {
        ...cycle,
        status: "failed",
        summary: "The worker lease expired before the cycle reached a terminal state.",
        error: "Worker lease expired.",
        updated_at: now,
        finished_at: now,
      };
      transaction.set(cycleRef, persisted(failedCycle));
      transaction.set(
        db
          .collection(COLLECTIONS.WORK_SCHEDULER_LEASES)
          .doc(cycle.user_slot_id),
        { status: "released", expires_at: now, updated_at: now },
        { merge: true }
      );
    }
    return { mission: recoveredMission, cycle: failedCycle };
  });
}

function terminalCycleStatus(status: WorkMissionCycle["status"]) {
  return status === "completed" || status === "failed" || status === "skipped";
}

export async function recoverExpiredMissionCycles(
  db: Firestore,
  options: { limit?: number; now?: Date } = {}
) {
  const now = options.now ?? new Date();
  const nowText = asIso(now.toISOString());
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 10), 1), 50);
  // Missions parked on external work hold a lease too, and were previously
  // invisible to this sweep, so an offline device stranded them indefinitely.
  const snapshots = await Promise.all(
    (["running", "waiting_external"] as const).map((status) =>
      db
        .collection(COLLECTIONS.WORK_MISSIONS)
        .where("status", "==", status)
        .where("lease_expires_at", "<=", nowText)
        .orderBy("lease_expires_at", "asc")
        .limit(limit)
        .get()
    )
  );
  const documents = snapshots
    .flatMap((snapshot) => snapshot.docs)
    .slice(0, limit);
  let recovered = 0;
  let skipped = 0;
  let failed = 0;
  for (const document of documents) {
    try {
      const result = await recoverExpiredMissionCycle(db, document.id, {
        now: nowText,
      });
      if (result) recovered += 1;
      else skipped += 1;
    } catch {
      failed += 1;
    }
  }
  return { scanned: documents.length, recovered, skipped, failed };
}

export async function scanDueMissionCycles(
  db: Firestore,
  options: { limit?: number; now?: Date } = {}
) {
  const now = options.now ?? new Date();
  const nowText = asIso(now.toISOString());
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 10), 1), 50);
  const perStatusLimit = Math.min(limit * 2, 100);
  const snapshots = await Promise.all(
    (["active", "sleeping"] as const).map((status) =>
      db
        .collection(COLLECTIONS.WORK_MISSIONS)
        .where("status", "==", status)
        .where("next_wake_at", "<=", nowText)
        .orderBy("next_wake_at", "asc")
        .limit(perStatusLimit)
        .get()
    )
  );
  const candidates = Array.from(
    new Map(
      snapshots
        .flatMap((snapshot) => snapshot.docs)
        .map((document) => [
          document.id,
          normalizeWorkMissionDocument(document.id, document.data()),
        ])
    ).values()
  )
    .sort((left, right) =>
      String(left.next_wake_at).localeCompare(String(right.next_wake_at))
    )
    .slice(0, limit);

  let claimed = 0;
  let queued = 0;
  let skipped = 0;
  let failed = 0;
  for (const mission of candidates) {
    try {
      const result = await claimMissionCycle(db, mission.id, {
        trigger: "schedule",
        now: nowText,
      });
      if (!result) {
        skipped += 1;
        continue;
      }
      claimed += 1;
      await queueClaimedCycle(db, result);
      queued += 1;
    } catch {
      failed += 1;
    }
  }

  return { scanned: candidates.length, claimed, queued, skipped, failed };
}

export async function queueManualMissionCycle(
  db: Firestore,
  userId: string,
  missionId: string,
  expectedVersion: number,
  now?: string
) {
  const claim = await claimMissionCycle(db, missionId, {
    trigger: "manual",
    expectedUserId: userId,
    expectedVersion,
    now,
  });
  if (!claim) return null;
  const event = await queueClaimedCycle(db, claim);
  return { ...claim, event };
}
