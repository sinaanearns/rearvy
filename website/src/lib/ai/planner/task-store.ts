import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import type { OrchestratorTask, OrchestratorTaskStatus, OrchestratorPlan, OrchestratorStep } from "./types";
import { createServerLogger } from "@/lib/server-logger";
import { createHash, randomUUID } from "node:crypto";
import {
  DEFAULT_NATIVE_EXECUTION_LEASE_MS,
  classifyExpiredNativeExecution,
  isNativeLeaseLive,
} from "./native-execution-state";
import type {
  ResearchSourceRecord,
  ResearchSourceRecordDraft,
} from "../execution/research-ledger";
import type {
  ResearchClaimDraft,
  ResearchClaimRecord,
} from "../execution/research-claims";

const log = createServerLogger("Planner:TaskStore");

export class NativeExecutionLeaseLostError extends Error {
  readonly code = "NATIVE_EXECUTION_LEASE_LOST";

  constructor(taskId: string) {
    super(`Native execution lease was lost for task ${taskId}.`);
    this.name = "NativeExecutionLeaseLostError";
  }
}

function createLease(owner: string, now: Date, leaseTtlMs: number) {
  const acquiredAt = now.toISOString();
  return {
    owner,
    acquired_at: acquiredAt,
    heartbeat_at: acquiredAt,
    expires_at: new Date(now.getTime() + leaseTtlMs).toISOString(),
  };
}

function normalizeLeaseTtl(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_NATIVE_EXECUTION_LEASE_MS;
  }

  return Math.min(Math.max(Math.trunc(value), 30_000), 15 * 60_000);
}

function normalizeIdempotencyKey(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new Error("Idempotency key must be a string.");
  }

  const key = value.trim();
  if (!key) return null;
  if (key.length > 256) {
    throw new Error("Idempotency key must be 256 characters or fewer.");
  }
  return key;
}

function idempotentTaskId(userId: string, idempotencyKey: string): string {
  const digest = createHash("sha256")
    .update(userId, "utf8")
    .update("\0", "utf8")
    .update(idempotencyKey, "utf8")
    .digest("hex");
  return `idem_${digest}`;
}

function researchSourceId(taskId: string, stepId: string, url: string, kind: string): string {
  const digest = createHash("sha256")
    .update(taskId, "utf8")
    .update("\0", "utf8")
    .update(stepId, "utf8")
    .update("\0", "utf8")
    .update(kind, "utf8")
    .update("\0", "utf8")
    .update(url, "utf8")
    .digest("hex");
  return `source_${digest}`;
}

function researchClaimId(taskId: string, stepId: string, claimIndex: number): string {
  const digest = createHash("sha256")
    .update(taskId, "utf8")
    .update("\0", "utf8")
    .update(stepId, "utf8")
    .update("\0", "utf8")
    .update(String(claimIndex), "utf8")
    .digest("hex");
  return `claim_${digest}`;
}

function assertLease(task: OrchestratorTask, leaseToken: string) {
  if (
    task.status !== "running" ||
    !task.execution_lease ||
    task.execution_lease.owner !== leaseToken
  ) {
    throw new NativeExecutionLeaseLostError(task.id);
  }
}

/**
 * Persists and updates orchestration tasks in Firestore.
 * Enforces strict tenant separation using user_id.
 */
