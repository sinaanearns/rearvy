import { CULL_AFTER_IDLE_CYCLES } from "./coworkers/coworker-selection";
import type { Firestore } from "firebase-admin/firestore";
import { safeValidateTypes, type Tool } from "@ai-sdk/provider-utils";

import type { AgentEvent } from "@/lib/agent-events/types";
import { notifyAgentCycle } from "./agent/agent-notifications";
import { invokeMcpTool } from "@/lib/ai/mcp/hub";
import { performWebSearch } from "@/lib/ai/tools/web";
import { safeDocId } from "@/lib/firebase/doc-utils";
import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import {
  consumeMissionActionApproval,
  createMissionActionRequest,
  normalizeMissionActionRequest,
} from "./mission-approval";
import {
  continuousCycleStatus,
  continuousNextWakeAt,
  isContinuousMission,
  modelBudgetReached,
  remainingTotalActions,
  wakesOnItsOwn,
} from "./continuous/continuous-mode";
import { loadMissionBoundaries } from "./boundaries/boundary-store";
import { resolveMissionCapabilityAccess } from "./mission-capabilities";
import { accountMissionBudget, evaluateMissionOutcome } from "./mission-evaluator";
import {
  dispatchLocalMissionAction,
  evaluateMissionBrowserScope,
  evaluateMissionLocalScope,
  isExternalMissionBackend,
  reconcileBrowserSessionState,
  reconcileLocalMissionAction,
  resolveMissionExecutionBackend,
} from "./mission-executor";
import {
  bindMissionBrowserSession,
  readMissionBrowserSession,
  recordMissionBrowserSessionUpdate,
} from "./mission-browser-session";
import { resolveMissionKillSwitch } from "./mission-kill-switch";
import {
  buildMissionLoopSignal,
  evaluateMissionLoopGuard,
} from "./mission-loop-guard";
import {
  appendMissionLoopSignal,
  readMissionLoopHistory,
} from "./mission-loop-store";
import { emitMissionLog } from "./mission-telemetry";
import {
  normalizePersistedMissionPlan,
  type WorkMissionPlan,
} from "./mission-plan";
import { evaluateMissionActionPolicy } from "./mission-policy";
import {
  cycleUsageKey,
  releaseUnstartedCycleUsage,
} from "./agent/agent-run-usage";
import { stageAgentUsageSettlement } from "./agent/agent-usage-ledger";
import { toUserFacingError } from "./user-facing-error";
import type { MissionToolEnvironment } from "./mission-tool-catalog";
import {
  normalizeMissionActionReceipt,
  normalizeMissionCycle,
  type WorkMissionActionReceipt,
  type WorkMissionCycle,
} from "./mission-runtime-contracts";
import {
  normalizeWorkMissionDocument,
  transitionWorkMission,
  WorkMissionValidationError,
} from "./missions";

type SearchType =
  | "general"
  | "news"
  | "images"
  | "apis"
  | "tools"
  | "datasets"
  | "academic";

type SearchResult = Awaited<ReturnType<typeof performWebSearch>>;

type MissionSearch = (
  query: string,
  limit: number,
  searchType: SearchType
) => Promise<SearchResult>;

type RunMissionCycleOptions = {
  missionId: string;
  cycleId: string;
  workerId: string;
  now?: string;
  clock?: () => Date;
  search?: MissionSearch;
  isDesktopApp?: boolean;
  resumeActionRequestId?: string;
  toolEnvironment?: MissionToolEnvironment;
  invokeMcp?: typeof invokeMcpTool;
  /** Replaces the model-backed planner for autopilot cycles; used by tests. */
  generatePlan?: import("./mission-plan-store").MissionPlanGenerator;
  /**
   * The paired device local mission work must run on. When omitted it is
   * resolved from the owner's active devices at the moment a local action is
   * actually reached.
   */
  localDeviceId?: string | null;
  /**
   * Continue a cycle after an external action already reached a terminal
   * receipt. Actions up to and including this one are excluded so their cost is
   * never charged twice.
   */
  resumeAfterActionId?: string;
};

/** How long a cycle keeps its lease while external work is in flight. */
const EXTERNAL_WAIT_MINUTES = 30;

function nowIso(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) {
    throw new WorkMissionValidationError("Mission runtime timestamp is invalid.");
  }
  return date.toISOString();
}

function createRuntimeClock(options: RunMissionCycleOptions, startedAt: string) {
  const clock = options.clock;
  if (clock) {
    return () => nowIso(clock().toISOString());
  }
  if (options.now) {
    return () => startedAt;
  }
  return () => nowIso();
}

function persisted<T extends { id: string }>(record: T) {
  const { id: _id, ...document } = record;
  return document;
}

function cleanText(value: unknown, maxLength: number) {
  return typeof value === "string"
    ? redactSensitiveMemoryText(value)
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, maxLength)
    : "";
}

function sanitizeEvidence(results: SearchResult["results"]) {
  return results.slice(0, 20).flatMap((result) => {
    try {
      const url = new URL(result.url);
      if (
        (url.protocol !== "https:" && url.protocol !== "http:") ||
        url.username ||
        url.password
      ) {
        return [];
      }
      return [
        {
          title: cleanText(result.title, 500),
          url: url.toString().slice(0, 2_000),
          snippet: cleanText(result.snippet, 1_000),
          source: cleanText(result.source || url.hostname, 253),
          rank: Math.min(Math.max(Math.floor(result.rank), 1), 100),
        },
      ];
    } catch {
      return [];
    }
  });
}

const SENSITIVE_OUTPUT_KEY =
  /(?:password|passwd|secret|token|cookie|authorization|api[_-]?key|private[_-]?key|credential)/i;

function sanitizeToolValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[truncated]";
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return cleanText(value, 4_000);
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeToolValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>).slice(
      0,
      100
    )) {
      result[key] = SENSITIVE_OUTPUT_KEY.test(key)
        ? "[redacted]"
        : sanitizeToolValue(entry, depth + 1);
    }
    return result;
  }
  return String(value).slice(0, 500);
}

type BrowserMissionToolResult = {
  sessionId: string;
  status: "starting" | "running" | "succeeded" | "failed" | "canceled";
  finalUrl: string | null;
  summary: string | null;
  error: string | null;
  result: Record<string, unknown>;
};

function browserMissionToolResult(value: unknown): BrowserMissionToolResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const output = value as Record<string, unknown>;
  const sessionId = cleanText(output.browserSessionId, 180);
  if (!sessionId || !/^[A-Za-z0-9._-]{1,180}$/.test(sessionId)) return null;

  const rawStatus = cleanText(output.status, 80)?.toLowerCase();
  const status =
    rawStatus === "completed" ||
    rawStatus === "complete" ||
    rawStatus === "succeeded" ||
    rawStatus === "success"
      ? "succeeded"
      : rawStatus === "failed" || rawStatus === "error" || rawStatus === "timeout"
        ? "failed"
        : rawStatus === "closed" || rawStatus === "canceled" || rawStatus === "cancelled"
          ? "canceled"
          : rawStatus === "starting" || rawStatus === "initializing"
            ? "starting"
            : "running";

  return {
    sessionId,
    status,
    finalUrl: cleanText(output.currentUrl, 2_000),
    summary: cleanText(output.summary ?? output.message, 2_000),
    error: cleanText(output.error, 1_000),
    result: {
      connectionMethod: cleanText(output.connectionMethod, 120),
      strategy: cleanText(output.strategy, 120),
      title: cleanText(output.title, 500),
      reused: output.reused === true,
      aiDriving: output.aiDriving === true,
    },
  };
}

function compactJson(value: unknown, maxLength: number) {
  try {
    return JSON.stringify(sanitizeToolValue(value)).slice(0, maxLength);
  } catch {
    return "[unserializable tool output]";
  }
}

function outputSummary(value: unknown) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of ["message", "summary", "error"]) {
      const text = cleanText(record[key], 1_000);
      if (text) return text;
    }
  }
  return compactJson(value, 1_000);
}

function toolOutputSucceeded(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return true;
  const record = value as Record<string, unknown>;
  return record.ok !== false && record.isError !== true;
}

function extractEvidenceFromToolOutput(value: unknown) {
  const results: WorkMissionActionReceipt["evidence"] = [];
  const visit = (candidate: unknown, depth: number) => {
    if (depth > 5 || results.length >= 20) return;
    if (Array.isArray(candidate)) {
      candidate.slice(0, 50).forEach((item) => visit(item, depth + 1));
      return;
    }
    if (!candidate || typeof candidate !== "object") return;
    const record = candidate as Record<string, unknown>;
    if (typeof record.url === "string") {
      try {
        const url = new URL(record.url);
        if (
          (url.protocol === "https:" || url.protocol === "http:") &&
          !url.username &&
          !url.password
        ) {
          results.push({
            title: cleanText(record.title, 500) || url.hostname,
            url: url.toString().slice(0, 2_000),
            snippet:
              cleanText(record.snippet, 1_000) ||
              cleanText(record.description, 1_000),
            source: cleanText(record.source, 253) || url.hostname,
            rank:
              typeof record.rank === "number" && Number.isFinite(record.rank)
                ? Math.min(Math.max(Math.floor(record.rank), 1), 100)
                : results.length + 1,
          });
        }
      } catch {
        // Invalid or non-public evidence links are ignored.
      }
    }
    Object.values(record).slice(0, 100).forEach((entry) => visit(entry, depth + 1));
  };
  visit(value, 0);
  return Array.from(new Map(results.map((item) => [item.url, item])).values()).slice(
    0,
    20
  );
}

