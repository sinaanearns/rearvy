import { createHash } from "node:crypto";
import { CONNECTOR_ATTRIBUTION_KEY } from "@/lib/chat/connector-attribution";
import { SERVICE_DISPLAY_KEY } from "@/lib/chat/service-tool-display";
import type {
  ServiceCallRecord,
  ServiceDelegationRecord,
  ServiceInvocationRecord,
} from "@/lib/firebase/schema";
import type { ServiceTool } from "@/lib/business-listings/setup-package";

/**
 * Tool calls another app asks Rearvy to make for a person.
 *
 * The rules, in order:
 * - The app runs a tool only as a person who signed in to it with the `tools`
 *   scope (or with that person's own API key).
 * - The first time an app uses a service for a person, the person approves it
 *   on Rearvy. That approval is remembered per app, per service, per tool.
 * - A tool that changes data, or any call that costs money, is approved by the
 *   person on Rearvy every time, at the quoted price, exactly like in Rearvy's
 *   own chat. The app can never approve: only Rearvy's approval page writes
 *   the approval, under the person's own Rearvy session.
 * - A call is idempotent per app and idempotency key, so a retried request
 *   finds the same call instead of running or charging twice.
 */

/** How long a call waits for the person before it expires. */
export const HOSTED_CALL_APPROVAL_TTL_MS = 24 * 60 * 60 * 1_000;

export interface ServiceCaller {
  userId: string;
  /** The API key that called, as `key:<api key id>`. */
  callerId: string;
  callerName: string;
}

export interface ResolvedServiceTool {
  listingId: string;
  serviceName: string;
  tool: ServiceTool;
  toolName: string;
}

/** The slice of `ServiceExecutor` a hosted call uses, bound to one listing and tool. */
export interface HostedExecutor {
  needsApproval(args: Record<string, unknown>, toolCallId: string): Promise<boolean>;
  execute(args: Record<string, unknown>, toolCallId: string): Promise<Record<string, unknown>>;
}

export interface HostedCallDeps {
  now(): number;
  resolveTool(userId: string, toolName: string): Promise<ResolvedServiceTool | null>;
  executorFor(userId: string, resolved: ResolvedServiceTool): Promise<HostedExecutor | null>;
  loadCall(callId: string): Promise<ServiceCallRecord | null>;
  /** Create-only: false when a call with this id already exists. */
  createCall(record: ServiceCallRecord): Promise<boolean>;
  updateCall(callId: string, patch: Partial<ServiceCallRecord>): Promise<void>;
  loadDelegation(userId: string, callerId: string, listingId: string): Promise<ServiceDelegationRecord | null>;
  saveDelegation(record: ServiceDelegationRecord): Promise<void>;
  loadInvocation(userId: string, toolCallId: string): Promise<ServiceInvocationRecord | null>;
  approveInvocation(userId: string, toolCallId: string): Promise<boolean>;
}

export type HostedCallResult =
  | { ok: true; call: ServiceCallRecord }
  | { ok: false; status: 400 | 403 | 404 | 409; code: string; message: string };

export function delegationDocId(userId: string, callerId: string, listingId: string): string {
  const caller = createHash("sha256").update(callerId).digest("hex").slice(0, 32);
  return `${userId}__${caller}__${listingId}`;
}

/** The executor's invocation key for a hosted call: never a chat tool-call id. */
export function hostedToolCallId(callId: string): string {
  return `hosted:${callId}`;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** A stable JSON hash, so the same arguments in another key order are the same call. */
export function argumentsHash(args: Record<string, unknown>): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.keys(value as Record<string, unknown>)
          .sort()
          .map((key) => [key, canonical((value as Record<string, unknown>)[key])])
      );
    }
    return value;
  };
  return sha256(JSON.stringify(canonical(args)));
}

/** A call id derived from who asked and their idempotency key. */
export function hostedCallId(caller: ServiceCaller, idempotencyKey: string): string {
  return sha256(`${caller.userId}\u0000${caller.callerId}\u0000${idempotencyKey}`).slice(0, 40);
}