export const taskStore = {
  /** Creates a new task in Firestore. */
  async createTask(params: {
    userId: string;
    chatId?: string | null;
    projectId?: string | null;
    goal: string;
    executionContext?: OrchestratorTask["execution_context"];
    executionIntent?: OrchestratorTask["execution_intent"];
    approvalMode?: OrchestratorTask["approval_mode"];
    maxSteps?: number;
    idempotencyKey?: string | null;
  }): Promise<string> {
    const {
      userId,
      chatId = null,
      projectId = null,
      goal,
      executionContext,
      executionIntent,
      approvalMode,
      maxSteps,
      idempotencyKey,
    } = params;
    const now = new Date().toISOString();
    const normalizedIdempotencyKey = normalizeIdempotencyKey(idempotencyKey);

    const taskCollection = adminDb.collection(COLLECTIONS.ORCHESTRATION_TASKS);
    const taskRef = normalizedIdempotencyKey
      ? taskCollection.doc(idempotentTaskId(userId, normalizedIdempotencyKey))
      : taskCollection.doc();
    const task: OrchestratorTask = {
      id: taskRef.id,
      user_id: userId,
      chat_id: chatId,
      project_id: projectId,
      goal,
      status: "planning",
      plan: null,
      step_states: {},
      error: null,
      created_at: now,
      updated_at: now,
      finished_at: null,
      execution_lease: null,
      execution_attempts: 0,
    };

    if (executionContext) task.execution_context = executionContext;
    if (executionIntent) task.execution_intent = executionIntent;
    if (approvalMode) task.approval_mode = approvalMode;
    if (typeof maxSteps === "number") task.max_steps = maxSteps;
    if (normalizedIdempotencyKey) task.idempotency_key = normalizedIdempotencyKey;

    if (normalizedIdempotencyKey) {
      const taskId = await adminDb.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(taskRef);
        if (snapshot.exists) {
          const existing = snapshot.data() as OrchestratorTask;
          if (existing.user_id !== userId) {
            throw new Error("Unable to create an idempotent execution.");
          }
          return existing.id;
        }

        transaction.set(taskRef, task);
        return task.id;
      });
      log.info(`Task created or reused in Firestore: ${taskId} (user: ${userId})`);
      return taskId;
    }

    await taskRef.set(task);
    log.info(`Task created in Firestore: ${task.id} (user: ${userId})`);
    return task.id;
  },

  /** Retrieves a task and verifies ownership. */
  async getTask(taskId: string, userId: string): Promise<OrchestratorTask | null> {
    const doc = await adminDb.collection(COLLECTIONS.ORCHESTRATION_TASKS).doc(taskId).get();
    if (!doc.exists) {
      return null;
    }

    const task = doc.data() as OrchestratorTask;
    if (task.user_id !== userId) {
      log.warn(`Security Warning: User ${userId} tried to access task ${taskId} owned by user ${task.user_id}`);
      return null;
    }

    return task;
  },

  /** Looks up an idempotent task without scanning another tenant's records. */
  async getTaskByIdempotencyKey(params: {
    userId: string;
    idempotencyKey?: string | null;
  }): Promise<OrchestratorTask | null> {
    const normalizedKey = normalizeIdempotencyKey(params.idempotencyKey);
    if (!normalizedKey) return null;

    const task = await adminDb
      .collection(COLLECTIONS.ORCHESTRATION_TASKS)
      .doc(idempotentTaskId(params.userId, normalizedKey))
      .get();
    if (!task.exists) return null;

    const data = task.data() as OrchestratorTask;
    return data.user_id === params.userId ? data : null;
  },

  /**
   * Atomically claims an approval-gated task for resumption. A second request
   * that arrives while the first request is running receives claimed=false and
   * must not execute the same external action a second time.
   */
  async claimForResume(params: {
    taskId: string;
    userId: string;
    leaseTtlMs?: number;
  }): Promise<{ task: OrchestratorTask | null; claimed: boolean; leaseToken?: string }> {
    const { taskId, userId } = params;
    const taskRef = adminDb.collection(COLLECTIONS.ORCHESTRATION_TASKS).doc(taskId);

    return adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(taskRef);
      if (!snapshot.exists) return { task: null, claimed: false };

      const task = snapshot.data() as OrchestratorTask;
      if (task.user_id !== userId) {
        log.warn(
          `Security Warning: User ${userId} tried to resume task ${taskId} owned by user ${task.user_id}`
        );
        return { task: null, claimed: false };
      }

      const nowDate = new Date();
      const now = nowDate.toISOString();
      const leaseTtlMs = normalizeLeaseTtl(params.leaseTtlMs);

      if (task.status !== "awaiting_approval" && task.status !== "running") {
        return { task, claimed: false };
      }

      if (task.status === "running" && isNativeLeaseLive(task.execution_lease, nowDate)) {
        return { task, claimed: false };
      }

      const recovery = classifyExpiredNativeExecution(task);

      if (recovery.uncertainRunningStepIds.length > 0) {
        const stepStates = { ...task.step_states };
        for (const stepId of recovery.uncertainRunningStepIds) {
          const step = stepStates[stepId];
          if (!step) continue;
          stepStates[stepId] = {
            ...step,
            status: "awaiting_approval",
            error:
              "The previous worker stopped before recording a result. Review this step before retrying it.",
          };
        }
        const error =
          "A worker stopped while a state-changing step was in flight. Approval is required before retrying it.";
        const recoveredTask: OrchestratorTask = {
          ...task,
          status: "awaiting_approval",
          step_states: stepStates,
          error,
          updated_at: now,
          finished_at: null,
          execution_lease: null,
        };
        transaction.update(taskRef, {
          status: recoveredTask.status,
          step_states: stepStates,
          error,
          updated_at: now,
          finished_at: null,
          execution_lease: null,
        });
        return { task: recoveredTask, claimed: false };
      }

      const leaseToken = randomUUID();
      const lease = createLease(leaseToken, nowDate, leaseTtlMs);
      const stepStates = { ...task.step_states };
      for (const step of Object.values(stepStates)) {
        if (step.status === "awaiting_approval" || recovery.safeRunningStepIds.includes(step.id)) {
          stepStates[step.id] = {
            ...step,
            status: "pending",
            startedAt: null,
            finishedAt: null,
            error: null,
          };
        }
      }
      const recoveredTask: OrchestratorTask = {
        ...task,
        status: "running",
        step_states: stepStates,
        error: null,
        updated_at: now,
        finished_at: null,
        execution_lease: lease,
        execution_attempts: (task.execution_attempts ?? 0) + 1,
      };
      transaction.update(taskRef, {
        status: "running",
        step_states: stepStates,
        error: null,
        updated_at: now,
        finished_at: null,
        execution_lease: lease,
        execution_attempts: recoveredTask.execution_attempts,
      });
      return {
        task: recoveredTask,
        claimed: true,
        leaseToken,
      };
    });
  },

  /** Renews a live native execution lease without changing its owner. */
  async renewLease(params: {
    taskId: string;
    userId: string;
    leaseToken: string;
    leaseTtlMs?: number;
  }): Promise<OrchestratorTask | null> {
    const taskRef = adminDb.collection(COLLECTIONS.ORCHESTRATION_TASKS).doc(params.taskId);
    return adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(taskRef);
      if (!snapshot.exists) return null;
      const task = snapshot.data() as OrchestratorTask;
      if (task.user_id !== params.userId) return null;
      assertLease(task, params.leaseToken);
      if (!isNativeLeaseLive(task.execution_lease)) {
        return null;
      }

      const nowDate = new Date();
      const now = nowDate.toISOString();
      const lease = {
        ...createLease(params.leaseToken, nowDate, normalizeLeaseTtl(params.leaseTtlMs)),
        acquired_at: task.execution_lease!.acquired_at,
      };
      transaction.update(taskRef, { execution_lease: lease, updated_at: now });
      return { ...task, execution_lease: lease, updated_at: now };
    });
  },

  /** Stores source evidence under the owning execution while its lease is live. */
  async recordResearchSources(params: {
    taskId: string;
    userId: string;
    stepId: string;
    sources: ResearchSourceRecordDraft[];
    leaseToken: string;
  }): Promise<string[]> {
    if (params.sources.length === 0) return [];

    const taskRef = adminDb.collection(COLLECTIONS.ORCHESTRATION_TASKS).doc(params.taskId);
    return adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(taskRef);
      if (!snapshot.exists) {
        throw new Error(`Task ${params.taskId} not found or permission denied.`);
      }

      const task = snapshot.data() as OrchestratorTask;
      if (task.user_id !== params.userId) {
        throw new Error(`Task ${params.taskId} not found or permission denied.`);
      }
      assertLease(task, params.leaseToken);
      if (!task.step_states[params.stepId]) {
        throw new Error(`Step ${params.stepId} not found in task ${params.taskId}`);
      }

      const sourceCollection = taskRef.collection("research_sources");
      const sourceIds: string[] = [];
      for (const source of params.sources) {
        const id = researchSourceId(params.taskId, params.stepId, source.url, source.kind);
        const record: ResearchSourceRecord = {
          ...source,
          id,
          execution_id: params.taskId,
          step_id: params.stepId,
        };
        transaction.set(sourceCollection.doc(id), record);
        sourceIds.push(id);
      }

      return sourceIds;
    });
  },

  /** Lists the bounded source ledger for an authenticated native execution. */
  async listResearchSources(params: {
    taskId: string;
    userId: string;
    limitCount?: number;
  }): Promise<ResearchSourceRecord[]> {
    const task = await this.getTask(params.taskId, params.userId);
    if (!task) return [];

    const limitCount = Math.min(Math.max(Math.trunc(params.limitCount ?? 100), 1), 200);
    const snapshot = await adminDb
      .collection(COLLECTIONS.ORCHESTRATION_TASKS)
      .doc(params.taskId)
      .collection("research_sources")
      .orderBy("observed_at", "asc")
      .limit(limitCount)
      .get();

    return snapshot.docs.map((doc) => doc.data() as ResearchSourceRecord);
  },

  /** Stores the source bindings emitted by a research synthesis step. */
  async recordResearchClaims(params: {
    taskId: string;
    userId: string;
    stepId: string;
    claims: ResearchClaimDraft[];
    leaseToken: string;
  }): Promise<string[]> {
    if (params.claims.length === 0) return [];

    const taskRef = adminDb.collection(COLLECTIONS.ORCHESTRATION_TASKS).doc(params.taskId);
    return adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(taskRef);
      if (!snapshot.exists) {
        throw new Error(`Task ${params.taskId} not found or permission denied.`);
      }

      const task = snapshot.data() as OrchestratorTask;
      if (task.user_id !== params.userId) {
        throw new Error(`Task ${params.taskId} not found or permission denied.`);
      }
      assertLease(task, params.leaseToken);
      if (!task.step_states[params.stepId]) {
        throw new Error(`Step ${params.stepId} not found in task ${params.taskId}`);
      }

      const allowedSourceIds = new Set(
        Object.values(task.step_states).flatMap((step) => step.source_ids ?? []),
      );
      const normalizedClaims = params.claims
        .slice(0, 30)
        .map((claim) => {
          const sourceIds = [...new Set(
            claim.source_ids
              .filter((sourceId): sourceId is string => typeof sourceId === "string")
              .map((sourceId) => sourceId.trim())
              .filter((sourceId) => allowedSourceIds.has(sourceId)),
          )].slice(0, 6);
          const text = typeof claim.claim === "string"
            ? claim.claim.replace(/\s+/g, " ").trim().slice(0, 1_200)
            : "";
          if (!text) return null;
          return {
            claim: text,
            source_ids: sourceIds,
            support:
              claim.support === "conflicting" && sourceIds.length > 0
                ? "conflicting"
                : claim.support === "supported" && sourceIds.length > 0
                  ? "supported"
                  : "insufficient",
          } satisfies ResearchClaimDraft;
        })
        .filter((claim): claim is ResearchClaimDraft => Boolean(claim));

      if (normalizedClaims.length === 0) return [];

      const claimCollection = taskRef.collection("research_claims");
      const previousSnapshot = await transaction.get(
        claimCollection.where("step_id", "==", params.stepId).limit(100),
      );
      for (const previous of previousSnapshot.docs) {
        transaction.delete(previous.ref);
      }

      const now = new Date().toISOString();
      const claimIds: string[] = [];
      for (const [claimIndex, claim] of normalizedClaims.entries()) {
        const id = researchClaimId(params.taskId, params.stepId, claimIndex);
        const record: ResearchClaimRecord = {
          ...claim,
          id,
          execution_id: params.taskId,
          step_id: params.stepId,
          claim_index: claimIndex,
          created_at: now,
          updated_at: now,
        };
        transaction.set(claimCollection.doc(id), record);
        claimIds.push(id);
      }

      return claimIds;
    });
  },

  /** Lists claim records only after verifying ownership of the execution. */
  async listResearchClaims(params: {
    taskId: string;
    userId: string;
    limitCount?: number;
  }): Promise<ResearchClaimRecord[]> {
    const task = await this.getTask(params.taskId, params.userId);
    if (!task) return [];

    const limitCount = Math.min(Math.max(Math.trunc(params.limitCount ?? 100), 1), 200);
    const snapshot = await adminDb
      .collection(COLLECTIONS.ORCHESTRATION_TASKS)
      .doc(params.taskId)
      .collection("research_claims")
      .limit(limitCount)
      .get();

    return snapshot.docs
      .map((doc) => doc.data() as ResearchClaimRecord)
      .sort((left, right) =>
        left.step_id.localeCompare(right.step_id) || left.claim_index - right.claim_index,
      );
  },

  /**
   * Atomically cancels an approval-gated task before it can be claimed. A
   * running task is left alone because an external action may already be in
   * flight and cannot be safely interrupted from this store.
   */
  async cancelBeforeResume(params: {
    taskId: string;
    userId: string;
  }): Promise<{ task: OrchestratorTask | null; cancelled: boolean }> {
    const { taskId, userId } = params;
    const taskRef = adminDb.collection(COLLECTIONS.ORCHESTRATION_TASKS).doc(taskId);

    return adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(taskRef);
      if (!snapshot.exists) return { task: null, cancelled: false };

      const task = snapshot.data() as OrchestratorTask;
      if (task.user_id !== userId) {
        log.warn(
          `Security Warning: User ${userId} tried to cancel task ${taskId} owned by user ${task.user_id}`
        );
        return { task: null, cancelled: false };
      }

      if (task.status !== "awaiting_approval") {
        return { task, cancelled: false };
      }

      const now = new Date().toISOString();
      const error = "Cancelled by the user before approval.";
      transaction.update(taskRef, {
        status: "cancelled",
        error,
        updated_at: now,
        finished_at: now,
      });
      return {
        task: {
          ...task,
          status: "cancelled",
          error,
          updated_at: now,
          finished_at: now,
        },
        cancelled: true,
      };
    });
  },

  /** Updates the plan and switches status from 'planning' to 'running' or 'awaiting_approval'. */
  async setPlan(params: {
    taskId: string;
    userId: string;
    plan: OrchestratorPlan;
    initialStatus?: "running" | "awaiting_approval";
  }): Promise<void> {
    const { taskId, userId, plan } = params;
    const now = new Date().toISOString();

    const stepStates: Record<string, OrchestratorStep> = {};
    for (const step of plan.steps) {
      stepStates[step.id] = step;
    }

    const status: OrchestratorTaskStatus = params.initialStatus ?? (plan.requires_approval
      ? "awaiting_approval"
      : "running");

    const taskRef = adminDb.collection(COLLECTIONS.ORCHESTRATION_TASKS).doc(taskId);
    await adminDb.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(taskRef);
      if (!snapshot.exists) {
        throw new Error(`Task ${taskId} not found or permission denied.`);
      }

      const task = snapshot.data() as OrchestratorTask;
      if (task.user_id !== userId) {
        throw new Error(`Task ${taskId} not found or permission denied.`);
      }

      if (task.status !== "planning") {
        if (task.plan) return;
        throw new Error(`Task ${taskId} is not ready to receive a plan.`);
      }

      transaction.update(taskRef, {
        plan,
        step_states: stepStates,
        status,
        updated_at: now,
      });
    });

    log.info(`Plan stored for task ${taskId}. New status: ${status}`);
  },

  /** Transitions the top-level status of the task. */
  async updateStatus(params: {
    taskId: string;
    userId: string;
    status: OrchestratorTaskStatus;
    error?: string | null;
    leaseToken?: string;
  }): Promise<void> {
    const { taskId, userId, status, error = null } = params;
    const now = new Date().toISOString();

    const taskRef = adminDb.collection(COLLECTIONS.ORCHESTRATION_TASKS).doc(taskId);

    if (params.leaseToken) {
      await adminDb.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(taskRef);
        if (!snapshot.exists) {
          throw new Error(`Task ${taskId} not found or permission denied.`);
        }
        const task = snapshot.data() as OrchestratorTask;
        if (task.user_id !== userId) {
          throw new Error(`Task ${taskId} not found or permission denied.`);
        }
        assertLease(task, params.leaseToken!);

        const updates: Record<string, unknown> = { status, updated_at: now };
        if (Object.prototype.hasOwnProperty.call(params, "error")) {
          updates.error = error;
        }
        if (status === "completed" || status === "failed" || status === "cancelled") {
          updates.finished_at = now;
          updates.execution_lease = null;
        }
        transaction.update(taskRef, updates);
      });
      log.info(`Task ${taskId} status updated to ${status}`);
      return;
    }

    const task = await this.getTask(taskId, userId);
    if (!task) {
      throw new Error(`Task ${taskId} not found or permission denied.`);
    }

    const updates: Partial<OrchestratorTask> = {
      status,
      updated_at: now,
    };

    if (Object.prototype.hasOwnProperty.call(params, "error")) {
      updates.error = error;
    }

    if (status === "completed" || status === "failed" || status === "cancelled") {
      updates.finished_at = now;
      updates.execution_lease = null;
    }

    await taskRef.update(updates);
    log.info(`Task ${taskId} status updated to ${status}`);
  },

  /** Updates the execution state of a specific step. */
  async updateStep(params: {
    taskId: string;
    userId: string;
    stepId: string;
    updates: Partial<OrchestratorStep>;
    leaseToken?: string;
  }): Promise<void> {
    const { taskId, userId, stepId, updates } = params;
    const now = new Date().toISOString();

    const taskRef = adminDb.collection(COLLECTIONS.ORCHESTRATION_TASKS).doc(taskId);

    if (params.leaseToken) {
      await adminDb.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(taskRef);
        if (!snapshot.exists) {
          throw new Error(`Task ${taskId} not found or permission denied.`);
        }
        const task = snapshot.data() as OrchestratorTask;
        if (task.user_id !== userId) {
          throw new Error(`Task ${taskId} not found or permission denied.`);
        }
        assertLease(task, params.leaseToken!);
        const currentStep = task.step_states[stepId];
        if (!currentStep) {
          throw new Error(`Step ${stepId} not found in task ${taskId}`);
        }
        transaction.update(taskRef, {
          [`step_states.${stepId}`]: { ...currentStep, ...updates },
          updated_at: now,
        });
      });
      return;
    }

    const task = await this.getTask(taskId, userId);
    if (!task) {
      throw new Error(`Task ${taskId} not found or permission denied.`);
    }

    const currentStep = task.step_states[stepId];
    if (!currentStep) {
      throw new Error(`Step ${stepId} not found in task ${taskId}`);
    }

    const updatedStep = {
      ...currentStep,
      ...updates,
    };

    const fieldPath = `step_states.${stepId}`;
    await taskRef.update({
      [fieldPath]: updatedStep,
      updated_at: now,
    });
  },

  /** Lists tasks for a user, enforcing tenant separation. */
  async listTasks(userId: string, limitCount = 20): Promise<OrchestratorTask[]> {
    const snapshot = await adminDb
      .collection(COLLECTIONS.ORCHESTRATION_TASKS)
      .where("user_id", "==", userId)
      .orderBy("created_at", "desc")
      .limit(limitCount)
      .get();

    return snapshot.docs.map((doc) => doc.data() as OrchestratorTask);
  },
};