async function resolveToolExecution(value: unknown) {
  if (
    value &&
    typeof value === "object" &&
    Symbol.asyncIterator in value
  ) {
    let latest: unknown = null;
    for await (const item of value as AsyncIterable<unknown>) latest = item;
    return latest;
  }
  return await value;
}

async function executeNativeTool(
  tool: Tool,
  parameters: Record<string, unknown>,
  toolCallId: string
) {
  const validation = await safeValidateTypes({
    value: parameters,
    schema: tool.inputSchema,
  });
  if (!validation.success) {
    throw new WorkMissionValidationError(
      `Tool input validation failed: ${validation.error.message}`
    );
  }
  if (!tool.execute) {
    throw new WorkMissionValidationError("The selected tool is not executable.");
  }
  return resolveToolExecution(
    tool.execute(validation.value, { toolCallId, messages: [] })
  );
}

function terminalCycle(status: WorkMissionCycle["status"]) {
  return status === "completed" || status === "failed" || status === "skipped";
}

async function startCycle(
  db: Firestore,
  options: RunMissionCycleOptions,
  now: string
) {
  const missionRef = db
    .collection(COLLECTIONS.WORK_MISSIONS)
    .doc(options.missionId);
  const cycleRef = db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .doc(options.cycleId);

  return db.runTransaction(async (transaction) => {
    const approvalRef = options.resumeActionRequestId
      ? db
          .collection(COLLECTIONS.WORK_ACTION_REQUESTS)
          .doc(options.resumeActionRequestId)
      : null;
    const [missionSnapshot, cycleSnapshot, approvalSnapshot] = await Promise.all([
      transaction.get(missionRef),
      transaction.get(cycleRef),
      approvalRef ? transaction.get(approvalRef) : Promise.resolve(null),
    ]);
    const missionData = missionSnapshot.data();
    const cycleData = cycleSnapshot.data();
    if (!missionSnapshot.exists || !missionData || !cycleSnapshot.exists || !cycleData) {
      return null;
    }
    const mission = normalizeWorkMissionDocument(
      missionSnapshot.id,
      missionData
    );
    const cycle = normalizeMissionCycle(cycleSnapshot.id, cycleData);
    if (
      cycle.mission_id !== mission.id ||
      cycle.worker_id !== options.workerId ||
      cycle.contract_version !== mission.version
    ) {
      return null;
    }
    if (terminalCycle(cycle.status)) return { mission, cycle, terminal: true };
    if (options.resumeActionRequestId) {
      const approvalData = approvalSnapshot?.data();
      if (
        !approvalRef ||
        !approvalSnapshot?.exists ||
        !approvalData ||
        cycle.status !== "awaiting_action_approval" ||
        mission.status !== "awaiting_action_approval" ||
        cycle.approval_request_id !== options.resumeActionRequestId
      ) {
        return null;
      }
      const approval = normalizeMissionActionRequest(
        approvalSnapshot.id,
        approvalData
      );
      if (
        approval.mission_id !== mission.id ||
        approval.cycle_id !== cycle.id ||
        approval.contract_version !== mission.version ||
        (approval.status !== "approved" && approval.status !== "rejected")
      ) {
        return null;
      }
      const leaseExpiresAt = new Date(
        new Date(now).getTime() + 5 * 60 * 1_000
      ).toISOString();
      const runningMission: WorkMission = {
        ...transitionWorkMission(mission, "running", now),
        active_cycle_id: cycle.id,
        lease_owner: options.workerId,
        lease_expires_at: leaseExpiresAt,
      };
      const runningCycle: WorkMissionCycle = {
        ...cycle,
        status: "running",
        lease_expires_at: leaseExpiresAt,
        updated_at: now,
      };
      transaction.set(missionRef, persisted(runningMission));
      transaction.set(cycleRef, persisted(runningCycle));
      transaction.set(
        db
          .collection(COLLECTIONS.WORK_SCHEDULER_LEASES)
          .doc(cycle.user_slot_id),
        {
          owner_id: options.workerId,
          status: "active",
          expires_at: leaseExpiresAt,
          updated_at: now,
        },
        { merge: true }
      );
      return { mission: runningMission, cycle: runningCycle, terminal: false };
    }
    if (cycle.status === "running") {
      // A duplicate delivery must not re-enter a running cycle. The one
      // exception is a reconciler that just transitioned this exact cycle back
      // from `waiting_external` while still holding the lease.
      if (
        !options.resumeAfterActionId ||
        mission.status !== "running" ||
        mission.lease_owner !== options.workerId
      ) {
        return { mission, cycle, terminal: true };
      }
      return { mission, cycle, terminal: false };
    }
    if (cycle.status !== "queued") return null;

    const leaseExpiry = mission.lease_expires_at
      ? new Date(mission.lease_expires_at)
      : null;
    const authorized =
      mission.status === "running" &&
      mission.lease_owner === options.workerId &&
      leaseExpiry &&
      Number.isFinite(leaseExpiry.getTime()) &&
      leaseExpiry > new Date(now) &&
      mission.approved_plan_version === mission.version;
    if (!authorized) {
      const skipped: WorkMissionCycle = {
        ...cycle,
        status: "skipped",
        summary: "Cycle skipped because its mission lease or approval was revoked.",
        error: null,
        updated_at: now,
        finished_at: now,
      };
      transaction.set(cycleRef, persisted(skipped));
      transaction.set(
        db
          .collection(COLLECTIONS.WORK_SCHEDULER_LEASES)
          .doc(cycle.user_slot_id),
        { status: "released", expires_at: now, updated_at: now },
        { merge: true }
      );
      return { mission, cycle: skipped, terminal: true };
    }

    // The provider is about to be called, so the run reserved when this cycle
    // was claimed is now spent. Committing it in the same transaction as the
    // status change means "running" and "charged" cannot disagree, and a
    // redelivered event finds the reservation already committed.
    const usage = await stageAgentUsageSettlement(transaction, db, {
      userId: mission.user_id,
      key: cycleUsageKey(cycle.id),
      outcome: "commit",
      now,
    });
    const running: WorkMissionCycle = {
      ...cycle,
      status: "running",
      started_at: cycle.started_at ?? now,
      updated_at: now,
      error: null,
    };
    transaction.set(cycleRef, persisted(running));
    usage.apply();
    return { mission, cycle: running, terminal: false };
  });
}

async function prepareReceipt(
  db: Firestore,
  receipt: WorkMissionActionReceipt
) {
  const reference = db
    .collection(COLLECTIONS.WORK_ACTION_RECEIPTS)
    .doc(receipt.id);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.data();
    if (snapshot.exists && data) {
      const existing = normalizeMissionActionReceipt(snapshot.id, data);
      if (
        existing.status === "succeeded" ||
        existing.status === "failed" ||
        existing.status === "denied"
      ) {
        return existing;
      }
    }
    transaction.set(reference, persisted(receipt));
    return receipt;
  });
}

async function persistTerminalReceipt(
  db: Firestore,
  receipt: WorkMissionActionReceipt
) {
  const reference = db
    .collection(COLLECTIONS.WORK_ACTION_RECEIPTS)
    .doc(receipt.id);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.data();
    if (snapshot.exists && data) {
      const existing = normalizeMissionActionReceipt(snapshot.id, data);
      if (
        existing.status === "succeeded" ||
        existing.status === "failed" ||
        existing.status === "denied"
      ) {
        return;
      }
    }
    transaction.set(reference, persisted(receipt));
  });
}

