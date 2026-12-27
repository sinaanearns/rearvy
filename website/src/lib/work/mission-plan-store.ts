import type { Firestore } from "firebase-admin/firestore";

import { safeDocId } from "@/lib/firebase/doc-utils";
import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { wakesOnItsOwn } from "./continuous/continuous-mode";
import { loadMissionContext, type MissionContext } from "./mission-context";
import {
  normalizePersistedMissionPlan,
  type WorkMissionPlan,
} from "./mission-plan";
import {
  describeMissionAutopilotBlock,
  isMissionAutopilotAuthorized,
  normalizeWorkMissionDocument,
  transitionWorkMission,
  WorkMissionValidationError,
} from "./missions";
import {
  assertAgentMayStartWork,
  resolveAgentEntitlement,
  type AgentEntitlement,
} from "./agent/agent-entitlement";
import { planUsageKey } from "./agent/agent-run-usage";
import { assertScheduleCapacity } from "./agent/agent-schedule-capacity";
import {
  settleAgentUsage,
  stageAgentUsageReservation,
} from "./agent/agent-usage-ledger";

export type MissionPlanGenerator = (
  mission: WorkMission,
  context: MissionContext,
  options: {
    planId: string;
    now?: string;
    db: Firestore;
    isDesktopApp?: boolean;
  }
) => Promise<WorkMissionPlan>;

type CreateMissionPlanOptions = {
  expectedVersion: number;
  now?: string;
  isDesktopApp?: boolean;
  generate?: MissionPlanGenerator;
};

type ReviewMissionPlanInput = {
  action: "approve" | "reject";
  planId: string;
  expectedVersion: number;
  now?: string;
};

function nowIso(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) {
    throw new WorkMissionValidationError("Mission plan timestamp is invalid.");
  }
  return date.toISOString();
}

function persisted<T extends { id: string }>(record: T) {
  const { id: _id, ...document } = record;
  return document;
}

export function getMissionPlanDocumentId(missionId: string, version: number) {
  return safeDocId(missionId, "plan", version).slice(0, 240);
}

/**
 * Autopilot plans are per cycle, not per contract version.
 *
 * A supervised mission reuses one approved plan because a human read it. An
 * autopilot mission cannot: replaying the same approved actions would hit the
 * idempotent receipts from last cycle, do nothing, and trip the no-progress
 * guard. Deriving the id from the cycle gives every wake-up a fresh plan while
 * keeping the document address deterministic, so a retried cycle rebuilds the
 * same plan slot instead of leaking a new one.
 */
export function getMissionCyclePlanDocumentId(cycleId: string) {
  return safeDocId("autopilot-plan", cycleId).slice(0, 240);
}

/**
 * Generates and self-approves one cycle's plan for an authorized autopilot
 * mission.
 *
 * The approval is recorded against the owner who granted autopilot, because
 * that grant is what authorizes these actions. Everything the planner produces
 * still passes the same contract validation a reviewed plan does - scope, risk
 * registry, destinations, and remaining budget - so "no questions asked"
 * removes the prompt, not the checks.
 */
export async function createAutopilotCyclePlan(
  db: Firestore,
  mission: WorkMission,
  options: {
    cycleId: string;
    now?: string;
    isDesktopApp?: boolean;
    generate?: MissionPlanGenerator;
  }
): Promise<WorkMissionPlan> {
  const block = describeMissionAutopilotBlock(mission);
  if (block || !isMissionAutopilotAuthorized(mission)) {
    throw new WorkMissionValidationError(
      block ?? "Autopilot is not authorized for this mission."
    );
  }

  const planId = getMissionCyclePlanDocumentId(options.cycleId);
  const now = nowIso(options.now);
  const planRef = db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc(planId);

  // A retry of the same cycle reuses the plan it already generated rather than
  // paying a second planning call and drifting to a different action set.
  const existingSnapshot = await planRef.get();
  const existing = parseExistingPlan(existingSnapshot.id, existingSnapshot.data());
  if (
    existing &&
    existing.status === "approved" &&
    existing.mission_id === mission.id &&
    existing.user_id === mission.user_id &&
    existing.contract_version === mission.version
  ) {
    return existing;
  }

  const context = await loadMissionContext(db, mission);
  const generator =
    options.generate ??
    (await import("./mission-planner")).generateMissionPlanProposal;
  const generated = await generator(mission, context, {
    planId,
    now,
    db,
    isDesktopApp: options.isDesktopApp,
  });

  const proposal = normalizePersistedMissionPlan(generated.id, generated);
  if (
    proposal.id !== planId ||
    proposal.user_id !== mission.user_id ||
    proposal.tenant_id !== mission.tenant_id ||
    proposal.mission_id !== mission.id ||
    proposal.contract_version !== mission.version
  ) {
    throw new WorkMissionValidationError(
      "Generated autopilot plan identity does not match the mission contract."
    );
  }

  const approved: WorkMissionPlan = {
    ...proposal,
    status: "approved",
    approved_at: now,
    approved_by_user_id: mission.autopilot_authorization?.granted_by_user_id ?? null,
    updated_at: now,
  };
  await planRef.set(persisted(approved));
  return approved;
}

