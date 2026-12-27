"use client";

import {
  Check,
  CircleDollarSign,
  Clock3,
  ListChecks,
  Loader2,
  ShieldCheck,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MissionPlanFlow } from "@/components/work/mission-plan-flow";
import type { WorkMission } from "@/lib/firebase/schema";
import type { WorkMissionPlan } from "@/lib/work/mission-plan";

type MissionPlanReviewProps = {
  mission: WorkMission;
  plan: WorkMissionPlan | null;
  busy: boolean;
  onGenerate: (mission: WorkMission) => Promise<void>;
  onReview: (
    mission: WorkMission,
    plan: WorkMissionPlan,
    action: "approve" | "reject"
  ) => Promise<void>;
};

const SENSITIVE_PARAMETER_KEY =
  /(?:password|passwd|secret|token|cookie|authorization|api[_-]?key|private[_-]?key|credential)/i;

function sanitizeParameters(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[truncated]";
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return value.trim().slice(0, 1_000);
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeParameters(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>
    ).slice(0, 50)) {
      result[key] = SENSITIVE_PARAMETER_KEY.test(key)
        ? "[redacted]"
        : sanitizeParameters(entry, depth + 1);
    }
    return result;
  }
  return String(value).slice(0, 500);
}

function formatParameters(value: Record<string, unknown>) {
  try {
    const serialized = JSON.stringify(sanitizeParameters(value));
    return serialized.length > 500 ? `${serialized.slice(0, 500)}…` : serialized;
  } catch {
    return "[Parameters could not be rendered safely]";
  }
}

export function MissionPlanReview({
  mission,
  plan,
  busy,
  onGenerate,
  onReview,
}: MissionPlanReviewProps) {
  const supportsPlanning =
    mission.capability_scope.tool_access === "all_available" ||
    mission.capability_scope.mcp_access === "all_connected" ||
    mission.capability_scope.tool_names.length > 0 ||
    mission.capability_scope.mcp_server_ids.length > 0;
  const estimatedModelCostCents = plan?.actions.reduce(
    (total, action) => total + action.estimated_model_cost_cents,
    0
  );
  const estimatedExternalSpendCents = plan?.actions.reduce(
    (total, action) => total + action.external_spend_cents,
    0
  );
  const sourceLabels = new Map(
    plan?.context_sources.map((source) => [source.id, source.label]) ?? []
  );

  const getEvidenceLabel = (evidenceId: string) =>
    evidenceId === "mission_contract"
      ? "Mission contract"
      : sourceLabels.get(evidenceId) ?? evidenceId;

  if (mission.status === "draft") {
    return (
      <div className="rounded-[8px] border border-border/70 bg-background p-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2">
            <ListChecks className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <div>
              <p className="text-sm font-medium">Create the first review plan</p>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                Planning reads only the selected context. No mission tool runs until
                you approve the resulting plan.
              </p>
            </div>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={busy || !supportsPlanning}
            onClick={() => void onGenerate(mission)}
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <ListChecks className="h-4 w-4" aria-hidden />
            )}
            Generate plan
          </Button>
        </div>
        {!supportsPlanning ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Select at least one Rearvy capability, connected MCP server, or the
            all-available tool mode before generating a plan.
          </p>
        ) : null}
      </div>
    );
  }

  if (!plan) {
    return mission.status === "awaiting_plan_approval" ? (
      <div className="rounded-[8px] border border-border/70 bg-background p-3 text-xs text-muted-foreground">
        The current plan could not be restored. Refresh before reviewing or
        activating this mission.
      </div>
    ) : null;
  }

  return (
    <div className="space-y-3 rounded-[8px] border border-border/70 bg-background p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">Reviewed execution plan</p>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            {plan.summary}
          </p>
        </div>
        <Badge variant="outline">
          {Math.round(plan.confidence_score * 100)}% confidence
        </Badge>
      </div>

      <MissionPlanFlow
        objective={mission.objective}
        plan={plan}
        getEvidenceLabel={getEvidenceLabel}
        formatParameters={formatParameters}
      />

      <div className="grid gap-3">
        <div className="space-y-2 rounded-[8px] border border-border/60 bg-muted/20 p-3 text-xs text-muted-foreground">
          <div className="flex items-start gap-2">
            <CircleDollarSign className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <p>
              Estimated AI allocation: {estimatedModelCostCents ?? 0} cents.
              External spend: {estimatedExternalSpendCents ?? 0} cents.
            </p>
          </div>
          <div className="flex items-start gap-2">
            <Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <p>Proposed next cycle: in {plan.next_wake_minutes} minutes.</p>
          </div>
        </div>
      </div>

      <div className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <p>
          Tool inputs are validated again at runtime. Read and private-draft work
          may run automatically; external writes, publishing, and financial steps
          pause for exact approval. Destructive, credential, and administrative
          actions remain denied.
        </p>
      </div>

      {mission.status === "awaiting_plan_approval" &&
      plan.status === "awaiting_approval" ? (
        <div className="flex flex-wrap justify-end gap-2 border-t border-border/70 pt-3">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void onReview(mission, plan, "reject")}
          >
            <X className="h-4 w-4" aria-hidden />
            Reject plan
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => void onReview(mission, plan, "approve")}
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Check className="h-4 w-4" aria-hidden />
            )}
            Approve and activate
          </Button>
        </div>
      ) : null}
    </div>
  );
}