async function pauseMissionForActionApproval(
  db: Firestore,
  input: {
    mission: WorkMission;
    cycle: WorkMissionCycle;
    request: ReturnType<typeof createMissionActionRequest>;
    receiptId: string;
    receiptIds?: string[];
    consumedActions?: number;
    consumedModelCostCents?: number;
    consumedExternalSpendCents?: number;
    workerId: string;
    now: string;
  }
) {
  const missionRef = db
    .collection(COLLECTIONS.WORK_MISSIONS)
    .doc(input.mission.id);
  const cycleRef = db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .doc(input.cycle.id);
  const requestRef = db
    .collection(COLLECTIONS.WORK_ACTION_REQUESTS)
    .doc(input.request.id);
  const slotRef = db
    .collection(COLLECTIONS.WORK_SCHEDULER_LEASES)
    .doc(input.cycle.user_slot_id);

  return db.runTransaction(async (transaction) => {
    const [missionSnapshot, cycleSnapshot, requestSnapshot] = await Promise.all([
      transaction.get(missionRef),
      transaction.get(cycleRef),
      transaction.get(requestRef),
    ]);
    const missionData = missionSnapshot.data();
    const cycleData = cycleSnapshot.data();
    if (!missionSnapshot.exists || !missionData || !cycleSnapshot.exists || !cycleData) {
      throw new WorkMissionValidationError(
        "Mission state disappeared before the approval checkpoint."
      );
    }
    const mission = normalizeWorkMissionDocument(missionSnapshot.id, missionData);
    const cycle = normalizeMissionCycle(cycleSnapshot.id, cycleData);
    if (
      mission.status !== "running" ||
      mission.lease_owner !== input.workerId ||
      mission.version !== input.request.contract_version ||
      cycle.status !== "running"
    ) {
      throw new WorkMissionValidationError(
        "Mission authority was revoked before the approval checkpoint."
      );
    }
    if (requestSnapshot.exists) {
      const existingData = requestSnapshot.data();
      if (!existingData) {
        throw new WorkMissionValidationError("The action approval record is invalid.");
      }
      const existing = normalizeMissionActionRequest(
        requestSnapshot.id,
        existingData
      );
      if (
        existing.action_digest !== input.request.action_digest ||
        existing.mission_id !== mission.id ||
        existing.cycle_id !== cycle.id
      ) {
        throw new WorkMissionValidationError(
          "A conflicting approval request already exists for this action."
        );
      }
    } else {
      transaction.set(requestRef, persisted(input.request));
    }

    const waitingMission = {
      ...transitionWorkMission(mission, "awaiting_action_approval", input.now),
      usage: {
        ...mission.usage,
        actions: mission.usage.actions + (input.consumedActions ?? 0),
        model_cost_cents:
          mission.usage.model_cost_cents + (input.consumedModelCostCents ?? 0),
        external_spend_cents:
          mission.usage.external_spend_cents +
          (input.consumedExternalSpendCents ?? 0),
      },
      lease_expires_at: input.request.expires_at,
    };
    const cycleReceipts = input.receiptIds ?? cycle.receipt_ids;
    const waitingCycle: WorkMissionCycle = {
      ...cycle,
      status: "awaiting_action_approval",
      receipt_ids: Array.from(new Set([...cycleReceipts, input.receiptId])),
      approval_request_id: input.request.id,
      lease_expires_at: input.request.expires_at,
      summary: `Paused for approval: ${input.request.action_id}.`,
      error: null,
      updated_at: input.now,
    };
    transaction.set(missionRef, persisted(waitingMission));
    transaction.set(cycleRef, persisted(waitingCycle));
    transaction.set(
      slotRef,
      {
        status: "active",
        expires_at: input.request.expires_at,
        updated_at: input.now,
      },
      { merge: true }
    );
    return { mission: waitingMission, cycle: waitingCycle, actionRequest: input.request };
  });
}

/**
 * Parks the cycle while external work runs somewhere Rearvy does not directly
 * observe. The mission keeps its lease so nothing else claims it, and the
 * receipt stays `waiting_external` until a terminal result reconciles it.
 */
async function pauseMissionForExternalAction(
  db: Firestore,
  input: {
    mission: WorkMission;
    cycle: WorkMissionCycle;
    receipt: WorkMissionActionReceipt;
    receiptIds: string[];
    backend: "browser" | "local_device";
    jobId: string;
    consumedActions: number;
    consumedModelCostCents: number;
    consumedExternalSpendCents: number;
    workerId: string;
    now: string;
    leaseExpiresAt: string;
  }
) {
  const missionRef = db
    .collection(COLLECTIONS.WORK_MISSIONS)
    .doc(input.mission.id);
  const cycleRef = db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .doc(input.cycle.id);
  const slotRef = db
    .collection(COLLECTIONS.WORK_SCHEDULER_LEASES)
    .doc(input.cycle.user_slot_id);

  return db.runTransaction(async (transaction) => {
    const [missionSnapshot, cycleSnapshot] = await Promise.all([
      transaction.get(missionRef),
      transaction.get(cycleRef),
    ]);
    const missionData = missionSnapshot.data();
    const cycleData = cycleSnapshot.data();
    if (!missionSnapshot.exists || !missionData || !cycleSnapshot.exists || !cycleData) {
      throw new WorkMissionValidationError(
        "Mission state disappeared before the external checkpoint."
      );
    }
    const mission = normalizeWorkMissionDocument(missionSnapshot.id, missionData);
    const cycle = normalizeMissionCycle(cycleSnapshot.id, cycleData);
    if (
      mission.status !== "running" ||
      mission.lease_owner !== input.workerId ||
      mission.version !== input.cycle.contract_version ||
      cycle.status !== "running"
    ) {
      throw new WorkMissionValidationError(
        "Mission authority was revoked before the external checkpoint."
      );
    }
    const waitingMission: WorkMission = {
      ...transitionWorkMission(mission, "waiting_external", input.now),
      usage: {
        ...mission.usage,
        actions: mission.usage.actions + input.consumedActions,
        model_cost_cents:
          mission.usage.model_cost_cents + input.consumedModelCostCents,
        external_spend_cents:
          mission.usage.external_spend_cents + input.consumedExternalSpendCents,
      },
      lease_expires_at: input.leaseExpiresAt,
    };
    const waitingCycle: WorkMissionCycle = {
      ...cycle,
      status: "waiting_external",
      receipt_ids: Array.from(new Set([...input.receiptIds, input.receipt.id])),
      external_job_id: input.jobId,
      external_backend: input.backend,
      external_receipt_id: input.receipt.id,
      lease_expires_at: input.leaseExpiresAt,
      summary: `Waiting for external completion: ${input.receipt.action_id}.`,
      error: null,
      updated_at: input.now,
    };
    transaction.set(missionRef, persisted(waitingMission));
    transaction.set(cycleRef, persisted(waitingCycle));
    transaction.set(
      slotRef,
      { status: "active", expires_at: input.leaseExpiresAt, updated_at: input.now },
      { merge: true }
    );
    return { mission: waitingMission, cycle: waitingCycle };
  });
}

async function readActionRequest(db: Firestore, requestId: string) {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_ACTION_REQUESTS)
    .doc(requestId)
    .get();
  const data = snapshot.data();
  return snapshot.exists && data
    ? normalizeMissionActionRequest(snapshot.id, data)
    : null;
}

async function consumeApprovedActionRequest(
  db: Firestore,
  requestId: string,
  mission: WorkMission,
  action: Parameters<typeof consumeMissionActionApproval>[0]["action"],
  workerId: string,
  now: string
) {
  const reference = db
    .collection(COLLECTIONS.WORK_ACTION_REQUESTS)
    .doc(requestId);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.data();
    if (!snapshot.exists || !data) {
      throw new WorkMissionValidationError("Approved action request was not found.");
    }
    const current = normalizeMissionActionRequest(snapshot.id, data);
    const consumed = consumeMissionActionApproval({
      request: current,
      mission,
      action,
      workerId,
      now,
    });
    transaction.set(reference, persisted(consumed));
    return consumed;
  });
}

function nextWakeAt(
  mission: WorkMission,
  now: string,
  counters: { consecutiveFailures: number; noProgressCycles: number }
) {
  if (mission.schedule.mode === "continuous") {
    return continuousNextWakeAt(counters, now);
  }
  if (mission.schedule.mode !== "interval" || !mission.schedule.interval_minutes) {
    return null;
  }
  // ponytail: reuse the mission interval and cap backoff at one day; add
  // provider-specific retry policy only when failure volume justifies it.
  const retryMultiplier =
    mission.consecutive_failures > 0
      ? Math.min(2 ** mission.consecutive_failures, 24 * 60)
      : 1;
  const intervalMinutes = Math.min(
    mission.schedule.interval_minutes * retryMultiplier,
    24 * 60
  );
  return new Date(
    new Date(now).getTime() + intervalMinutes * 60 * 1000
  ).toISOString();
}

type CycleOutcome = {
  verifiedComplete: boolean;
  policyDenied: boolean;
  leaseExpired: boolean;
  budgetReached: boolean;
  noProgressLimitReached: boolean;
  failureLimitReached: boolean;
  failedAction: boolean;
  operatorHalt: string | null;
  loopGuard: { reason: string; recommendation: "replan" | "pause" } | null;
};

function resolveMissionStatus(
  outcome: CycleOutcome,
  scheduleMode: WorkMission["schedule"]["mode"]
): WorkMission["status"] {
  // An operator halt outranks a success: work that was stopped must not be
  // reported as a completed mission.
  if (outcome.operatorHalt) return "paused";
  if (outcome.verifiedComplete) return "completed";
  if (outcome.loopGuard?.recommendation === "pause") return "paused";
  if (
    outcome.policyDenied ||
    outcome.leaseExpired ||
    outcome.budgetReached ||
    outcome.noProgressLimitReached ||
    outcome.failureLimitReached
  ) {
    return "paused";
  }
  return wakesOnItsOwn(scheduleMode) ? "sleeping" : "active";
}