function assertVersion(mission: WorkMission, expectedVersion: number) {
  if (mission.version !== expectedVersion) {
    throw new WorkMissionValidationError(
      `Mission version conflict: expected ${expectedVersion}, current ${mission.version}.`
    );
  }
}

function parseExistingPlan(id: string, data: Record<string, unknown> | undefined) {
  if (!data) return null;
  try {
    return normalizePersistedMissionPlan(id, data);
  } catch {
    return null;
  }
}

export async function getCurrentMissionPlan(
  db: Firestore,
  userId: string,
  missionId: string,
  contractVersion: number
) {
  const id = getMissionPlanDocumentId(missionId, contractVersion);
  const snapshot = await db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .doc(id)
    .get();
  const plan = parseExistingPlan(snapshot.id, snapshot.data());
  return plan &&
    plan.user_id === userId &&
    plan.mission_id === missionId &&
    plan.contract_version === contractVersion
    ? plan
    : null;
}

export async function listCurrentMissionPlans(
  db: Firestore,
  userId: string,
  missions: WorkMission[]
) {
  if (missions.length === 0) return [];
  const versionByMissionId = new Map(
    missions.map((mission) => [mission.id, mission.version])
  );
  const uniqueDocIds = Array.from(
    new Set(
      missions.map((mission) =>
        getMissionPlanDocumentId(mission.id, mission.version)
      )
    )
  );
  const references = uniqueDocIds.map((id) =>
    db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc(id)
  );
  try {
    const snapshots = await db.getAll(...references);
    return snapshots.flatMap((snapshot) => {
      const plan = parseExistingPlan(snapshot.id, snapshot.data());
      return plan &&
        plan.user_id === userId &&
        plan.contract_version ===
          versionByMissionId.get(plan.mission_id)
        ? [plan]
        : [];
    });
  } catch {
    return [];
  }
}

