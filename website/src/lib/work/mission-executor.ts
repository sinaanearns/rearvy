import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS, type WorkLocalJob } from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import { evaluateMissionBrowserUrl } from "./mission-browser-scope";
import type { MissionCapabilityAccess } from "./mission-capabilities";
import { WorkMissionValidationError } from "./missions";

/**
 * Execution backends for a mission action, and the lifecycle that keeps an
 * external side effect honest.
 *
 * The rule this module exists to enforce: starting external work is not the
 * same as finishing it. A browser session that has merely been opened, or a
 * desktop job that has merely been queued, resolves to `waiting_external` — it
 * can only become `succeeded` when a terminal result comes back from the thing
 * that actually did the work. That prevents a mission from reporting a form as
 * submitted when it only opened the page.
 */
export type MissionExecutionBackend =
  | "native"
  | "mcp"
  | "browser"
  | "local_device";

export type MissionExecutionDisposition =
  | "completed"
  | "waiting_external"
  | "failed";

/**
 * Tools whose work happens on the owner's own machine. `planWorkflow` is
 * deliberately absent: drafting a workflow is thinking, not device work. Some
 * entries here (terminal and file writes) are registered as `admin` risk and so
 * are denied to missions outright — they are listed because the backend they
 * belong to is still the device, and the routing must be truthful even for an
 * action the policy will refuse.
 */
const LOCAL_DEVICE_TOOLS = new Set([
  "runTerminalCommand",
  "listDirectory",
  "readFile",
  "writeFile",
  "appendFile",
  "executeWorkflow",
  "getWorkflowStatus",
]);

const BROWSER_SESSION_TOOLS = new Set([
  "runBrowserTask",
  "controlBrowserSession",
  "requestBrowserConnection",
  "firecrawlInteract",
]);

export function resolveMissionExecutionBackend(action: {
  tool_name: string | null;
  mcp_server_id: string | null;
}): MissionExecutionBackend {
  if (action.tool_name && LOCAL_DEVICE_TOOLS.has(action.tool_name)) {
    return "local_device";
  }
  if (action.tool_name && BROWSER_SESSION_TOOLS.has(action.tool_name)) {
    return "browser";
  }
  if (action.mcp_server_id) return "mcp";
  return "native";
}

/** Backends whose work finishes somewhere Rearvy does not directly observe. */
export function isExternalMissionBackend(backend: MissionExecutionBackend) {
  return backend === "browser" || backend === "local_device";
}

const SENSITIVE_KEY =
  /(?:password|passwd|secret|token|cookie|authorization|api[_-]?key|private[_-]?key|credential|otp|pin)/i;

/**
 * Masks a payload before it reaches a device, a log, a receipt, or model
 * context. Applied on the way out and again on the way back, because a device
 * result can echo whatever it was sent.
 */
export function maskMissionPayload(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[truncated]";
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    return redactSensitiveMemoryText(value)
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 2_000);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => maskMissionPayload(item, depth + 1));
  }
  if (typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>
    ).slice(0, 100)) {
      result[key] = SENSITIVE_KEY.test(key)
        ? "[redacted]"
        : maskMissionPayload(entry, depth + 1);
    }
    return result;
  }
  return String(value).slice(0, 500);
}

export type MissionLocalScope = {
  localFolderIds: string[];
  allowedToolNames: string[];
  deviceId: string | null;
};

export type MissionScopeVerdict = { allowed: boolean; reason: string };

const FOLDER_KEYS = ["folderId", "folder_id", "folder", "directoryId"];
const PATH_KEYS = ["path", "file", "filePath", "relativePath", "target"];