function resolveMissionStatusMessage(
  outcome: CycleOutcome,
  continuous = false
) {
  if (continuous && !outcome.operatorHalt && !outcome.verifiedComplete) {
    // A continuous worker is never parked by what went wrong in one cycle, so
    // the message says what it will do next instead of claiming it stopped.
    if (outcome.budgetReached) return "Mission resource limit reached.";
    if (outcome.loopGuard) {
      return `${outcome.loopGuard.reason} It will change approach next.`;
    }
    if (outcome.policyDenied) {
      return "Policy denied a planned action; it will plan around it.";
    }
    if (outcome.leaseExpired) {
      return "A step ran past its time limit; it will retry after a short pause.";
    }
    if (outcome.failedAction) {
      return "A step didn't work; it will try a different approach shortly.";
    }
    return null;
  }
  if (outcome.operatorHalt) return outcome.operatorHalt;
  if (outcome.loopGuard) return outcome.loopGuard.reason;
  if (outcome.policyDenied) {
    return "Mission policy denied a planned action.";
  }
  if (outcome.leaseExpired) {
    return "Mission paused because its worker lease expired during the cycle.";
  }
  if (outcome.budgetReached) return "Mission resource limit reached.";
  if (outcome.noProgressLimitReached) {
    return "Mission paused after repeated cycles without new estimated progress.";
  }
  if (outcome.failureLimitReached) {
    return "Mission paused after repeated action failures.";
  }
  if (outcome.failedAction) {
    return "A mission action failed; the mission will wait before another cycle.";
  }
  return null;
}

function resolveCycleSummary(
  outcome: CycleOutcome,
  consumedActions: number,
  evidenceCount: number,
  receipts: WorkMissionActionReceipt[],
  plan: WorkMissionPlan
) {
  const actionTitle = (actionId: string) =>
    plan.actions.find((action) => action.id === actionId)?.title ?? "An action";
  if (outcome.operatorHalt) {
    return "Mission cycle stopped by an operator kill switch.";
  }
  if (outcome.loopGuard) {
    return "Mission cycle stopped by the loop guard before spending more budget.";
  }
  if (outcome.failedAction) {
    const failed = receipts.slice().reverse().find((receipt) => receipt.status === "failed");
    if (!failed) return "Mission cycle ended after a tool failure.";
    const error = toUserFacingError(failed.error || failed.output_summary || "the tool failed");
    return cleanText(
      `I couldn't finish ${actionTitle(failed.action_id)}: ${error}${/[.!?]$/.test(error) ? "" : "."}`,
      2_000
    );
  }
  if (outcome.policyDenied) {
    return "Mission cycle stopped at the policy boundary.";
  }
  if (outcome.leaseExpired) {
    return "Mission cycle stopped because its worker lease expired.";
  }
  if (consumedActions === 0) return "This cycle finished without executing an action.";
  const details = receipts
    .filter((receipt) => receipt.status === "succeeded")
    .slice(-3)
    .map((receipt) => {
      const result = cleanText(receipt.output_summary, 240);
      return result
        ? `${actionTitle(receipt.action_id)}: ${result}`
        : `${actionTitle(receipt.action_id)} finished.`;
    });
  const evidence = evidenceCount > 0
    ? ` Retained ${evidenceCount} evidence candidate${evidenceCount === 1 ? "" : "s"}; verification is still separate.`
    : "";
  return cleanText(
    `Completed ${consumedActions} action${consumedActions === 1 ? "" : "s"}. ${details.join(" ")}${evidence}`,
    2_000
  );
}