/** Why a call must wait for the person; empty means it may run now. */
export function approvalReasons(input: {
  delegated: boolean;
  risk: ServiceTool["risk"];
  executorNeedsApproval: boolean;
  charged: boolean;
}): ServiceCallRecord["approval_reasons"] {
  const reasons: ServiceCallRecord["approval_reasons"] = [];
  if (!input.delegated) reasons.push("new_app");
  if (input.risk !== "read") reasons.push("changes_data");
  if (input.charged) reasons.push("charges");
  // The executor may decide a call waits for a reason Rearvy's chat would
  // also stop for; never run what it would hold.
  if (reasons.length === 0 && input.executorNeedsApproval) reasons.push("charges");
  return reasons;
}

/** Strips Rearvy's chat display blocks from a tool result before an app sees it. */
export function resultForApp(payload: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (key === SERVICE_DISPLAY_KEY || key === CONNECTOR_ATTRIBUTION_KEY) continue;
    out[key] = value;
  }
  const isError = payload.isError === true;
  const firstText = Array.isArray(payload.content)
    ? (payload.content as Array<{ text?: unknown }>).find((part) => typeof part?.text === "string")?.text
    : undefined;
  return { isError, out, message: typeof firstText === "string" ? firstText : null };
}

function isActiveDelegation(delegation: ServiceDelegationRecord | null, toolId: string) {
  return Boolean(delegation && !delegation.revoked_at && delegation.granted_tool_ids.includes(toolId));
}

export async function createHostedCall(
  deps: HostedCallDeps,
  caller: ServiceCaller,
  input: { toolName: string; arguments: Record<string, unknown>; idempotencyKey: string }
): Promise<HostedCallResult> {
  const callId = hostedCallId(caller, input.idempotencyKey);
  const argsHash = argumentsHash(input.arguments);

  const existing = await deps.loadCall(callId);
  if (existing) {
    if (existing.arguments_sha256 !== argsHash || existing.tool_name !== input.toolName) {
      return {
        ok: false,
        status: 409,
        code: "idempotency_conflict",
        message: "This idempotency key was already used for a different call.",
      };
    }
    return { ok: true, call: existing };
  }

  const resolved = await deps.resolveTool(caller.userId, input.toolName);
  if (!resolved) {
    return {
      ok: false,
      status: 404,
      code: "tool_not_found",
      message: "No tool with that name is available to this person.",
    };
  }
  const executor = await deps.executorFor(caller.userId, resolved);
  if (!executor) {
    return { ok: false, status: 404, code: "service_unavailable", message: "This service is not available right now." };
  }

  const toolCallId = hostedToolCallId(callId);
  const executorNeedsApproval = await executor.needsApproval(input.arguments, toolCallId);
  const invocation = executorNeedsApproval ? await deps.loadInvocation(caller.userId, toolCallId) : null;
  const delegation = await deps.loadDelegation(caller.userId, caller.callerId, resolved.listingId);
  const reasons = approvalReasons({
    delegated: isActiveDelegation(delegation, resolved.tool.id),
    risk: resolved.tool.risk,
    executorNeedsApproval,
    charged: Boolean(invocation?.quote),
  });

  const nowMs = deps.now();
  const now = new Date(nowMs).toISOString();
  const record: ServiceCallRecord = {
    id: callId,
    user_id: caller.userId,
    caller_id: caller.callerId,
    caller_name: caller.callerName,
    listing_id: resolved.listingId,
    tool_id: resolved.tool.id,
    tool_name: input.toolName,
    arguments: input.arguments,
    arguments_sha256: argsHash,
    idempotency_key_sha256: sha256(input.idempotencyKey),
    status: reasons.length > 0 ? "awaiting_approval" : "running",
    approval_reasons: reasons,
    result: null,
    failure: null,
    created_at: now,
    updated_at: now,
    expires_at: new Date(nowMs + HOSTED_CALL_APPROVAL_TTL_MS).toISOString(),
  };
  if (!(await deps.createCall(record))) {
    const raced = await deps.loadCall(callId);
    return raced ? { ok: true, call: raced } : { ok: false, status: 409, code: "conflict", message: "Try again." };
  }
  if (reasons.length > 0) return { ok: true, call: record };

  return { ok: true, call: await runCall(deps, executor, record) };
}

