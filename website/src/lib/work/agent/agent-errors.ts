import { WorkMissionValidationError } from "../missions";
import type { AgentUsageKind } from "./agent-config";

/**
 * Why sponsored agent work was refused. Every value is user-presentable: the
 * message says which limit was reached and, for a monthly one, when it resets.
 */
export type AgentLimitCode =
  | "not_invited"
  | "program_closed"
  | "entitlement_unavailable"
  | "monthly_limit"
  | "platform_ceiling"
  | "schedule_limit"
  | "task_limit"
  | "computer_unavailable"
  | "computer_busy"
  /** The user's daily AI allowance is spent, so their computer is paused too. */
  | "ai_allowance";

export class AgentLimitError extends WorkMissionValidationError {
  readonly code: AgentLimitCode;
  readonly kind: AgentUsageKind | null;
  readonly resetsAt: string | null;
  readonly limit: number | null;
  readonly used: number | null;

  constructor(
    code: AgentLimitCode,
    message: string,
    details: {
      kind?: AgentUsageKind | null;
      resetsAt?: string | null;
      limit?: number | null;
      used?: number | null;
    } = {}
  ) {
    super(message);
    this.name = "AgentLimitError";
    this.code = code;
    this.kind = details.kind ?? null;
    this.resetsAt = details.resetsAt ?? null;
    this.limit = details.limit ?? null;
    this.used = details.used ?? null;
  }

  get httpStatus() {
    switch (this.code) {
      case "not_invited":
      case "program_closed":
        return 403;
      case "entitlement_unavailable":
      case "computer_unavailable":
        return 503;
      case "computer_busy":
        return 409;
      default:
        return 429;
    }
  }

  toJSON() {
    return {
      error: this.message,
      code: this.code,
      kind: this.kind,
      resetsAt: this.resetsAt,
      limit: this.limit,
      used: this.used,
    };
  }
}

export function isAgentLimitError(error: unknown): error is AgentLimitError {
  return error instanceof AgentLimitError;
}

const USAGE_LABELS: Record<AgentUsageKind, string> = {
  background_run: "background AI runs",
  browser_seconds: "cloud-browser minutes",
  coding_seconds: "cloud-coding minutes",
};

export function describeUsageKind(kind: AgentUsageKind) {
  return USAGE_LABELS[kind];
}

export function formatResetDate(resetsAt: string) {
  const date = new Date(resetsAt);
  return Number.isFinite(date.getTime())
    ? date.toISOString().slice(0, 10)
    : "the start of next month";
}