export async function runMissionCycle(
  db: Firestore,
  options: RunMissionCycleOptions
) {
  const startedAt = nowIso(options.now);
  const currentTime = createRuntimeClock(options, startedAt);
  const started = await startCycle(db, options, startedAt);
  if (!started) {
    throw new WorkMissionValidationError(
      "Mission cycle was not found or does not match this worker."
    );
  }
  if (started.terminal) {
    // A cycle skipped before it began never reached the provider, so its run is
    // refunded. Any other terminal cycle keeps the charge it already earned.
    if (started.cycle.status === "skipped" && !started.cycle.started_at) {
      await releaseUnstartedCycleUsage(db, {
        userId: started.mission.user_id,
        cycleId: started.cycle.id,
        now: startedAt,
      });
    }
    return { mission: started.mission, cycle: started.cycle };
  }

  // Autopilot cycles are claimed with no actions and plan themselves here, so
  // each wake-up reacts to the state the last one left behind instead of
  // replaying a plan whose receipts are already terminal.
  const autopilotCycle =
    started.mission.autonomy === "autopilot" &&
    started.cycle.action_ids.length === 0;
  let plan: WorkMissionPlan;
  let cycleActionIds = started.cycle.action_ids;
  if (autopilotCycle) {
    const { createAutopilotCyclePlan } = await import("./mission-plan-store");
    plan = await createAutopilotCyclePlan(db, started.mission, {
      cycleId: started.cycle.id,
      now: startedAt,
      isDesktopApp: options.isDesktopApp,
      generate: options.generatePlan,
    });
    cycleActionIds = plan.actions
      .slice(
        0,
        Math.min(
          started.mission.budget.max_actions_per_cycle,
          remainingTotalActions(started.mission)
        )
      )
      .map((action) => action.id);
    await db
      .collection(COLLECTIONS.WORK_MISSION_CYCLES)
      .doc(started.cycle.id)
      .set(
        {
          plan_id: plan.id,
          action_ids: cycleActionIds,
          // Say what it is doing while it does it; the final summary replaces this.
          summary: `Working on: ${plan.summary}${
            plan.actions.length > 0
              ? ` Steps: ${plan.actions
                  .filter((action) => cycleActionIds.includes(action.id))
                  .map((action) => action.title)
                  .join("; ")}.`
              : ""
          }`.slice(0, 1_900),
          updated_at: startedAt,
        },
        { merge: true }
      );
    emitMissionLog({
      event: "mission.autopilot.planned",
      missionId: started.mission.id,
      userId: started.mission.user_id,
      tenantId: started.mission.tenant_id,
      contractVersion: started.mission.version,
      cycleId: started.cycle.id,
      workerId: options.workerId,
      outcome: "planned",
      reason: plan.summary,
      metrics: { actions: cycleActionIds.length },
      at: startedAt,
    });
  } else {
    const planSnapshot = await db
      .collection(COLLECTIONS.WORK_MISSION_CYCLES)
      .doc(started.cycle.plan_id)
      .get();
    const planData = planSnapshot.data();
    if (!planSnapshot.exists || !planData) {
      throw new WorkMissionValidationError("Approved mission plan was not found.");
    }
    plan = normalizePersistedMissionPlan(planSnapshot.id, planData);
    if (
      plan.status !== "approved" ||
      plan.mission_id !== started.mission.id ||
      plan.contract_version !== started.mission.version
    ) {
      throw new WorkMissionValidationError("Approved mission plan is stale.");
    }
  }

  const environment =
    options.toolEnvironment ??
    (options.search
      ? {
          access: resolveMissionCapabilityAccess(
            started.mission.capability_scope,
            {
              availableAbilityIds: ["web-research"],
              availableToolNames: ["searchWeb"],
              connectedMcpServerIds: [],
              availableBrowserDomains:
                started.mission.capability_scope.browser_domains,
              isDesktopApp: false,
            }
          ),
          catalog: [],
          nativeTools: {},
        }
      : await (async () => {
          const { createMissionToolEnvironment } = await import(
            "./mission-tool-catalog"
          );
          return createMissionToolEnvironment(db, started.mission, {
            isDesktopApp: options.isDesktopApp,
            onBrowserSessionUpdate: async (update) => {
              await recordMissionBrowserSessionUpdate(db, {
                ...update,
                userId: started.mission.user_id,
              });
            },
          });
        })());
  const access = environment.access;
  const plannedCycleActions = cycleActionIds.flatMap((actionId) => {
    const action = plan.actions.find((candidate) => candidate.id === actionId);
    return action ? [action] : [];
  });
  const resumeRequest = options.resumeActionRequestId
    ? await readActionRequest(db, options.resumeActionRequestId)
    : null;
  if (options.resumeActionRequestId && !resumeRequest) {
    throw new WorkMissionValidationError("The approved action request was not found.");
  }
  const resumeActionIndex = resumeRequest
    ? plannedCycleActions.findIndex(
        (action) => action.id === resumeRequest.action_id
      )
    : 0;
  if (resumeRequest && resumeActionIndex < 0) {
    throw new WorkMissionValidationError(
      "The approved action is not part of the active mission cycle."
    );
  }
  // A resume begins at the exact paused action. Earlier receipts are retained,
  // never recharged, and never re-executed.
  const resumeAfterIndex = options.resumeAfterActionId
    ? plannedCycleActions.findIndex(
        (action) => action.id === options.resumeAfterActionId
      )
    : -1;
  if (options.resumeAfterActionId && resumeAfterIndex < 0) {
    throw new WorkMissionValidationError(
      "The completed external action is not part of the active mission cycle."
    );
  }
  const plannedActions = resumeRequest
    ? plannedCycleActions.slice(resumeActionIndex)
    : resumeAfterIndex >= 0
      ? plannedCycleActions.slice(resumeAfterIndex + 1)
      : plannedCycleActions;

  // Gates that run before any model or tool call, so a halted or looping
  // mission costs nothing further.
  const halt = await resolveMissionKillSwitch(
    db,
    {
      userId: started.mission.user_id,
      tenantId: started.mission.tenant_id,
      missionId: started.mission.id,
      providerIds: started.mission.capability_scope.mcp_server_ids,
    },
    startedAt
  );
  // Read once per cycle. A failed read is carried through as "unavailable" so
  // the policy refuses rather than running without limits the owner set.
  const boundaries = halt.blocked
    ? undefined
    : await loadMissionBoundaries(db, started.mission.user_id);
  const loopHistory = halt.blocked
    ? []
    : await readMissionLoopHistory(
        db,
        started.mission.id,
        started.mission.version
      );
  const loopVerdict = evaluateMissionLoopGuard(loopHistory);
  const loopGuard =
    !halt.blocked &&
    loopVerdict.tripped &&
    (loopVerdict.recommendation === "pause" ||
      loopVerdict.recommendation === "replan")
      ? {
          reason: loopVerdict.reason ?? "The mission loop guard stopped this cycle.",
          recommendation: loopVerdict.recommendation,
        }
      : null;
  if (halt.blocked || loopGuard) {
    emitMissionLog({
      event: halt.blocked ? "mission.killswitch.blocked" : "mission.loopguard.tripped",
      missionId: started.mission.id,
      userId: started.mission.user_id,
      tenantId: started.mission.tenant_id,
      contractVersion: started.mission.version,
      cycleId: started.cycle.id,
      workerId: options.workerId,
      outcome: "cycle_stopped",
      reason: halt.reason ?? loopGuard?.reason ?? null,
      at: startedAt,
    });
  }
  const selectedActions = halt.blocked || loopGuard ? [] : plannedActions;
  const receiptIds: string[] = [...started.cycle.receipt_ids];
  // Terminal receipts from this cycle, used by the evaluator and the loop
  // guard so both read what executed rather than what was planned.
  const cycleReceipts: WorkMissionActionReceipt[] = [];
  const allEvidence: WorkMissionActionReceipt["evidence"] = [];
  const actionOutputs: Array<Record<string, unknown>> = [];
  let consumedActions = 0;
  let consumedModelCostCents = 0;
  let consumedExternalSpendCents = 0;
  let failedAction = false;
  let policyDenied = false;
  let budgetBlocked: string | null = null;
  let budgetBlockedDimension: string | null = null;
  let midCycleHalt: string | null = null;
  let connectorCalls = 0;
  // Resolved lazily and only once: most cycles never touch a local device, and
  // an absent device must fail the scope check rather than pick one at random.
  let resolvedDeviceId: string | null | undefined;
  const resolveLocalDeviceId = async () => {
    if (resolvedDeviceId !== undefined) return resolvedDeviceId;
    if (options.localDeviceId !== undefined) {
      resolvedDeviceId = options.localDeviceId;
      return resolvedDeviceId;
    }
    try {
      const { listPairedDevices } = await import("./pairing");
      const devices = await listPairedDevices(db, started.mission.user_id);
      const device = devices.find(
        (candidate) => candidate.status === "active" && candidate.local_runtime
      );
      resolvedDeviceId = device?.id ?? null;
    } catch {
      resolvedDeviceId = null;
    }
    return resolvedDeviceId;
  };
  const search: MissionSearch =
    options.search ??
    ((query, limit, searchType) =>
      performWebSearch(query, limit, searchType));

  for (const action of selectedActions) {
    const actionStartedAt = currentTime();
    // The cycle-start gate above only covers the first action. An operator stop
    // or a user pause raised while this cycle is running must also stop the
    // actions that have not started yet, so the switch is re-read between them.
    if (consumedActions > 0) {
      const midHalt = await resolveMissionKillSwitch(
        db,
        {
          userId: started.mission.user_id,
          tenantId: started.mission.tenant_id,
          missionId: started.mission.id,
          providerIds: started.mission.capability_scope.mcp_server_ids,
        },
        actionStartedAt
      );
      if (midHalt.blocked) {
        midCycleHalt = midHalt.reason;
        emitMissionLog({
          event: "mission.killswitch.blocked",
          level: "warn",
          missionId: started.mission.id,
          userId: started.mission.user_id,
          tenantId: started.mission.tenant_id,
          contractVersion: started.mission.version,
          cycleId: started.cycle.id,
          actionId: action.id,
          workerId: options.workerId,
          outcome: "cycle_stopped",
          reason: midHalt.reason,
          at: actionStartedAt,
        });
        break;
      }
    }
    // Every budget dimension is accounted separately, and charged before the
    // action runs rather than after it has already spent.
    const budget = accountMissionBudget(
      {
        budget: started.mission.budget,
        // Without the schedule a continuous mission would be held to the
        // lifetime ceilings it is exempt from.
        schedule: started.mission.schedule,
        usage: {
          ...started.mission.usage,
          actions: started.mission.usage.actions + consumedActions,
          model_cost_cents:
            started.mission.usage.model_cost_cents + consumedModelCostCents,
          external_spend_cents:
            started.mission.usage.external_spend_cents +
            consumedExternalSpendCents,
        },
      },
      {
        actions: 1,
        modelCostCents: action.estimated_model_cost_cents,
        externalSpendCents: action.external_spend_cents,
        connectorCalls: action.mcp_server_id ? 1 : 0,
      },
      {
        connectorCalls,
        // The cycle budget is a claim-time gate; this cycle is already counted.
        ignoreDimensions: ["cycles", "runtime_minutes"],
      }
    );
    if (budget.blocked) {
      budgetBlocked = budget.reason;
      budgetBlockedDimension = budget.blockedDimension;
      emitMissionLog({
        event: "mission.budget.consumed",
        level: "warn",
        missionId: started.mission.id,
        userId: started.mission.user_id,
        tenantId: started.mission.tenant_id,
        contractVersion: started.mission.version,
        cycleId: started.cycle.id,
        actionId: action.id,
        workerId: options.workerId,
        outcome: "blocked",
        reason: budget.reason,
        at: actionStartedAt,
      });
      break;
    }
    const missionAction = {
      id: action.id,
      cycleId: started.cycle.id,
      capabilityId: action.capability_id,
      toolName: action.tool_name,
      mcpServerId: action.mcp_server_id,
      operationName: action.operation_name,
      risk: action.risk,
      riskSource: action.mcp_server_id
        ? ("connector_manifest" as const)
        : ("native_registry" as const),
      destination: action.destination,
      arguments: action.parameters,
      modelCostCents: action.estimated_model_cost_cents,
      externalSpendCents: action.external_spend_cents,
    };
    const policy = evaluateMissionActionPolicy({
      mission: {
        ...started.mission,
        usage: {
          ...started.mission.usage,
          actions: started.mission.usage.actions + consumedActions,
          model_cost_cents:
            started.mission.usage.model_cost_cents +
            consumedModelCostCents,
          external_spend_cents:
            started.mission.usage.external_spend_cents +
            consumedExternalSpendCents,
        },
      },
      access,
      workerId: options.workerId,
      now: actionStartedAt,
      action: missionAction,
      boundaries,
    });
    const receiptId = `mission-receipt_${policy.actionDigest}`;
    const receiptBase = normalizeMissionActionReceipt(receiptId, {
      user_id: started.mission.user_id,
      tenant_id: started.mission.tenant_id,
      mission_id: started.mission.id,
      cycle_id: started.cycle.id,
      action_id: action.id,
      contract_version: started.mission.version,
      capability_id: action.capability_id,
      tool_name: action.tool_name,
      mcp_server_id: action.mcp_server_id,
      operation_name: action.operation_name,
      risk: policy.action.risk,
      action_digest: policy.actionDigest,
      idempotency_key: `mission:${started.mission.id}:cycle:${started.cycle.id}:action:${action.id}`,
      status:
        policy.decision === "allow"
          ? "started"
          : policy.decision === "require_approval"
            ? "awaiting_approval"
            : "denied",
      approval_request_id:
        policy.decision === "require_approval"
          ? safeDocId("mission-approval", policy.actionDigest).slice(0, 240)
          : null,
      input_summary: `${action.tool_name ?? `${action.mcp_server_id}/${action.operation_name}`}: ${compactJson(action.parameters, 850)}`,
      output_summary:
        policy.decision === "deny"
          ? "The action was denied before execution."
          : policy.decision === "require_approval"
            ? "Execution is paused until the mission owner reviews this exact action."
            : null,
      evidence: [],
      policy_reasons: policy.reasons,
      error:
        policy.decision === "deny"
          ? "Mission policy denied the proposed action."
          : null,
      started_at: actionStartedAt,
      finished_at:
        policy.decision === "deny" ? actionStartedAt : null,
      created_at: actionStartedAt,
      updated_at: actionStartedAt,
    });
    const prepared = await prepareReceipt(db, receiptBase);
    if (!receiptIds.includes(prepared.id)) receiptIds.push(prepared.id);
    if (prepared.status === "succeeded") {
      cycleReceipts.push(prepared);
      consumedActions += 1;
      consumedModelCostCents += action.estimated_model_cost_cents;
      consumedExternalSpendCents += action.external_spend_cents;
      allEvidence.push(...prepared.evidence);
      continue;
    }
    if (prepared.status === "failed" || prepared.status === "denied") {
      cycleReceipts.push(prepared);
      if (prepared.status === "failed") {
        consumedActions += 1;
        consumedModelCostCents += action.estimated_model_cost_cents;
      }
      failedAction = prepared.status === "failed";
      policyDenied = prepared.status === "denied";
      break;
    }
    if (policy.decision === "deny") {
      policyDenied = true;
      break;
    }

    if (policy.decision === "require_approval") {
      const requestId = safeDocId(
        "mission-approval",
        policy.actionDigest
      ).slice(0, 240);
      const currentRequest = await readActionRequest(db, requestId);
      const request =
        currentRequest ??
        createMissionActionRequest(requestId, started.mission, policy, {
          now: actionStartedAt,
          ttlMinutes: 15,
        });
      if (request.status === "pending") {
        return pauseMissionForActionApproval(db, {
          mission: started.mission,
          cycle: started.cycle,
          request,
          receiptId: prepared.id,
          receiptIds,
          consumedActions,
          consumedModelCostCents,
          consumedExternalSpendCents,
          workerId: options.workerId,
          now: actionStartedAt,
        });
      }
      if (request.status === "rejected") {
        const deniedReceipt: WorkMissionActionReceipt = {
          ...prepared,
          status: "denied",
          output_summary: "The mission owner rejected this action.",
          error: "Action rejected by the mission owner.",
          finished_at: actionStartedAt,
          updated_at: actionStartedAt,
        };
        await persistTerminalReceipt(db, deniedReceipt);
        cycleReceipts.push(deniedReceipt);
        policyDenied = true;
        break;
      }
      if (request.status !== "approved") {
        const deniedReceipt: WorkMissionActionReceipt = {
          ...prepared,
          status: "denied",
          output_summary: `Approval is no longer usable (${request.status}).`,
          error: "Exact action approval is unavailable.",
          finished_at: actionStartedAt,
          updated_at: actionStartedAt,
        };
        await persistTerminalReceipt(db, deniedReceipt);
        cycleReceipts.push(deniedReceipt);
        policyDenied = true;
        break;
      }
      await consumeApprovedActionRequest(
        db,
        request.id,
        started.mission,
        policy.action,
        options.workerId,
        actionStartedAt
      );
    }

    consumedActions += 1;
    consumedModelCostCents += action.estimated_model_cost_cents;
    consumedExternalSpendCents += action.external_spend_cents;
    if (action.mcp_server_id) connectorCalls += 1;

    // Work that finishes outside Rearvy parks the cycle instead of guessing.
    // Starting a browser session or queueing a device job is not completion.
    const backend = resolveMissionExecutionBackend(action);
    if (isExternalMissionBackend(backend)) {
      const scopeVerdict =
        backend === "local_device"
          ? evaluateMissionLocalScope(
              { tool_name: action.tool_name, parameters: action.parameters },
              {
                localFolderIds: access.localFolderIds,
                allowedToolNames: access.allowedToolNames,
                deviceId: await resolveLocalDeviceId(),
              }
            )
          : evaluateMissionBrowserScope(
              { parameters: action.parameters, destination: action.destination },
              access
            );
      if (!scopeVerdict.allowed) {
        const deniedReceipt: WorkMissionActionReceipt = {
          ...prepared,
          status: "denied",
          output_summary: scopeVerdict.reason,
          error: scopeVerdict.reason,
          finished_at: actionStartedAt,
          updated_at: actionStartedAt,
        };
        await persistTerminalReceipt(db, deniedReceipt);
        cycleReceipts.push(deniedReceipt);
        policyDenied = true;
        break;
      }
      if (backend === "local_device") {
        const deviceId = await resolveLocalDeviceId();
        const dispatch = await dispatchLocalMissionAction(db, {
          userId: started.mission.user_id,
          missionId: started.mission.id,
          cycleId: started.cycle.id,
          actionId: action.id,
          receiptId: prepared.id,
          deviceId: deviceId as string,
          jobType:
            action.tool_name === "runTerminalCommand"
              ? "terminal"
              : "desktop_workflow",
          parameters: action.parameters,
          toolName: action.tool_name,
          now: actionStartedAt,
        });
        const waitingReceipt: WorkMissionActionReceipt = {
          ...prepared,
          status: "waiting_external",
          external_job_id: dispatch.jobId,
          output_summary: dispatch.summary,
          error: null,
          updated_at: actionStartedAt,
        };
        await prepareReceipt(db, waitingReceipt);
        emitMissionLog({
          event: "mission.action.waiting_external",
          missionId: started.mission.id,
          userId: started.mission.user_id,
          tenantId: started.mission.tenant_id,
          contractVersion: started.mission.version,
          cycleId: started.cycle.id,
          actionId: action.id,
          receiptId: prepared.id,
          workerId: options.workerId,
          outcome: "dispatched",
          reason: dispatch.summary,
          at: actionStartedAt,
        });
        return pauseMissionForExternalAction(db, {
          mission: started.mission,
          cycle: started.cycle,
          receipt: waitingReceipt,
          receiptIds,
          backend,
          jobId: dispatch.jobId,
          consumedActions,
          consumedModelCostCents,
          consumedExternalSpendCents,
          workerId: options.workerId,
          now: actionStartedAt,
          leaseExpiresAt: new Date(
            new Date(actionStartedAt).getTime() + EXTERNAL_WAIT_MINUTES * 60_000
          ).toISOString(),
        });
      }
    }

    let result: unknown = null;
    let executionError: string | null = null;
    try {
      if (options.search && action.tool_name === "searchWeb") {
        const query = cleanText(action.parameters.query, 350);
        const limitValue = Number(action.parameters.limit ?? 5);
        const searchTypeValue = cleanText(
          action.parameters.searchType ?? action.parameters.search_type,
          30
        ) as SearchType;
        if (!query) {
          throw new WorkMissionValidationError("Web search query is required.");
        }
        result = await search(
          query,
          Number.isInteger(limitValue)
            ? Math.min(Math.max(limitValue, 1), 5)
            : 5,
          searchTypeValue || "general"
        );
      } else if (action.tool_name) {
        const tool = environment.nativeTools[action.tool_name];
        if (!tool) {
          throw new WorkMissionValidationError(
            `Mission tool '${action.tool_name}' is no longer available.`
          );
        }
        result = await executeNativeTool(
          tool,
          action.parameters,
          `mission:${started.cycle.id}:${action.id}`
        );
      } else if (action.mcp_server_id && action.operation_name) {
        const invocation = await (options.invokeMcp ?? invokeMcpTool)({
          userId: started.mission.user_id,
          serverId: action.mcp_server_id,
          toolName: action.operation_name,
          arguments: action.parameters,
          isDesktopApp: options.isDesktopApp,
          maxAttempts: action.risk === "read" ? 3 : 1,
        });
        result = invocation.output;
      } else {
        throw new WorkMissionValidationError(
          "The planned action has no executable tool identity."
        );
      }
    } catch (error) {
      executionError =
        error instanceof Error ? cleanText(error.message, 1_000) : "Tool execution failed.";
    }
    const actionFinishedAt = currentTime();
    if (backend === "browser" && executionError === null) {
      const browserSession = browserMissionToolResult(result);
      if (!browserSession) {
        executionError =
          "The browser tool did not return a valid session identifier for reconciliation.";
      } else {
        try {
          await recordMissionBrowserSessionUpdate(db, {
            sessionId: browserSession.sessionId,
            userId: started.mission.user_id,
            status: browserSession.status,
            finalUrl: browserSession.finalUrl,
            summary: browserSession.summary,
            error: browserSession.error,
            result: browserSession.result,
          });
          const jobId = await bindMissionBrowserSession(db, {
            sessionId: browserSession.sessionId,
            userId: started.mission.user_id,
            missionId: started.mission.id,
            cycleId: started.cycle.id,
            receiptId: prepared.id,
            actionId: action.id,
            now: actionFinishedAt,
          });

          if (browserSession.status === "running" || browserSession.status === "starting") {
            const waitingReceipt: WorkMissionActionReceipt = {
              ...prepared,
              status: "waiting_external",
              external_job_id: jobId,
              output_summary:
                browserSession.summary ??
                "A browser session was started and is waiting for a terminal result.",
              error: null,
              updated_at: actionFinishedAt,
            };
            await prepareReceipt(db, waitingReceipt);
            emitMissionLog({
              event: "mission.action.waiting_external",
              missionId: started.mission.id,
              userId: started.mission.user_id,
              tenantId: started.mission.tenant_id,
              contractVersion: started.mission.version,
              cycleId: started.cycle.id,
              actionId: action.id,
              receiptId: prepared.id,
              workerId: options.workerId,
              outcome: "dispatched",
              reason: waitingReceipt.output_summary,
              at: actionFinishedAt,
            });
            return pauseMissionForExternalAction(db, {
              mission: started.mission,
              cycle: started.cycle,
              receipt: waitingReceipt,
              receiptIds,
              backend,
              jobId,
              consumedActions,
              consumedModelCostCents,
              consumedExternalSpendCents,
              workerId: options.workerId,
              now: actionFinishedAt,
              leaseExpiresAt: new Date(
                new Date(actionFinishedAt).getTime() + EXTERNAL_WAIT_MINUTES * 60_000
              ).toISOString(),
            });
          }

          if (browserSession.status === "failed" || browserSession.status === "canceled") {
            executionError =
              browserSession.error ??
              (browserSession.status === "canceled"
                ? "The browser session was canceled before completion."
                : "The browser session failed before completion.");
          }
        } catch (error) {
          executionError =
            error instanceof Error
              ? cleanText(error.message, 1_000)
              : "Browser session tracking failed.";
        }
      }
    }
    const evidence =
      options.search &&
      action.tool_name === "searchWeb" &&
      result &&
      typeof result === "object" &&
      "results" in result &&
      Array.isArray(result.results)
        ? sanitizeEvidence(result.results as SearchResult["results"])
        : extractEvidenceFromToolOutput(result);
    const succeeded = executionError === null && toolOutputSucceeded(result);
    const terminalReceipt: WorkMissionActionReceipt = {
      ...prepared,
      status: succeeded ? "succeeded" : "failed",
      output_summary: executionError ?? outputSummary(result),
      evidence,
      error: succeeded
        ? null
        : executionError ?? (outputSummary(result) || "Tool execution failed."),
      finished_at: actionFinishedAt,
      updated_at: actionFinishedAt,
    };
    await persistTerminalReceipt(db, terminalReceipt);
    cycleReceipts.push(terminalReceipt);
    if (succeeded) {
      allEvidence.push(...evidence);
      actionOutputs.push({
        action_id: action.id,
        capability_id: action.capability_id,
        tool_name: action.tool_name,
        mcp_server_id: action.mcp_server_id,
        operation_name: action.operation_name,
        risk: action.risk,
        output: sanitizeToolValue(result),
      });
    } else {
      failedAction = true;
      break;
    }
  }

  const finishedAt = currentTime();

  const uniqueEvidence = Array.from(
    new Map(allEvidence.map((item) => [item.url, item])).values()
  );
  const artifactId = uniqueEvidence.length || actionOutputs.length
    ? safeDocId("mission-execution", started.cycle.id).slice(0, 240)
    : null;
  if (artifactId) {
    await db.collection(COLLECTIONS.WORK_ARTIFACTS).doc(artifactId).set({
      user_id: started.mission.user_id,
      chat_id: null,
      agent_id: null,
      team_id: null,
      run_id: started.cycle.id,
      title: `${started.mission.title} mission cycle`,
      artifact_type: "mission_execution",
      payload: {
        mission_id: started.mission.id,
        cycle_id: started.cycle.id,
        contract_version: started.mission.version,
        verification: "action_receipts_and_evidence",
        note: "Tool output and evidence remain estimated progress unless the mission's verification method confirms the external result.",
        actions: actionOutputs,
        results: uniqueEvidence,
      },
      created_at: finishedAt,
      updated_at: finishedAt,
    });
  }

  const missionRef = db
    .collection(COLLECTIONS.WORK_MISSIONS)
    .doc(started.mission.id);
  const cycleRef = db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .doc(started.cycle.id);
  const slotRef = db
    .collection(COLLECTIONS.WORK_SCHEDULER_LEASES)
    .doc(started.cycle.user_slot_id);

  const finalized = await db.runTransaction(async (transaction) => {
    const [missionSnapshot, cycleSnapshot] = await Promise.all([
      transaction.get(missionRef),
      transaction.get(cycleRef),
    ]);
    const missionData = missionSnapshot.data();
    const cycleData = cycleSnapshot.data();
    if (!missionSnapshot.exists || !missionData || !cycleSnapshot.exists || !cycleData) {
      throw new WorkMissionValidationError(
        "Mission state disappeared before cycle finalization."
      );
    }
    const current = normalizeWorkMissionDocument(
      missionSnapshot.id,
      missionData
    );
    const currentCycle = normalizeMissionCycle(cycleSnapshot.id, cycleData);
    if (
      current.status !== "running" ||
      current.lease_owner !== options.workerId ||
      current.version !== started.cycle.contract_version
    ) {
      const skipped: WorkMissionCycle = {
        ...currentCycle,
        status: "skipped",
        receipt_ids: receiptIds,
        artifact_id: artifactId,
        summary: "Cycle results were retained, but mission authority was revoked before finalization.",
        error: null,
        updated_at: finishedAt,
        finished_at: finishedAt,
      };
      transaction.set(cycleRef, persisted(skipped));
      transaction.set(
        slotRef,
        {
          status: "released",
          expires_at: finishedAt,
          updated_at: finishedAt,
        },
        { merge: true }
      );
      return { mission: current, cycle: skipped };
    }

    const evaluation = evaluateMissionOutcome({
      mission: current,
      receipts: cycleReceipts,
    });
    const progress = {
      successMetrics: evaluation.metrics,
      progressed: evaluation.progressed,
    };
    const noProgressCycles = progress.progressed
      ? 0
      : current.no_progress_cycles + 1;
    const consecutiveFailures = failedAction
      ? current.consecutive_failures + 1
      : 0;
    const usage = {
      ...current.usage,
      actions: current.usage.actions + consumedActions,
      model_cost_cents:
        current.usage.model_cost_cents + consumedModelCostCents,
      external_spend_cents:
        current.usage.external_spend_cents + consumedExternalSpendCents,
      runtime_minutes:
        current.usage.runtime_minutes +
        Math.max(
          0,
          (new Date(finishedAt).getTime() -
            new Date(currentCycle.started_at ?? startedAt).getTime()) /
            60_000
        ),
    };
    const verifiedComplete = evaluation.verifiedComplete;
    const continuous = isContinuousMission(current);
    // A continuous worker only stops for a model-spend ceiling its owner set.
    // Cycle, action and runtime counts, and the stall and failure streaks, make
    // it back off and change approach instead (see `continuous-mode.ts`).
    const budgetReached = continuous
      ? modelBudgetReached(usage, current.budget) ||
        budgetBlockedDimension === "model_cost_cents"
      : usage.cycles >= current.budget.max_cycles ||
        usage.actions >= current.budget.max_total_actions ||
        usage.runtime_minutes >= current.budget.max_runtime_minutes ||
        modelBudgetReached(usage, current.budget) ||
        Boolean(budgetBlocked);
    const noProgressLimitReached =
      !continuous &&
      noProgressCycles >= current.stop_conditions.max_no_progress_cycles;
    const failureLimitReached =
      !continuous &&
      consecutiveFailures >= current.stop_conditions.max_consecutive_failures;
    const leaseExpired = current.lease_expires_at
      ? current.lease_expires_at <= finishedAt
      : true;
    const outcome: CycleOutcome = {
      verifiedComplete,
      policyDenied,
      leaseExpired,
      budgetReached,
      noProgressLimitReached,
      failureLimitReached,
      failedAction,
      operatorHalt: halt.blocked ? halt.reason : midCycleHalt,
      loopGuard,
    };
    const targetStatus = continuous
      ? continuousCycleStatus({
          verifiedComplete,
          operatorHalt: outcome.operatorHalt,
          budgetReached,
          deadlinePassed: Boolean(
            current.stop_conditions.deadline_at &&
              current.stop_conditions.deadline_at <= finishedAt
          ),
        })
      : resolveMissionStatus(outcome, current.schedule.mode);
    const statusMessage = resolveMissionStatusMessage(outcome, continuous);
    const updatedMission: WorkMission = {
      ...transitionWorkMission(current, targetStatus, finishedAt),
      success_metrics: progress.successMetrics,
      usage,
      consecutive_failures: consecutiveFailures,
      no_progress_cycles: noProgressCycles,
      last_error: statusMessage,
      next_wake_at:
        targetStatus === "sleeping"
          ? nextWakeAt(
              { ...current, consecutive_failures: consecutiveFailures },
              finishedAt,
              {
                consecutiveFailures,
                noProgressCycles,
              }
            )
          : null,
      active_cycle_id: null,
      lease_owner: null,
      lease_expires_at: null,
    };
    const completedCycle: WorkMissionCycle = {
      ...currentCycle,
      status:
        failedAction || policyDenied || leaseExpired
          ? "failed"
          : outcome.operatorHalt || outcome.loopGuard
            ? "skipped"
            : "completed",
      receipt_ids: receiptIds,
      artifact_id: artifactId,
      summary: resolveCycleSummary(
        outcome,
        consumedActions,
        uniqueEvidence.length,
        cycleReceipts,
        plan
      ),
      error:
        failedAction || policyDenied || leaseExpired
          ? statusMessage
          : null,
      updated_at: finishedAt,
      finished_at: finishedAt,
    };
    transaction.set(missionRef, persisted(updatedMission));
    transaction.set(cycleRef, persisted(completedCycle));
    transaction.set(
      slotRef,
      {
        status: "released",
        expires_at: finishedAt,
        updated_at: finishedAt,
      },
      { merge: true }
    );
    return { mission: updatedMission, cycle: completedCycle };
  });

  // Loop history and mission memory are written from receipts after the cycle
  // is finalized. Neither can widen authority, so a failure here must not fail
  // a cycle that already did real work.
  try {
    await appendMissionLoopSignal(db, {
      missionId: started.mission.id,
      userId: started.mission.user_id,
      contractVersion: started.mission.version,
      signal: buildMissionLoopSignal({
        cycleId: started.cycle.id,
        actionDigests: cycleReceipts.map((receipt) => receipt.action_digest),
        failed: failedAction || policyDenied,
        errorMessage:
          cycleReceipts.find((receipt) => receipt.error)?.error ?? null,
        progressed: finalized.mission.no_progress_cycles === 0,
      }),
      now: finishedAt,
    });
    const { buildMissionEpisode } = await import("./mission-memory");
    const episode = buildMissionEpisode({
      missionId: started.mission.id,
      cycleId: started.cycle.id,
      userId: started.mission.user_id,
      tenantId: started.mission.tenant_id,
      contractVersion: started.mission.version,
      receipts: cycleReceipts,
      evaluation: evaluateMissionOutcome({
        mission: finalized.mission,
        receipts: cycleReceipts,
      }),
      now: finishedAt,
    });
    const { id: episodeId, ...episodeDocument } = episode;
    await db
      .collection(COLLECTIONS.WORK_MISSION_MEMORIES)
      .doc(episodeId)
      .set(episodeDocument);
  } catch {
    // Memory is best-effort; the receipts remain the record of what happened.
  }

  emitMissionLog({
    event: "mission.cycle.finished",
    level: finalized.cycle.status === "failed" ? "warn" : "info",
    missionId: started.mission.id,
    userId: started.mission.user_id,
    tenantId: started.mission.tenant_id,
    contractVersion: started.mission.version,
    cycleId: started.cycle.id,
    workerId: options.workerId,
    outcome: finalized.cycle.status,
    reason: finalized.mission.last_error,
    metrics: {
      actions: consumedActions,
      connector_calls: connectorCalls,
      evidence_items: uniqueEvidence.length,
      model_cost_cents: consumedModelCostCents,
    },
    at: finishedAt,
  });

  // A worker whose tasks keep running without achieving anything has earned its
  // retirement. Best effort, after the cycle is safely recorded: it can never
  // fail, delay or alter the cycle that triggered it.
  if (
    finalized.mission.coworker_id &&
    finalized.mission.no_progress_cycles >= CULL_AFTER_IDLE_CYCLES
  ) {
    try {
      const { cullUselessWorkers } = await import("./coworkers/coworker-handoff");
      await cullUselessWorkers(db, finalized.mission.user_id);
    } catch {
      // The next cycle checks again.
    }
  }

  return finalized;
}

