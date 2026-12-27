import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import type { WorkActionRequest, WorkMission } from "@/lib/firebase/schema";
import { WorkMissionValidationError } from "./missions";
import {
  canonicalMissionActionPayload,
  digestMissionAction,
  type MissionAction,
  type MissionPolicyDecision,
  type NormalizedMissionAction,
} from "./mission-policy";

function parseNow(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) {
    throw new WorkMissionValidationError("Approval timestamp is invalid.");
  }
  return date;
}

const approvalIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/);
const approvalRequestSchema = z
  .object({
    user_id: approvalIdSchema,
    tenant_id: approvalIdSchema,
    mission_id: approvalIdSchema,
    cycle_id: approvalIdSchema.nullable(),
    action_id: approvalIdSchema,
    contract_version: z.number().int().min(1),
    capability_id: approvalIdSchema,
    tool_name: approvalIdSchema.nullable(),
    mcp_server_id: approvalIdSchema.nullable(),
    operation_name: approvalIdSchema.nullable(),
    risk: z.enum([
      "read",
      "draft",
      "write",
      "publish",
      "financial",
      "destructive",
      "credential",
      "admin",
    ]),
    destination: z.string().max(1_000).nullable(),
    model_cost_cents: z.number().int().min(0),
    external_spend_cents: z.number().int().min(0),
    action_payload: z.record(z.string(), z.unknown()),
    action_digest: z.string().regex(/^[a-f0-9]{64}$/),
    status: z.enum([
      "pending",
      "approved",
      "rejected",
      "expired",
      "consumed",
      "canceled",
    ]),
    reason: z.string().max(1_000),
    expires_at: z.string().datetime({ offset: true }),
    created_at: z.string().datetime({ offset: true }),
    updated_at: z.string().datetime({ offset: true }),
    approved_at: z.string().datetime({ offset: true }).nullable(),
    approved_by_user_id: approvalIdSchema.nullable(),
    rejected_at: z.string().datetime({ offset: true }).nullable(),
    rejected_by_user_id: approvalIdSchema.nullable(),
    consumed_at: z.string().datetime({ offset: true }).nullable(),
    consumed_by_worker_id: approvalIdSchema.nullable(),
  })
  .strict();

export function normalizeMissionActionRequest(
  id: string,
  input: unknown
): WorkActionRequest {
  const document =
    input && typeof input === "object" && !Array.isArray(input)
      ? Object.fromEntries(
          Object.entries(input as Record<string, unknown>).filter(
            ([key]) => key !== "id"
          )
        )
      : input;
  const parsed = approvalRequestSchema.safeParse(document);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new WorkMissionValidationError(
      `approval.${issue?.path.join(".") || "record"}: ${issue?.message || "Invalid action approval request."}`
    );
  }
  return { id: approvalIdSchema.parse(id), ...parsed.data };
}

function approvalDigest(
  mission: Pick<WorkMission, "id" | "version">,
  action: MissionAction | NormalizedMissionAction,
  expiresAt: string
) {
  const canonical = canonicalMissionActionPayload(mission, action);
  return createHash("sha256")
    .update(canonical.serialized, "utf8")
    .update("\n", "utf8")
    .update(expiresAt, "utf8")
    .digest("hex");
}

function equalDigest(left: string, right: string) {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) {
    return false;
  }
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

export function createMissionActionRequest(
  requestId: string,
  mission: WorkMission,
  policyDecision: MissionPolicyDecision,
  options: { now?: string; ttlMinutes?: number } = {}
): WorkActionRequest {
  if (policyDecision.decision !== "require_approval") {
    throw new WorkMissionValidationError(
      "Only an action requiring approval can create an approval request."
    );
  }
  if (
    policyDecision.actionDigest !==
    digestMissionAction(mission, policyDecision.action)
  ) {
    throw new WorkMissionValidationError(
      "The policy decision action digest is inconsistent."
    );
  }

  const now = parseNow(options.now);
  const ttlMinutes = options.ttlMinutes ?? 15;
  if (!Number.isInteger(ttlMinutes) || ttlMinutes < 1 || ttlMinutes > 1_440) {
    throw new WorkMissionValidationError(
      "Approval lifetime must be between 1 and 1440 minutes."
    );
  }
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000).toISOString();
  const canonical = canonicalMissionActionPayload(
    mission,
    policyDecision.action
  );
  if (
    typeof canonical.payload !== "object" ||
    canonical.payload === null ||
    Array.isArray(canonical.payload)
  ) {
    throw new WorkMissionValidationError("Canonical action payload is invalid.");
  }

  return {
    id: requestId,
    user_id: mission.user_id,
    tenant_id: mission.tenant_id,
    mission_id: mission.id,
    cycle_id: policyDecision.action.cycleId ?? null,
    action_id: policyDecision.action.id,
    contract_version: mission.version,
    capability_id: policyDecision.action.capabilityId,
    tool_name: policyDecision.action.toolName ?? null,
    mcp_server_id: policyDecision.action.mcpServerId ?? null,
    operation_name: policyDecision.action.operationName ?? null,
    risk: policyDecision.action.risk,
    destination: policyDecision.action.destination ?? null,
    model_cost_cents: policyDecision.action.modelCostCents,
    external_spend_cents: policyDecision.action.externalSpendCents,
    action_payload: canonical.payload as Record<string, unknown>,
    action_digest: approvalDigest(
      mission,
      policyDecision.action,
      expiresAt
    ),
    status: "pending",
    reason: policyDecision.reasons.join(" ").slice(0, 1_000),
    expires_at: expiresAt,
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
    approved_at: null,
    approved_by_user_id: null,
    rejected_at: null,
    rejected_by_user_id: null,
    consumed_at: null,
    consumed_by_worker_id: null,
  };
}

