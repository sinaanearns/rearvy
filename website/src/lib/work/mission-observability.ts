import {
  hasCredentialLikeText,
  redactSensitiveMemoryText,
} from "@/lib/sensitive-memory";
import type { WorkMission } from "@/lib/firebase/schema";
import type { WorkMissionCycle } from "./mission-runtime-contracts";

/**
 * Structured, redacted mission telemetry.
 *
 * Every record carries the full correlation chain (mission, cycle, action,
 * receipt, provider, approval) so an operator can reconstruct what happened
 * without any record ever containing a secret, a raw payload, or user content.
 * Redaction happens here rather than at the call site so a new caller cannot
 * forget it.
 */
export type MissionLogLevel = "debug" | "info" | "warn" | "error";

export type MissionLogEventName =
  | "mission.cycle.claimed"
  | "mission.cycle.started"
  | "mission.cycle.finished"
  | "mission.cycle.skipped"
  | "mission.lease.expired"
  | "mission.lease.recovered"
  | "mission.policy.decision"
  | "mission.approval.requested"
  | "mission.approval.consumed"
  | "mission.action.started"
  | "mission.action.finished"
  | "mission.action.waiting_external"
  | "mission.adapter.called"
  | "mission.budget.consumed"
  | "mission.killswitch.blocked"
  | "mission.loopguard.tripped"
  | "mission.autopilot.planned"
  | "mission.autopilot.authorized"
  | "mission.autopilot.revoked"
  | "mission.usage.refused";

export type MissionLogCorrelation = {
  missionId: string;
  userId: string;
  tenantId: string;
  contractVersion: number;
  cycleId?: string | null;
  actionId?: string | null;
  receiptId?: string | null;
  approvalRequestId?: string | null;
  providerId?: string | null;
  workerId?: string | null;
};

export type MissionLogInput = MissionLogCorrelation & {
  event: MissionLogEventName;
  level?: MissionLogLevel;
  outcome?: string | null;
  reason?: string | null;
  durationMs?: number | null;
  metrics?: Record<string, number> | null;
  at: string;
};

export type MissionLogRecord = {
  event: MissionLogEventName;
  level: MissionLogLevel;
  at: string;
  mission_id: string;
  user_id: string;
  tenant_id: string;
  contract_version: number;
  cycle_id: string | null;
  action_id: string | null;
  receipt_id: string | null;
  approval_request_id: string | null;
  provider_id: string | null;
  worker_id: string | null;
  outcome: string | null;
  reason: string | null;
  duration_ms: number | null;
  metrics: Record<string, number>;
};

const DEFAULT_LEVEL: Record<string, MissionLogLevel> = {
  "mission.lease.expired": "warn",
  "mission.killswitch.blocked": "warn",
  "mission.usage.refused": "warn",
  "mission.loopguard.tripped": "warn",
};

/**
 * Identifiers are safe to log, but only in a bounded, structurally valid form —
 * a forged "id" carrying a payload never reaches an operator's log line.
 */
function safeId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,239}$/.test(trimmed)) {
    return "[invalid-id]";
  }
  return trimmed;
}

function requiredId(value: unknown): string {
  return safeId(value) ?? "[missing-id]";
}

/**
 * Free text is operator-authored or model-authored and never trusted: it is
 * redacted, stripped of control characters, and truncated. Anything that still
 * looks credential-shaped is dropped entirely rather than shortened.
 */
function safeText(value: unknown, maxLength = 300): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const redacted = redactSensitiveMemoryText(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!redacted) return null;
  if (hasCredentialLikeText(redacted)) return "[redacted]";
  return redacted.slice(0, maxLength);
}

function safeMetrics(value: unknown): Record<string, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const metrics: Record<string, number> = {};
  for (const [key, entry] of Object.entries(
    value as Record<string, unknown>
  ).slice(0, 25)) {
    if (!/^[a-z][a-z0-9_]{0,63}$/i.test(key)) continue;
    if (typeof entry !== "number" || !Number.isFinite(entry)) continue;
    metrics[key] = Math.round(entry * 1_000) / 1_000;
  }
  return metrics;
}

export function buildMissionLogRecord(input: MissionLogInput): MissionLogRecord {
  return {
    event: input.event,
    level: input.level ?? DEFAULT_LEVEL[input.event] ?? "info",
    at: input.at,
    mission_id: requiredId(input.missionId),
    user_id: requiredId(input.userId),
    tenant_id: requiredId(input.tenantId),
    contract_version: Number.isInteger(input.contractVersion)
      ? input.contractVersion
      : 0,
    cycle_id: safeId(input.cycleId),
    action_id: safeId(input.actionId),
    receipt_id: safeId(input.receiptId),
    approval_request_id: safeId(input.approvalRequestId),
    provider_id: safeId(input.providerId),
    worker_id: safeId(input.workerId),
    outcome: safeText(input.outcome, 120),
    reason: safeText(input.reason, 300),
    duration_ms:
      typeof input.durationMs === "number" && Number.isFinite(input.durationMs)
        ? Math.max(0, Math.round(input.durationMs))
        : null,
    metrics: safeMetrics(input.metrics),
  };
}

/** Single-line JSON so log aggregation can index the correlation fields. */
export function formatMissionLogRecord(record: MissionLogRecord) {
  return JSON.stringify(record);
}

export type MissionAlertKind =
  | "stuck_lease"
  | "repeated_provider_failure"
  | "policy_violation"
  | "approval_backlog"
  | "budget_anomaly"
  | "receipt_mismatch";

export type MissionAlert = {
  kind: MissionAlertKind;
  severity: "warning" | "critical";
  missionId: string;
  message: string;
  detail: Record<string, number | string>;
};

