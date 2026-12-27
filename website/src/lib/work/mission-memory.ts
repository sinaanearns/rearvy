import { createHash } from "node:crypto";

import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import type { MissionEvaluation } from "./mission-evaluator";
import type { WorkMissionActionReceipt } from "./mission-runtime-contracts";
import { WorkMissionValidationError } from "./missions";

/**
 * Mission memory and reviewed procedure improvement.
 *
 * Two boundaries matter here. First, an episode is a compact, source-labelled
 * record scoped to one mission and one owner; retrieval never crosses a tenant
 * and never returns a revoked source. Second, a procedure's score moves only on
 * evidence: receipts and verified outcomes. A model asserting that a procedure
 * worked well changes nothing, and a proposed procedure stays inactive until a
 * human review succeeds.
 */
export type MissionEpisodeOutcome =
  | "succeeded"
  | "partial"
  | "failed"
  | "denied"
  | "no_progress";

export type MissionEpisode = {
  id: string;
  user_id: string;
  tenant_id: string;
  mission_id: string;
  cycle_id: string;
  contract_version: number;
  summary: string;
  source_labels: string[];
  outcome: MissionEpisodeOutcome;
  verified: boolean;
  revoked: boolean;
  created_at: string;
};

const MAX_SUMMARY_LENGTH = 600;
const MAX_SOURCE_LABELS = 8;