export function approveMissionActionRequest(
  request: WorkActionRequest,
  actorUserId: string,
  nowValue?: string
): WorkActionRequest {
  if (request.user_id !== actorUserId) {
    throw new WorkMissionValidationError(
      "Only the mission owner can approve this action."
    );
  }
  if (request.status === "approved" && request.approved_by_user_id === actorUserId) {
    return request;
  }
  if (request.status !== "pending") {
    throw new WorkMissionValidationError(
      `Only a pending action can be approved; current status is '${request.status}'.`
    );
  }

  const now = parseNow(nowValue);
  const expiresAt = new Date(request.expires_at);
  if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= now) {
    throw new WorkMissionValidationError("The action approval request has expired.");
  }

  return {
    ...request,
    status: "approved",
    approved_at: now.toISOString(),
    approved_by_user_id: actorUserId,
    updated_at: now.toISOString(),
  };
}

export function rejectMissionActionRequest(
  request: WorkActionRequest,
  actorUserId: string,
  nowValue?: string
): WorkActionRequest {
  if (request.user_id !== actorUserId) {
    throw new WorkMissionValidationError(
      "Only the mission owner can reject this action."
    );
  }
  if (request.status === "rejected" && request.rejected_by_user_id === actorUserId) {
    return request;
  }
  if (request.status !== "pending") {
    throw new WorkMissionValidationError(
      `Only a pending action can be rejected; current status is '${request.status}'.`
    );
  }
  const now = parseNow(nowValue).toISOString();
  return {
    ...request,
    status: "rejected",
    rejected_at: now,
    rejected_by_user_id: actorUserId,
    updated_at: now,
  };
}

export function consumeMissionActionApproval(input: {
  request: WorkActionRequest;
  mission: WorkMission;
  action: MissionAction | NormalizedMissionAction;
  workerId: string;
  now?: string;
}): WorkActionRequest {
  const { request, mission } = input;
  if (request.status !== "approved") {
    throw new WorkMissionValidationError(
      `Only an approved action can be consumed; current status is '${request.status}'.`
    );
  }
  if (
    request.user_id !== mission.user_id ||
    request.tenant_id !== mission.tenant_id ||
    request.mission_id !== mission.id
  ) {
    throw new WorkMissionValidationError(
      "The approval does not belong to this mission owner."
    );
  }
  if (request.contract_version !== mission.version) {
    throw new WorkMissionValidationError(
      "The mission contract changed after this action was approved."
    );
  }
  if (mission.status !== "running") {
    throw new WorkMissionValidationError(
      `Mission status '${mission.status}' cannot consume approvals.`
    );
  }
  if (
    mission.approved_plan_version !== mission.version ||
    mission.lease_owner !== input.workerId
  ) {
    throw new WorkMissionValidationError(
      "The active plan or worker lease no longer authorizes this action."
    );
  }

  const now = parseNow(input.now);
  const approvalExpiry = new Date(request.expires_at);
  const leaseExpiry = mission.lease_expires_at
    ? new Date(mission.lease_expires_at)
    : null;
  if (!Number.isFinite(approvalExpiry.getTime()) || approvalExpiry <= now) {
    throw new WorkMissionValidationError("The approved action has expired.");
  }
  if (!leaseExpiry || !Number.isFinite(leaseExpiry.getTime()) || leaseExpiry <= now) {
    throw new WorkMissionValidationError("The mission worker lease has expired.");
  }

  const expectedDigest = approvalDigest(mission, input.action, request.expires_at);
  if (!equalDigest(request.action_digest, expectedDigest)) {
    throw new WorkMissionValidationError(
      "The approved action changed after approval; its digest no longer matches."
    );
  }

  return {
    ...request,
    status: "consumed",
    consumed_at: now.toISOString(),
    consumed_by_worker_id: input.workerId,
    updated_at: now.toISOString(),
  };
}