/**
 * Reconciles a cycle that is waiting on browser or paired-device work.
 *
 * Until the external side reports a terminal result the cycle stays parked. Once
 * it does, the receipt becomes terminal and the cycle resumes at the next
 * unexecuted action — never re-running the external one, because its receipt is
 * already terminal and idempotent.
 */
export async function reconcileMissionExternalAction(
  db: Firestore,
  options: {
    missionId: string;
    cycleId: string;
    workerId: string;
    now?: string;
    timedOut?: boolean;
    search?: MissionSearch;
    toolEnvironment?: MissionToolEnvironment;
    isDesktopApp?: boolean;
    localDeviceId?: string | null;
  }
) {
  const now = nowIso(options.now);
  const missionRef = db.collection(COLLECTIONS.WORK_MISSIONS).doc(options.missionId);
  const cycleRef = db
    .collection(COLLECTIONS.WORK_MISSION_CYCLES)
    .doc(options.cycleId);
  const [missionSnapshot, cycleSnapshot] = await Promise.all([
    missionRef.get(),
    cycleRef.get(),
  ]);
  const missionData = missionSnapshot.data();
  const cycleData = cycleSnapshot.data();
  if (!missionSnapshot.exists || !missionData || !cycleSnapshot.exists || !cycleData) {
    throw new WorkMissionValidationError(
      "The waiting mission cycle was not found."
    );
  }
  const mission = normalizeWorkMissionDocument(missionSnapshot.id, missionData);
  const cycle = normalizeMissionCycle(cycleSnapshot.id, cycleData);
  if (
    cycle.mission_id !== mission.id ||
    cycle.worker_id !== options.workerId ||
    cycle.status !== "waiting_external" ||
    !cycle.external_job_id ||
    !cycle.external_receipt_id
  ) {
    return { mission, cycle, resumed: false as const };
  }

  const receiptSnapshot = await db
    .collection(COLLECTIONS.WORK_ACTION_RECEIPTS)
    .doc(cycle.external_receipt_id)
    .get();
  const receiptData = receiptSnapshot.data();
  if (!receiptSnapshot.exists || !receiptData) {
    throw new WorkMissionValidationError(
      "The waiting action receipt was not found."
    );
  }
  const receipt = normalizeMissionActionReceipt(
    receiptSnapshot.id,
    receiptData
  );

  const reconciliation =
    cycle.external_backend === "browser"
      ? reconcileBrowserSessionState(
          await readMissionBrowserSession(db, {
            userId: mission.user_id,
            jobId: cycle.external_job_id,
          }),
          {
            access: mission.capability_scope.browser_access,
            domains: mission.capability_scope.browser_domains,
          },
          { timedOut: options.timedOut }
        )
      : await reconcileLocalMissionAction(db, {
          userId: mission.user_id,
          jobId: cycle.external_job_id,
          timedOut: options.timedOut,
        });
  if (reconciliation.disposition === "waiting_external") {
    return { mission, cycle, resumed: false as const };
  }

  const succeeded = reconciliation.disposition === "completed";
  const terminalReceipt: WorkMissionActionReceipt = {
    ...receipt,
    status: succeeded ? "succeeded" : "failed",
    output_summary: reconciliation.summary,
    evidence: succeeded
      ? extractEvidenceFromToolOutput(reconciliation.output)
      : [],
    error: reconciliation.error,
    finished_at: now,
    updated_at: now,
  };
  await persistTerminalReceipt(db, terminalReceipt);
  emitMissionLog({
    event: "mission.action.finished",
    level: succeeded ? "info" : "warn",
    missionId: mission.id,
    userId: mission.user_id,
    tenantId: mission.tenant_id,
    contractVersion: mission.version,
    cycleId: cycle.id,
    actionId: receipt.action_id,
    receiptId: receipt.id,
    workerId: options.workerId,
    outcome: terminalReceipt.status,
    reason: reconciliation.error ?? reconciliation.summary,
    at: now,
  });

  const leaseExpiresAt = new Date(
    new Date(now).getTime() + 5 * 60 * 1_000
  ).toISOString();
  const resumed = await db.runTransaction(async (transaction) => {
    const [currentMission, currentCycle] = await Promise.all([
      transaction.get(missionRef),
      transaction.get(cycleRef),
    ]);
    const currentMissionData = currentMission.data();
    const currentCycleData = currentCycle.data();
    if (!currentMissionData || !currentCycleData) return false;
    const liveMission = normalizeWorkMissionDocument(
      currentMission.id,
      currentMissionData
    );
    const liveCycle = normalizeMissionCycle(currentCycle.id, currentCycleData);
    if (
      liveMission.status !== "waiting_external" ||
      liveMission.lease_owner !== options.workerId ||
      liveCycle.status !== "waiting_external"
    ) {
      return false;
    }
    transaction.set(
      missionRef,
      persisted({
        ...transitionWorkMission(liveMission, "running", now),
        lease_expires_at: leaseExpiresAt,
      })
    );
    transaction.set(
      cycleRef,
      persisted({
        ...liveCycle,
        status: "running",
        lease_expires_at: leaseExpiresAt,
        updated_at: now,
      })
    );
    return true;
  });
  if (!resumed) {
    return { mission, cycle, resumed: false as const };
  }

  const result = await runMissionCycle(db, {
    missionId: options.missionId,
    cycleId: options.cycleId,
    workerId: options.workerId,
    now,
    search: options.search,
    toolEnvironment: options.toolEnvironment,
    isDesktopApp: options.isDesktopApp,
    localDeviceId: options.localDeviceId,
    resumeAfterActionId: receipt.action_id,
  });
  return { ...result, resumed: true as const };
}

export async function processMissionCycleEvent(
  db: Firestore,
  event: AgentEvent
) {
  const missionId =
    typeof event.payload.missionId === "string"
      ? event.payload.missionId
      : null;
  const cycleId =
    typeof event.payload.cycleId === "string" ? event.payload.cycleId : null;
  const workerId =
    typeof event.payload.workerId === "string" ? event.payload.workerId : null;
  if (!missionId || !cycleId || !workerId) {
    throw new WorkMissionValidationError(
      "Mission cycle event is missing its mission, cycle, or worker identifier."
    );
  }
  const result = await runMissionCycle(db, { missionId, cycleId, workerId });
  await notifyAgentCycle(db, result.mission, result.cycle);
  return {
    summary: result.cycle.summary ?? "Mission cycle processed.",
    missionId,
    cycleId,
    status: result.cycle.status,
    artifactId: result.cycle.artifact_id,
  };
}