export async function createMissionPlanProposal(
  db: Firestore,
  userId: string,
  missionId: string,
  options: CreateMissionPlanOptions
) {
  const missionRef = db.collection(COLLECTIONS.WORK_MISSIONS).doc(missionId);
  const planId = getMissionPlanDocumentId(missionId, options.expectedVersion);
  const planRef = db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .doc(planId);
  const now = nowIso(options.now);
  const claimId = crypto.randomUUID();
  const entitlement = await resolveAgentEntitlement(db, userId);
  const usageKey = planUsageKey(planId, claimId);
  const leaseExpiresAt = new Date(
    new Date(now).getTime() + 2 * 60 * 1000
  ).toISOString();

  const claimed = await db.runTransaction(async (transaction) => {
    const [missionSnapshot, planSnapshot] = await Promise.all([
      transaction.get(missionRef),
      transaction.get(planRef),
    ]);
    const missionData = missionSnapshot.data();
    if (!missionSnapshot.exists || !missionData) return null;
    const mission = normalizeWorkMissionDocument(
      missionSnapshot.id,
      missionData
    );
    if (mission.user_id !== userId) return null;
    assertVersion(mission, options.expectedVersion);

    const existing = parseExistingPlan(planSnapshot.id, planSnapshot.data());
    if (
      existing &&
      existing.user_id === userId &&
      existing.contract_version === mission.version &&
      (existing.status === "awaiting_approval" ||
        existing.status === "approved")
    ) {
      return { mission, existing } as const;
    }
    const rawPlan = planSnapshot.data();
    const activeLease =
      rawPlan?.status === "generating" &&
      typeof rawPlan.generation_lease_expires_at === "string" &&
      rawPlan.generation_lease_expires_at > now;
    if (activeLease) {
      throw new WorkMissionValidationError(
        "A plan is already being generated for this mission."
      );
    }
    if (mission.status !== "draft") {
      throw new WorkMissionValidationError(
        `A plan cannot be generated while the mission is '${mission.status}'.`
      );
    }

    // Drafting a plan is model work paid for by the platform, so it draws on the
    // same monthly allowance and shared ceiling as a task run. Nothing is
    // written when the reservation is refused.
    assertAgentMayStartWork(entitlement);
    const reservation = entitlement.sponsored
      ? await stageAgentUsageReservation(transaction, db, {
          userId,
          key: usageKey,
          kind: "background_run",
          units: 1,
          allowance: entitlement.allowance,
          subject: { kind: "plan", id: planId },
          now,
        })
      : null;
    if (reservation?.outcome.status === "denied") {
      throw reservation.outcome.error;
    }

    transaction.set(planRef, {
      user_id: mission.user_id,
      tenant_id: mission.tenant_id,
      mission_id: mission.id,
      contract_version: mission.version,
      cycle_type: "plan_proposal",
      status: "generating",
      generation_claim_id: claimId,
      generation_lease_expires_at: leaseExpiresAt,
      error: null,
      created_at: now,
      updated_at: now,
    });
    reservation?.apply();
    return {
      mission,
      existing: null,
      sponsored: entitlement.sponsored,
    } as const;
  });

  if (!claimed) return null;
  if (claimed.existing) {
    return { mission: claimed.mission, plan: claimed.existing };
  }

  // Refunded only while the provider has not been reached; any failure after
  // that point still cost the platform something.
  let providerReached = false;
  const settlePlanUsage = async (outcome: "commit" | "release") => {
    if (!claimed.sponsored) return;
    try {
      await settleAgentUsage(db, {
        userId,
        key: usageKey,
        outcome,
        now: nowIso(),
      });
    } catch {
      // The periodic sweep settles it; an unsettled charge only over-counts.
    }
  };

  try {
    const context = await loadMissionContext(db, claimed.mission);
    const generator =
      options.generate ??
      (await import("./mission-planner")).generateMissionPlanProposal;
    providerReached = true;
    const generated = await generator(
      claimed.mission,
      context,
      { planId, now, db, isDesktopApp: options.isDesktopApp }
    );
    const plan = normalizePersistedMissionPlan(generated.id, generated);
    if (
      plan.id !== planId ||
      plan.user_id !== userId ||
      plan.tenant_id !== claimed.mission.tenant_id ||
      plan.mission_id !== missionId ||
      plan.contract_version !== claimed.mission.version
    ) {
      throw new WorkMissionValidationError(
        "Generated plan identity does not match the mission contract."
      );
    }

    const saved = await db.runTransaction(async (transaction) => {
      const [missionSnapshot, claimSnapshot] = await Promise.all([
        transaction.get(missionRef),
        transaction.get(planRef),
      ]);
      const missionData = missionSnapshot.data();
      const claimData = claimSnapshot.data();
      if (!missionSnapshot.exists || !missionData) return null;
      const current = normalizeWorkMissionDocument(
        missionSnapshot.id,
        missionData
      );
      if (current.user_id !== userId) return null;
      assertVersion(current, options.expectedVersion);
      if (
        !claimSnapshot.exists ||
        claimData?.generation_claim_id !== claimId ||
        claimData?.status !== "generating"
      ) {
        throw new WorkMissionValidationError(
          "The plan generation lease is no longer current."
        );
      }
      if (current.status !== "draft") {
        throw new WorkMissionValidationError(
          "The mission changed before its plan could be saved."
        );
      }

      const updatedMission = transitionWorkMission(
        current,
        "awaiting_plan_approval",
        now
      );
      transaction.set(planRef, persisted(plan));
      transaction.set(missionRef, persisted(updatedMission));
      return { mission: updatedMission, plan };
    });
    await settlePlanUsage("commit");
    return saved;
  } catch (error) {
    await settlePlanUsage(providerReached ? "commit" : "release");
    const message =
      error instanceof WorkMissionValidationError
        ? error.message.slice(0, 500)
        : "Plan generation failed.";
    try {
      await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(planRef);
        const data = snapshot.data();
        if (
          snapshot.exists &&
          data?.generation_claim_id === claimId &&
          data?.status === "generating"
        ) {
          transaction.set(
            planRef,
            {
              status: "failed",
              generation_lease_expires_at: null,
              error: message,
              updated_at: nowIso(),
            },
            { merge: true }
          );
        }
      });
    } catch {
      // Preserve the original planning failure when cleanup cannot be recorded.
    }
    throw error;
  }
}