function compact(value: string, maxLength = MAX_SUMMARY_LENGTH) {
  return redactSensitiveMemoryText(value)
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function sourceLabel(receipt: WorkMissionActionReceipt) {
  if (receipt.mcp_server_id && receipt.operation_name) {
    return `connector:${receipt.mcp_server_id}/${receipt.operation_name}`;
  }
  if (receipt.tool_name) return `tool:${receipt.tool_name}`;
  return `capability:${receipt.capability_id}`;
}

function resolveOutcome(
  receipts: WorkMissionActionReceipt[],
  evaluation: Pick<MissionEvaluation, "progressed">
): MissionEpisodeOutcome {
  if (receipts.length === 0) return "no_progress";
  if (receipts.some((entry) => entry.status === "denied")) return "denied";
  const succeeded = receipts.filter((entry) => entry.status === "succeeded").length;
  if (succeeded === 0) return "failed";
  if (succeeded < receipts.length) return "partial";
  return evaluation.progressed ? "succeeded" : "no_progress";
}

/**
 * Builds one episode from what a cycle actually did. The summary describes
 * receipts, never model narration, so a mission cannot remember something that
 * did not happen.
 */
export function buildMissionEpisode(input: {
  missionId: string;
  cycleId: string;
  userId: string;
  tenantId: string;
  contractVersion: number;
  receipts: WorkMissionActionReceipt[];
  evaluation: Pick<MissionEvaluation, "activity" | "progressed" | "metrics">;
  now: string;
}): MissionEpisode {
  const { activity } = input.evaluation;
  const outcome = resolveOutcome(input.receipts, input.evaluation);
  const verified = input.evaluation.metrics.some(
    (metric) => metric.verified_value > 0
  );
  const headline = `${activity.actionsSucceeded}/${activity.actionsAttempted} actions succeeded, ${activity.evidenceItems} evidence item${activity.evidenceItems === 1 ? "" : "s"} retained.`;
  const failure = input.receipts.find(
    (entry) => entry.status === "failed" || entry.status === "denied"
  );
  return {
    id: `mission-episode_${input.cycleId}`,
    user_id: input.userId,
    tenant_id: input.tenantId,
    mission_id: input.missionId,
    cycle_id: input.cycleId,
    contract_version: input.contractVersion,
    summary: compact(
      failure?.error ? `${headline} Last problem: ${failure.error}` : headline
    ),
    source_labels: Array.from(
      new Set(input.receipts.map(sourceLabel))
    ).slice(0, MAX_SOURCE_LABELS),
    outcome,
    verified,
    revoked: false,
    created_at: input.now,
  };
}

export type MissionEpisodeQuery = {
  userId: string;
  tenantId: string;
  missionId: string;
  contractVersion?: number;
  /** Sources the contract no longer permits; episodes citing them are excluded. */
  revokedSourceLabels?: string[];
  limit?: number;
};

/**
 * Selects episodes a planner may see. Ownership, tenant, and mission all have
 * to match; revoked sources are excluded even when the episode itself is still
 * stored, because the user withdrew that source.
 */
export function selectRelevantMissionEpisodes(
  episodes: MissionEpisode[],
  query: MissionEpisodeQuery
): MissionEpisode[] {
  const revoked = new Set(query.revokedSourceLabels ?? []);
  const limit = Math.min(Math.max(query.limit ?? 5, 1), 20);
  return episodes
    .filter(
      (episode) =>
        episode.user_id === query.userId &&
        episode.tenant_id === query.tenantId &&
        episode.mission_id === query.missionId &&
        !episode.revoked &&
        (query.contractVersion === undefined ||
          episode.contract_version === query.contractVersion) &&
        !episode.source_labels.some((label) => revoked.has(label))
    )
    .sort((left, right) => right.created_at.localeCompare(left.created_at))
    .slice(0, limit);
}

export type MissionProcedureStatus =
  | "active"
  | "proposed"
  | "rejected"
  | "retired";

export type MissionProcedureStats = {
  attempts: number;
  successes: number;
  verified_successes: number;
};

export type MissionProcedure = {
  id: string;
  user_id: string;
  tenant_id: string;
  mission_id: string | null;
  name: string;
  version: number;
  body: string;
  body_digest: string;
  status: MissionProcedureStatus;
  stats: MissionProcedureStats;
  parent_version: number | null;
  sandbox_tested: boolean;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
};

export function digestProcedureBody(body: string) {
  return createHash("sha256").update(body.trim(), "utf8").digest("hex");
}

export function createMissionProcedure(input: {
  id: string;
  userId: string;
  tenantId: string;
  missionId?: string | null;
  name: string;
  body: string;
  now: string;
}): MissionProcedure {
  const body = compact(input.body, 4_000);
  if (!body) {
    throw new WorkMissionValidationError("A procedure needs a body.");
  }
  return {
    id: input.id,
    user_id: input.userId,
    tenant_id: input.tenantId,
    mission_id: input.missionId ?? null,
    name: compact(input.name, 120),
    version: 1,
    body,
    body_digest: digestProcedureBody(body),
    status: "active",
    stats: { attempts: 0, successes: 0, verified_successes: 0 },
    parent_version: null,
    sandbox_tested: true,
    reviewed_by: null,
    reviewed_at: null,
    created_at: input.now,
    updated_at: input.now,
  };
}

/**
 * A proposal is always a new version in `proposed` status. It never mutates the
 * active procedure, so the currently running behavior is unchanged until a
 * review approves the replacement.
 */
export function proposeMissionProcedureUpdate(
  current: MissionProcedure,
  input: { body: string; now: string }
): MissionProcedure {
  const body = compact(input.body, 4_000);
  if (!body) {
    throw new WorkMissionValidationError("A procedure proposal needs a body.");
  }
  if (digestProcedureBody(body) === current.body_digest) {
    throw new WorkMissionValidationError(
      "The proposed procedure is identical to the active one."
    );
  }
  return {
    ...current,
    version: current.version + 1,
    body,
    body_digest: digestProcedureBody(body),
    status: "proposed",
    parent_version: current.version,
    // Statistics belong to the version that earned them.
    stats: { attempts: 0, successes: 0, verified_successes: 0 },
    sandbox_tested: false,
    reviewed_by: null,
    reviewed_at: null,
    updated_at: input.now,
  };
}

export function recordMissionProcedureSandboxRun(
  proposal: MissionProcedure,
  input: { passed: boolean; now: string }
): MissionProcedure {
  if (proposal.status !== "proposed") {
    throw new WorkMissionValidationError(
      "Only a proposed procedure can be sandbox tested."
    );
  }
  return {
    ...proposal,
    sandbox_tested: input.passed === true,
    updated_at: input.now,
  };
}

/**
 * Review is the only path to activation, and it requires a passing sandbox run
 * first. An unreviewed or untested proposal can never become active.
 */
export function reviewMissionProcedure(
  proposal: MissionProcedure,
  input: { approve: boolean; reviewerId: string; now: string }
): MissionProcedure {
  if (proposal.status !== "proposed") {
    throw new WorkMissionValidationError(
      "Only a proposed procedure can be reviewed."
    );
  }
  if (input.approve && !proposal.sandbox_tested) {
    throw new WorkMissionValidationError(
      "A procedure cannot be activated before its sandbox test passes."
    );
  }
  return {
    ...proposal,
    status: input.approve ? "active" : "rejected",
    reviewed_by: compact(input.reviewerId, 240) || "unknown",
    reviewed_at: input.now,
    updated_at: input.now,
  };
}

export function rollbackMissionProcedure(
  current: MissionProcedure,
  previous: MissionProcedure,
  now: string
): MissionProcedure {
  if (previous.name !== current.name || previous.user_id !== current.user_id) {
    throw new WorkMissionValidationError(
      "A rollback target must be an earlier version of the same procedure."
    );
  }
  if (previous.version >= current.version) {
    throw new WorkMissionValidationError(
      "A rollback target must be an earlier version."
    );
  }
  return {
    ...previous,
    status: "active",
    updated_at: now,
  };
}

export type MissionProcedureDiff = {
  changed: boolean;
  fromVersion: number;
  toVersion: number;
  addedLines: string[];
  removedLines: string[];
};

export function diffMissionProcedure(
  from: MissionProcedure,
  to: MissionProcedure
): MissionProcedureDiff {
  const fromLines = from.body.split(/(?<=\.)\s+/);
  const toLines = to.body.split(/(?<=\.)\s+/);
  const fromSet = new Set(fromLines);
  const toSet = new Set(toLines);
  return {
    changed: from.body_digest !== to.body_digest,
    fromVersion: from.version,
    toVersion: to.version,
    addedLines: toLines.filter((line) => !fromSet.has(line)),
    removedLines: fromLines.filter((line) => !toSet.has(line)),
  };
}

/**
 * Statistics move only from receipts and verified outcomes. An attempt is a
 * receipt that exists; a success is a receipt that succeeded; a verified
 * success additionally requires the evaluator to have accepted evidence.
 */
export function updateMissionProcedureStats(
  procedure: MissionProcedure,
  input: {
    receipts: WorkMissionActionReceipt[];
    evaluation: Pick<MissionEvaluation, "metrics">;
    previousMetrics?: Array<{ id: string; verified_value: number }>;
    now: string;
  }
): MissionProcedure {
  if (procedure.status !== "active") {
    throw new WorkMissionValidationError(
      "Only an active procedure accumulates statistics."
    );
  }
  const attempts = input.receipts.length;
  if (attempts === 0) return procedure;
  const successes = input.receipts.filter(
    (entry) => entry.status === "succeeded"
  ).length;
  const previous = new Map(
    (input.previousMetrics ?? []).map((metric) => [metric.id, metric.verified_value])
  );
  const verifiedGain = input.evaluation.metrics.some(
    (metric) => metric.verified_value > (previous.get(metric.id) ?? 0)
  );
  return {
    ...procedure,
    stats: {
      attempts: procedure.stats.attempts + attempts,
      successes: procedure.stats.successes + successes,
      verified_successes:
        procedure.stats.verified_successes + (verifiedGain ? 1 : 0),
    },
    updated_at: input.now,
  };
}

export function missionProcedureSuccessRate(procedure: MissionProcedure) {
  if (procedure.stats.attempts === 0) return null;
  return procedure.stats.successes / procedure.stats.attempts;
}