async function runCall(
  deps: HostedCallDeps,
  executor: HostedExecutor,
  call: ServiceCallRecord
): Promise<ServiceCallRecord> {
  const toolCallId = hostedToolCallId(call.id);
  const payload = await executor.execute(call.arguments, toolCallId);
  const { isError, out, message } = resultForApp(payload);
  const invocation = await deps.loadInvocation(call.user_id, toolCallId);
  const stillRunning = invocation?.state === "pending_job" || invocation?.state === "running" || invocation?.state === "uncertain";

  const patch: Partial<ServiceCallRecord> = isError
    ? {
        status: "failed",
        failure: { code: invocation?.failure?.kind ?? "failed", message: message ?? "The tool did not run." },
        result: null,
      }
    : { status: stillRunning ? "running" : "succeeded", result: out, failure: null };
  const updated = { ...call, ...patch, updated_at: new Date(deps.now()).toISOString() };
  await deps.updateCall(call.id, { ...patch, updated_at: updated.updated_at });
  return updated;
}

/**
 * The person approved a waiting call on Rearvy. Remembers that this app may
 * use this tool of this service for them, records the approval on the
 * invocation, then runs it.
 */
export async function approveHostedCall(
  deps: HostedCallDeps,
  userId: string,
  callId: string
): Promise<HostedCallResult> {
  const call = await deps.loadCall(callId);
  if (!call || call.user_id !== userId) {
    return { ok: false, status: 404, code: "not_found", message: "This request was not found." };
  }
  if (call.status !== "awaiting_approval") return { ok: true, call };
  if (Date.parse(call.expires_at) <= deps.now()) {
    await deps.updateCall(call.id, {
      status: "failed",
      failure: { code: "expired", message: "This request expired before it was approved." },
    });
    return { ok: false, status: 409, code: "expired", message: "This request expired. Ask the app to try again." };
  }

  const resolved = await deps.resolveTool(userId, call.tool_name);
  if (!resolved || resolved.listingId !== call.listing_id) {
    return { ok: false, status: 404, code: "service_unavailable", message: "This service is not available right now." };
  }
  const executor = await deps.executorFor(userId, resolved);
  if (!executor) {
    return { ok: false, status: 404, code: "service_unavailable", message: "This service is not available right now." };
  }

  const nowIso = new Date(deps.now()).toISOString();
  const existing = await deps.loadDelegation(userId, call.caller_id, call.listing_id);
  await deps.saveDelegation({
    id: delegationDocId(userId, call.caller_id, call.listing_id),
    user_id: userId,
    caller_id: call.caller_id,
    caller_name: call.caller_name,
    listing_id: call.listing_id,
    granted_tool_ids: [
      ...new Set([...(existing && !existing.revoked_at ? existing.granted_tool_ids : []), call.tool_id]),
    ],
    created_at: existing?.created_at ?? nowIso,
    updated_at: nowIso,
    revoked_at: null,
  });

  const toolCallId = hostedToolCallId(call.id);
  const invocation = await deps.loadInvocation(userId, toolCallId);
  if (invocation?.approval_required && !(await deps.approveInvocation(userId, toolCallId))) {
    return { ok: false, status: 409, code: "not_approvable", message: "This request can no longer be approved." };
  }

  await deps.updateCall(call.id, { status: "running", updated_at: nowIso });
  return { ok: true, call: await runCall(deps, executor, { ...call, status: "running" }) };
}

export async function declineHostedCall(
  deps: HostedCallDeps,
  userId: string,
  callId: string
): Promise<HostedCallResult> {
  const call = await deps.loadCall(callId);
  if (!call || call.user_id !== userId) {
    return { ok: false, status: 404, code: "not_found", message: "This request was not found." };
  }
  if (call.status !== "awaiting_approval") return { ok: true, call };
  const patch: Partial<ServiceCallRecord> = {
    status: "declined",
    failure: { code: "declined", message: "The person declined this request." },
    updated_at: new Date(deps.now()).toISOString(),
  };
  await deps.updateCall(call.id, patch);
  return { ok: true, call: { ...call, ...patch } };
}

/** What the asking app sees about a call. The approval link is on Rearvy. */
export function hostedCallView(call: ServiceCallRecord, approvalBaseUrl: string) {
  return {
    id: call.id,
    tool: call.tool_name,
    status: call.status,
    ...(call.status === "awaiting_approval"
      ? {
          approval_url: `${approvalBaseUrl}/approve/${call.id}`,
          approval_reasons: call.approval_reasons,
          expires_at: call.expires_at,
        }
      : {}),
    result: call.result,
    error: call.failure,
    created_at: call.created_at,
    updated_at: call.updated_at,
  };
}