export async function reviewMissionPlan(
  db: Firestore,
  userId: string,
  missionId: string,
  input: ReviewMissionPlanInput
) {
  // Approving a plan wakes a schedule, so a sponsored account's active-schedule
  // allowance is checked inside the transaction that activates it.
  const entitlement: AgentEntitlement | null =
    input.action === "approve"
      ? await resolveAgentEntitlement(db, userId)
      : null;
  const missionRef = db.collection(COLLECTIONS.WORK_MISSIONS).doc(missionId);
  const expectedPlanId = getMissionPlanDocumentId(
    missionId,
    input.expectedVersion
  );
  if (input.planId !== expectedPlanId) {
    throw new WorkMissionValidationError(
      "The plan does not match the current mission contract."
    );
  }
  const planRef = db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .doc(input.planId);
  const now = nowIso(input.now);

  return db.runTransaction(async (transaction) => {
    const [missionSnapshot, planSnapshot] = await Promise.all([
      transaction.get(missionRef),
      transaction.get(planRef),
    ]);
    const missionData = missionSnapshot.data();
    const planData = planSnapshot.data();
    if (!missionSnapshot.exists || !missionData || !planSnapshot.exists || !planData) {
      return null;
    }
    const mission = normalizeWorkMissionDocument(
      missionSnapshot.id,
      missionData
    );
    const plan = normalizePersistedMissionPlan(planSnapshot.id, planData);
    if (mission.user_id !== userId || plan.user_id !== userId) return null;
    assertVersion(mission, input.expectedVersion);
    if (
      plan.mission_id !== mission.id ||
      plan.contract_version !== mission.version
    ) {
      throw new WorkMissionValidationError(
        "The plan is stale for the current mission contract."
      );
    }

    if (
      input.action === "approve" &&
      plan.status === "approved" &&
      mission.approved_plan_version === mission.version
    ) {
      return { mission, plan };
    }
    if (
      mission.status !== "awaiting_plan_approval" ||
      plan.status !== "awaiting_approval"
    ) {
      throw new WorkMissionValidationError(
        "This mission plan is no longer awaiting review."
      );
    }

    if (input.action === "reject") {
      const rejectedPlan: WorkMissionPlan = {
        ...plan,
        status: "rejected",
        rejected_at: now,
        updated_at: now,
      };
      const draftMission = transitionWorkMission(mission, "draft", now);
      transaction.set(planRef, persisted(rejectedPlan));
      transaction.set(missionRef, persisted(draftMission));
      return { mission: draftMission, plan: rejectedPlan };
    }

    if (entitlement) {
      await assertScheduleCapacity(transaction, db, {
        userId,
        mission,
        entitlement,
      });
    }

    const approvedPlan: WorkMissionPlan = {
      ...plan,
      status: "approved",
      approved_at: now,
      approved_by_user_id: userId,
      updated_at: now,
    };
    const activeMission = {
      ...transitionWorkMission(
        { ...mission, approved_plan_version: mission.version },
        "active",
        now
      ),
      next_wake_at: wakesOnItsOwn(mission.schedule.mode) ? now : null,
    };
    transaction.set(planRef, persisted(approvedPlan));
    transaction.set(missionRef, persisted(activeMission));
    return { mission: activeMission, plan: approvedPlan };
  });
}