function readKey(parameters: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = parameters[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

/**
 * A path supplied by a planner is only ever relative to a granted folder. The
 * device resolves it; Rearvy refuses anything that could leave that folder.
 */
export function isSafeRelativePath(value: string) {
  if (!value.trim()) return false;
  if (value.includes("\u0000")) return false;
  if (value.startsWith("/") || value.startsWith("\\")) return false;
  if (/^[A-Za-z]:/.test(value)) return false;
  const segments = value.split(/[\\/]+/);
  return segments.every((segment) => segment !== ".." && segment !== "");
}

/**
 * A local action must name a folder the contract granted, by identifier. The
 * planner never chooses a filesystem location: it chooses one of the folders
 * the user already selected, and any path within it must stay inside it.
 */
export function evaluateMissionLocalScope(
  action: { tool_name: string | null; parameters: Record<string, unknown> },
  scope: MissionLocalScope
): MissionScopeVerdict {
  if (!action.tool_name) {
    return { allowed: false, reason: "A local action must name its tool." };
  }
  if (!scope.allowedToolNames.includes(action.tool_name)) {
    return {
      allowed: false,
      reason: `Tool '${action.tool_name}' is outside the mission capability scope.`,
    };
  }
  if (!scope.deviceId) {
    return {
      allowed: false,
      reason: "The mission has no selected paired device for local work.",
    };
  }
  if (scope.localFolderIds.length === 0) {
    return {
      allowed: false,
      reason: "The mission contract selected no local folders.",
    };
  }
  const folderId = readKey(action.parameters, FOLDER_KEYS);
  if (!folderId) {
    return {
      allowed: false,
      reason: "The local action does not name a granted mission folder.",
    };
  }
  if (!scope.localFolderIds.includes(folderId)) {
    return {
      allowed: false,
      reason: "The local action targets a folder outside the selected folders.",
    };
  }
  const relativePath = readKey(action.parameters, PATH_KEYS);
  if (relativePath !== null && !isSafeRelativePath(relativePath)) {
    return {
      allowed: false,
      reason:
        "The local action path must stay inside the granted folder; absolute and parent paths are refused.",
    };
  }
  return { allowed: true, reason: "The local action is inside the mission scope." };
}

export function evaluateMissionBrowserScope(
  action: { parameters: Record<string, unknown>; destination: string | null },
  access: Pick<MissionCapabilityAccess, "browserAccess" | "browserDomains">
): MissionScopeVerdict {
  const target =
    action.destination ??
    (typeof action.parameters.url === "string" ? action.parameters.url : null);
  if (!target) {
    return {
      allowed: false,
      reason: "A browser action must name the destination it will visit.",
    };
  }
  const verdict = evaluateMissionBrowserUrl(target, {
    access: access.browserAccess,
    domains: access.browserDomains,
  });
  return { allowed: verdict.allowed, reason: verdict.reason };
}

export type MissionExternalDispatch = {
  disposition: "waiting_external";
  jobId: string;
  backend: MissionExecutionBackend;
  summary: string;
};

/**
 * Queues a local job for exactly one paired device. The job carries a masked
 * payload and the receipt id, so a duplicate delivery reconciles onto the same
 * receipt instead of running the action twice.
 */
export async function dispatchLocalMissionAction(
  db: Firestore,
  input: {
    userId: string;
    missionId: string;
    cycleId: string;
    actionId: string;
    receiptId: string;
    deviceId: string;
    jobType: WorkLocalJob["job_type"];
    parameters: Record<string, unknown>;
    toolName: string | null;
    now: string;
  }
): Promise<MissionExternalDispatch> {
  const jobId = `mission-job_${input.receiptId}`;
  const reference = db.collection(COLLECTIONS.WORK_LOCAL_JOBS).doc(jobId);
  const existing = await reference.get();
  if (existing.exists) {
    return {
      disposition: "waiting_external",
      jobId,
      backend: "local_device",
      summary: "A local job for this exact action is already in flight.",
    };
  }
  const job: Omit<WorkLocalJob, "id"> = {
    user_id: input.userId,
    device_id: input.deviceId,
    run_id: input.cycleId,
    job_type: input.jobType,
    status: "queued",
    payload: {
      mission_id: input.missionId,
      cycle_id: input.cycleId,
      action_id: input.actionId,
      receipt_id: input.receiptId,
      tool_name: input.toolName,
      parameters: maskMissionPayload(input.parameters),
    },
    result: null,
    error: null,
    created_at: input.now,
    updated_at: input.now,
    claimed_at: null,
    finished_at: null,
  };
  await reference.set(job);
  return {
    disposition: "waiting_external",
    jobId,
    backend: "local_device",
    summary:
      "The action was queued on the selected paired device and is waiting for a terminal result.",
  };
}

export type MissionExternalReconciliation = {
  disposition: MissionExecutionDisposition;
  summary: string;
  error: string | null;
  output: unknown;
};

const WAITING: MissionExternalReconciliation = Object.freeze({
  disposition: "waiting_external",
  summary: "The external action has not reported a terminal result yet.",
  error: null,
  output: null,
});

/**
 * Turns a device job's recorded state into a receipt disposition. Only an
 * explicit terminal status completes the action; anything else keeps waiting,
 * including a job that has vanished, so a lost job never reads as success.
 */
export function reconcileLocalJobState(
  job: Pick<WorkLocalJob, "status" | "result" | "error"> | null,
  options: { timedOut?: boolean } = {}
): MissionExternalReconciliation {
  if (!job) {
    return options.timedOut
      ? {
          disposition: "failed",
          summary: "The local job disappeared before it reported a result.",
          error: "Local job was not found during reconciliation.",
          output: null,
        }
      : WAITING;
  }
  if (job.status === "completed") {
    return {
      disposition: "completed",
      summary: "The paired device completed the action.",
      error: null,
      output: maskMissionPayload(job.result),
    };
  }
  if (job.status === "failed") {
    return {
      disposition: "failed",
      summary: "The paired device reported a failure.",
      error:
        typeof job.error === "string" && job.error.trim()
          ? String(maskMissionPayload(job.error)).slice(0, 1_000)
          : "The local job failed without a reported reason.",
      output: maskMissionPayload(job.result),
    };
  }
  if (job.status === "canceled") {
    return {
      disposition: "failed",
      summary:
        "The action was interrupted on the device before it finished.",
      error: "Local job was canceled before completion.",
      output: maskMissionPayload(job.result),
    };
  }
  if (options.timedOut) {
    return {
      disposition: "failed",
      summary:
        "The paired device did not report a terminal result before the deadline.",
      error: "Local job timed out awaiting a terminal result.",
      output: null,
    };
  }
  return WAITING;
}

export async function reconcileLocalMissionAction(
  db: Firestore,
  input: { userId: string; jobId: string; timedOut?: boolean }
): Promise<MissionExternalReconciliation> {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_LOCAL_JOBS)
    .doc(input.jobId)
    .get();
  const data = snapshot.data();
  if (!snapshot.exists || !data) {
    return reconcileLocalJobState(null, { timedOut: input.timedOut });
  }
  if (data.user_id !== input.userId) {
    throw new WorkMissionValidationError(
      "The referenced local job belongs to another user."
    );
  }
  return reconcileLocalJobState(
    {
      status: data.status as WorkLocalJob["status"],
      result: (data.result ?? null) as WorkLocalJob["result"],
      error: (data.error ?? null) as WorkLocalJob["error"],
    },
    { timedOut: input.timedOut }
  );
}

export type MissionBrowserSessionState = {
  status: "starting" | "running" | "succeeded" | "failed" | "canceled" | null;
  finalUrl?: string | null;
  error?: string | null;
  result?: unknown;
};

/**
 * Reconciles a browser session. A session that is merely open stays waiting; a
 * session that ended somewhere outside the mission allowlist fails closed even
 * if the session itself reported success, because the navigation left scope.
 */
export function reconcileBrowserSessionState(
  session: MissionBrowserSessionState | null,
  scope: { access: MissionCapabilityAccess["browserAccess"]; domains: string[] },
  options: { timedOut?: boolean } = {}
): MissionExternalReconciliation {
  if (!session || session.status === null) {
    return options.timedOut
      ? {
          disposition: "failed",
          summary: "The browser session disappeared before it reported a result.",
          error: "Browser session was not found during reconciliation.",
          output: null,
        }
      : WAITING;
  }
  if (session.status === "starting" || session.status === "running") {
    return options.timedOut
      ? {
          disposition: "failed",
          summary:
            "The browser session did not reach a terminal state before the deadline.",
          error: "Browser session timed out awaiting a terminal result.",
          output: null,
        }
      : WAITING;
  }
  if (session.status === "failed" || session.status === "canceled") {
    return {
      disposition: "failed",
      summary:
        session.status === "canceled"
          ? "The browser session was canceled before it finished."
          : "The browser session reported a failure.",
      error:
        typeof session.error === "string" && session.error.trim()
          ? String(maskMissionPayload(session.error)).slice(0, 1_000)
          : "Browser session ended without success.",
      output: maskMissionPayload(session.result ?? null),
    };
  }
  if (session.finalUrl) {
    const verdict = evaluateMissionBrowserUrl(session.finalUrl, scope);
    if (!verdict.allowed) {
      return {
        disposition: "failed",
        summary: "The browser session ended outside the mission domain allowlist.",
        error: verdict.reason,
        output: null,
      };
    }
  }
  return {
    disposition: "completed",
    summary: "The browser session reported a terminal success.",
    error: null,
    output: maskMissionPayload(session.result ?? null),
  };
}
