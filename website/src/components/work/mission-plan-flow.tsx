"use client";

import { useState } from "react";
import {
  ChevronDown,
  CircleCheck,
  Flag,
  HandHelping,
  PauseCircle,
  Play,
  Repeat2,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import type { WorkMissionRiskClass } from "@/lib/firebase/schema";
import type { WorkMissionPlan } from "@/lib/work/mission-plan";

type MissionPlanFlowProps = {
  objective: string;
  plan: WorkMissionPlan;
  getEvidenceLabel: (evidenceId: string) => string;
  formatParameters: (value: Record<string, unknown>) => string;
};

const AUTOMATIC_RISKS = new Set<WorkMissionRiskClass>(["read", "draft"]);

/** Plain-language description of what a step actually does to the outside world. */
function riskMeaning(risk: WorkMissionRiskClass) {
  switch (risk) {
    case "read":
      return "Only reads information. Nothing changes.";
    case "draft":
      return "Prepares something privately. Nothing is sent.";
    case "write":
      return "Changes real data, so it stops for your approval.";
    case "publish":
      return "Sends or publishes externally, so it stops for your approval.";
    case "financial":
      return "Involves money, so it stops for your approval.";
    default:
      return "Blocked by policy and never runs.";
  }
}

function StepRail({
  index,
  total,
  needsApproval,
}: {
  index: number;
  total: number;
  needsApproval: boolean;
}) {
  return (
    <div className="flex w-8 shrink-0 flex-col items-center self-stretch">
      <span
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
          needsApproval
            ? "border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-400"
            : "border-border bg-muted text-foreground"
        }`}
      >
        {index + 1}
      </span>
      {index < total - 1 ? (
        <span className="mt-1 w-px flex-1 bg-border" aria-hidden />
      ) : null}
    </div>
  );
}

export function MissionPlanFlow({
  objective,
  plan,
  getEvidenceLabel,
  formatParameters,
}: MissionPlanFlowProps) {
  const [openStepId, setOpenStepId] = useState<string | null>(null);
  const approvalSteps = plan.actions.filter(
    (action) => !AUTOMATIC_RISKS.has(action.risk)
  );

  return (
    <div className="space-y-3">
      {/* Start */}
      <div className="flex items-start gap-3 rounded-[8px] border border-border/70 bg-muted/25 px-3 py-2.5">
        <Play className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Start
          </p>
          <p className="mt-1 line-clamp-3 text-sm leading-6">{objective}</p>
        </div>
      </div>

      {/* Steps */}
      <ol className="space-y-0">
        {plan.actions.map((action, index) => {
          const needsApproval = !AUTOMATIC_RISKS.has(action.risk);
          const isOpen = openStepId === action.id;

          return (
            <li key={action.id} className="flex gap-3">
              <StepRail
                index={index}
                total={plan.actions.length}
                needsApproval={needsApproval}
              />

              <div className="min-w-0 flex-1 pb-3">
                <div
                  className={`rounded-[8px] border px-3 py-2.5 ${
                    needsApproval
                      ? "border-amber-500/40 bg-amber-500/[0.06]"
                      : "border-border/60 bg-muted/20"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="min-w-0 text-sm font-medium leading-6">
                      {action.title}
                    </p>
                    <Badge
                      variant={needsApproval ? "outline" : "secondary"}
                      className={
                        needsApproval
                          ? "border-amber-500/50 text-amber-600 dark:text-amber-400"
                          : undefined
                      }
                    >
                      {needsApproval ? (
                        <>
                          <PauseCircle className="h-3 w-3" aria-hidden />
                          Asks you first
                        </>
                      ) : (
                        <>
                          <CircleCheck className="h-3 w-3" aria-hidden />
                          Runs on its own
                        </>
                      )}
                    </Badge>
                  </div>

                  <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
                    <span className="font-medium text-foreground/80">Why: </span>
                    {action.rationale}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    <span className="font-medium text-foreground/80">
                      You get:{" "}
                    </span>
                    {action.expected_outcome}
                  </p>

                  {action.destination ? (
                    <p className="mt-1 break-all text-xs leading-5 text-muted-foreground">
                      <span className="font-medium text-foreground/80">
                        Goes to:{" "}
                      </span>
                      {action.destination}
                    </p>
                  ) : null}

                  <p className="mt-1.5 text-[11px] leading-5 text-muted-foreground">
                    {riskMeaning(action.risk)}
                  </p>

                  <button
                    type="button"
                    onClick={() => setOpenStepId(isOpen ? null : action.id)}
                    aria-expanded={isOpen}
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  >
                    <ChevronDown
                      className={`h-3 w-3 transition-transform ${isOpen ? "rotate-180" : ""}`}
                      aria-hidden
                    />
                    {isOpen ? "Hide technical detail" : "Technical detail"}
                  </button>

                  {isOpen ? (
                    <div className="mt-2 space-y-1 rounded-[6px] border border-border/60 bg-background px-2.5 py-2">
                      <p className="break-words text-[11px] text-muted-foreground">
                        {action.tool_name
                          ? `Rearvy tool: ${action.tool_name}`
                          : `MCP operation: ${action.mcp_server_id}/${action.operation_name}`}
                      </p>
                      <p className="break-words font-mono text-[11px] text-muted-foreground">
                        {formatParameters(action.parameters)}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Evidence: {action.evidence_ids.map(getEvidenceLabel).join(", ")}
                      </p>
                    </div>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      {/* Finish */}
      <div className="flex items-start gap-3 rounded-[8px] border border-border/70 bg-muted/25 px-3 py-2.5">
        <Flag className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Then
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-sm leading-6">
            <Repeat2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
            Rearvy reviews what it learned and continues in about{" "}
            {plan.next_wake_minutes} minutes.
          </p>
        </div>
      </div>

      {/* What it will need from you */}
      <div className="rounded-[8px] border border-border/60 bg-muted/20 p-3">
        <p className="flex items-center gap-1.5 text-xs font-medium">
          <HandHelping className="h-3.5 w-3.5 shrink-0" aria-hidden />
          What Rearvy needs from you
        </p>
        {approvalSteps.length > 0 ? (
          <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
            {approvalSteps.length === 1
              ? "1 step will pause and show you the exact action before it runs:"
              : `${approvalSteps.length} steps will pause and show you the exact action before they run:`}{" "}
            {approvalSteps.map((action) => action.title).join(", ")}.
          </p>
        ) : (
          <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
            Nothing in this plan touches the outside world, so it can run start to
            finish without interrupting you.
          </p>
        )}
        <p className="mt-2 text-xs font-medium">Before you approve, check these</p>
        <ul className="mt-1.5 space-y-1.5 text-xs leading-5 text-muted-foreground">
          {plan.assumptions.map((assumption, index) => (
            <li key={`${index}-${assumption}`} className="flex gap-2">
              <span aria-hidden>•</span>
              <span>{assumption}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
          If any of these is wrong, reject the plan and edit the mission instead of
          approving it.
        </p>
      </div>
    </div>
  );
}