export type MissionAlertSnapshot = {
  mission: Pick<
    WorkMission,
    | "id"
    | "status"
    | "budget"
    | "usage"
    | "lease_owner"
    | "lease_expires_at"
    | "consecutive_failures"
    | "stop_conditions"
  >;
  cycles?: Array<
    Pick<
      WorkMissionCycle,
      "id" | "status" | "lease_expires_at" | "receipt_ids" | "action_ids"
    >
  >;
  pendingApprovals?: Array<{ id: string; expires_at: string }>;
  providerFailures?: Array<{ providerId: string; consecutiveFailures: number }>;
  deniedActions?: number;
};

const APPROVAL_BACKLOG_LIMIT = 5;
const PROVIDER_FAILURE_LIMIT = 3;
/** Budget use above this fraction of a limit is worth an operator's attention. */
const BUDGET_WARNING_RATIO = 0.9;

function ratio(used: number, limit: number) {
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  return used / limit;
}

/**
 * Deterministic alert detection over a mission snapshot. Pure so the same
 * snapshot always yields the same alerts, in a stable order, for tests and for
 * an operator dashboard.
 */
export function detectMissionAlerts(
  snapshot: MissionAlertSnapshot,
  now: string
): MissionAlert[] {
  const alerts: MissionAlert[] = [];
  const { mission } = snapshot;

  const leaseExpired =
    Boolean(mission.lease_owner) &&
    (!mission.lease_expires_at || mission.lease_expires_at <= now);
  if (leaseExpired && (mission.status === "running" || mission.status === "evaluating")) {
    alerts.push({
      kind: "stuck_lease",
      severity: "critical",
      missionId: mission.id,
      message:
        "A mission is still marked running while its worker lease has expired.",
      detail: {
        status: mission.status,
        lease_expires_at: mission.lease_expires_at ?? "none",
      },
    });
  }

  for (const cycle of snapshot.cycles ?? []) {
    if (
      (cycle.status === "running" || cycle.status === "queued") &&
      cycle.lease_expires_at <= now
    ) {
      alerts.push({
        kind: "stuck_lease",
        severity: "warning",
        missionId: mission.id,
        message: "A mission cycle is past its lease without a terminal state.",
        detail: { cycle_id: cycle.id, status: cycle.status },
      });
    }
    if (
      (cycle.status === "completed" || cycle.status === "failed") &&
      cycle.action_ids.length > 0 &&
      cycle.receipt_ids.length === 0
    ) {
      alerts.push({
        kind: "receipt_mismatch",
        severity: "critical",
        missionId: mission.id,
        message:
          "A finished cycle recorded planned actions but produced no receipts.",
        detail: {
          cycle_id: cycle.id,
          actions: cycle.action_ids.length,
          receipts: cycle.receipt_ids.length,
        },
      });
    }
  }

  for (const failure of snapshot.providerFailures ?? []) {
    if (failure.consecutiveFailures >= PROVIDER_FAILURE_LIMIT) {
      alerts.push({
        kind: "repeated_provider_failure",
        severity: "warning",
        missionId: mission.id,
        message: "A provider has failed repeatedly for this mission.",
        detail: {
          provider_id: failure.providerId,
          consecutive_failures: failure.consecutiveFailures,
        },
      });
    }
  }

  if ((snapshot.deniedActions ?? 0) > 0) {
    alerts.push({
      kind: "policy_violation",
      severity: "warning",
      missionId: mission.id,
      message: "Mission policy denied one or more proposed actions.",
      detail: { denied_actions: snapshot.deniedActions ?? 0 },
    });
  }

  const pending = snapshot.pendingApprovals ?? [];
  const expiredApprovals = pending.filter((entry) => entry.expires_at <= now);
  if (pending.length >= APPROVAL_BACKLOG_LIMIT || expiredApprovals.length > 0) {
    alerts.push({
      kind: "approval_backlog",
      severity: expiredApprovals.length > 0 ? "critical" : "warning",
      missionId: mission.id,
      message:
        expiredApprovals.length > 0
          ? "Approval requests expired before the owner reviewed them."
          : "Approval requests are accumulating without review.",
      detail: { pending: pending.length, expired: expiredApprovals.length },
    });
  }

  const budgetChecks: Array<[string, number, number]> = [
    ["cycles", mission.usage.cycles, mission.budget.max_cycles],
    ["actions", mission.usage.actions, mission.budget.max_total_actions],
    [
      "runtime_minutes",
      mission.usage.runtime_minutes,
      mission.budget.max_runtime_minutes,
    ],
    [
      "model_cost_cents",
      mission.usage.model_cost_cents,
      mission.budget.model_cost_limit_cents,
    ],
    [
      "external_spend_cents",
      mission.usage.external_spend_cents,
      mission.budget.external_spend_limit_cents,
    ],
  ];
  for (const [name, used, limit] of budgetChecks) {
    if (limit <= 0) {
      // An unset limit is only anomalous once something was actually spent.
      if (name === "external_spend_cents" && used > 0) {
        alerts.push({
          kind: "budget_anomaly",
          severity: "critical",
          missionId: mission.id,
          message: "External spend was recorded against a zero-spend budget.",
          detail: { budget: name, used, limit },
        });
      }
      continue;
    }
    const share = ratio(used, limit);
    if (share > 1) {
      alerts.push({
        kind: "budget_anomaly",
        severity: "critical",
        missionId: mission.id,
        message: "Recorded usage exceeds the mission budget.",
        detail: { budget: name, used, limit },
      });
    } else if (share >= BUDGET_WARNING_RATIO) {
      alerts.push({
        kind: "budget_anomaly",
        severity: "warning",
        missionId: mission.id,
        message: "A mission budget is nearly exhausted.",
        detail: { budget: name, used, limit },
      });
    }
  }

  return alerts;
}
