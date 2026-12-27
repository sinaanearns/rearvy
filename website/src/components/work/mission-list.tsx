"use client";

import {
  Activity,
  Ban,
  CalendarClock,
  CircleDollarSign,
  Clock3,
  Pause,
  Pencil,
  Play,
  ShieldCheck,
  ShieldOff,
  Target,
  Trash2,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MissionPlanReview } from "@/components/work/mission-plan-review";
import type { WorkMission, WorkMissionStatus } from "@/lib/firebase/schema";
import type { WorkMissionPlan } from "@/lib/work/mission-plan";
import type { WorkMissionCycle } from "@/lib/work/mission-runtime-contracts";
import type { WorkMissionControlAction } from "@/lib/work/mission-store";
import {
  describeMissionAutopilotBlock,
  isMissionAutopilotAuthorized,
} from "@/lib/work/missions";

type MissionListProps = {
  missions: WorkMission[];
  plans: Record<string, WorkMissionPlan | undefined>;
  latestCycles: Record<string, WorkMissionCycle | undefined>;
  busyMissionId: string | null;
  onControl: (
    mission: WorkMission,
    action: WorkMissionControlAction
  ) => Promise<void>;
  onCreate: () => void;
  onDelete: (mission: WorkMission) => Promise<void>;
  onEdit: (mission: WorkMission) => void;
  onGeneratePlan: (mission: WorkMission) => Promise<void>;
  onRunMission: (mission: WorkMission) => Promise<void>;
  onReviewPlan: (
    mission: WorkMission,
    plan: WorkMissionPlan,
    action: "approve" | "reject"
  ) => Promise<void>;
  onSetAutopilot: (
    mission: WorkMission,
    action: "authorize_autopilot" | "revoke_autopilot"
  ) => Promise<void>;
};

const STATUS_LABELS: Record<WorkMissionStatus, string> = {
  draft: "Draft",
  awaiting_plan_approval: "Plan review",
  active: "Active",
  running: "Running",
  sleeping: "Scheduled",
  awaiting_action_approval: "Needs approval",
  waiting_external: "Waiting",
  evaluating: "Evaluating",
  paused: "Paused",
  completed: "Completed",
  failed: "Failed",
  canceled: "Canceled",
};

const PAUSABLE_STATUSES = new Set<WorkMissionStatus>([
  "awaiting_plan_approval",
  "active",
  "running",
  "sleeping",
  "awaiting_action_approval",
  "waiting_external",
  "evaluating",
]);

const TERMINAL_STATUSES = new Set<WorkMissionStatus>([
  "completed",
  "canceled",
]);

function statusVariant(status: WorkMissionStatus) {
  if (status === "failed") return "destructive" as const;
  if (status === "active" || status === "running") return "default" as const;
  if (status === "completed") return "secondary" as const;
  return "outline" as const;
}

function formatDate(value: string | Date | null, timezone: string) {
  if (!value) return "Not scheduled";
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "Not scheduled";
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: timezone,
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

function scopeCount(mission: WorkMission) {
  return (
    mission.knowledge_scope.project_ids.length +
    mission.knowledge_scope.memory_ids.length +
    mission.knowledge_scope.source_ids.length +
    mission.knowledge_scope.local_folder_ids.length
  );
}

function scopeSummary(mission: WorkMission) {
  const knowledge =
    mission.knowledge_scope.access === "all_available"
      ? "all available knowledge"
      : `${scopeCount(mission)} selected knowledge sources`;
  const skills =
    mission.skill_scope.access === "all_available"
      ? "all available skills"
      : `${mission.skill_scope.profile_skills.length} selected skills`;
  const tools =
    mission.capability_scope.tool_access === "all_available" &&
    mission.capability_scope.mcp_access === "all_connected"
      ? "all Rearvy and connected tools"
      : mission.capability_scope.tool_access === "all_available"
        ? "all Rearvy tools"
        : mission.capability_scope.mcp_access === "all_connected"
          ? "all connected tools"
          : `${mission.capability_scope.ability_ids.length} capability groups`;
  const web =
    mission.capability_scope.browser_access === "public_web"
      ? "public web enabled"
      : mission.capability_scope.browser_domains.length > 0
        ? `${mission.capability_scope.browser_domains.length} approved web domains`
        : null;
  return [knowledge, skills, tools, web].filter(Boolean).join(" · ");
}

function MissionStatusNote({ mission }: { mission: WorkMission }) {
  if (mission.status === "draft") {
    return (
      <p className="text-xs leading-5 text-muted-foreground">
        Contract saved. No tools have run and no external action has occurred.
      </p>
    );
  }
  if (mission.status === "awaiting_plan_approval") {
    return (
      <p className="text-xs leading-5 text-muted-foreground">
        Review the proposed plan before the mission can become active.
      </p>
    );
  }
  if (mission.status === "awaiting_action_approval") {
    return (
      <p className="text-xs leading-5 text-muted-foreground">
        Execution is paused at a specific action. Review it in Action approvals
        before Rearvy can continue.
      </p>
    );
  }
  if (mission.last_error) {
    return (
      <p className="text-xs leading-5 text-destructive">
        {mission.last_error}
      </p>
    );
  }
  return null;
}

export function MissionList({
  missions,
  plans,
  latestCycles,
  busyMissionId,
  onControl,
  onDelete,
  onCreate,
  onEdit,
  onGeneratePlan,
  onRunMission,
  onReviewPlan,
  onSetAutopilot,
}: MissionListProps) {
  const { confirm, confirmDialog } = useConfirm();

  if (missions.length === 0) {
    return (
      <Card className="rounded-[8px] border-dashed border-border shadow-sm">
        <CardContent className="flex min-h-56 flex-col items-center justify-center gap-3 p-6 text-center">
          <span className="flex h-11 w-11 items-center justify-center rounded-[8px] border bg-background">
            <Target className="h-5 w-5 text-muted-foreground" aria-hidden />
          </span>
          <div>
            <h2 className="font-semibold">No autonomous missions yet</h2>
            <p className="mt-1 max-w-lg text-sm leading-6 text-muted-foreground">
              Start with an outcome and choose exactly which knowledge, skills,
              tools, and web access Rearvy may use.
            </p>
          </div>
          <Button type="button" onClick={onCreate}>
            Create first mission
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      {confirmDialog}
      <div className="grid gap-4 xl:grid-cols-2">
      {missions.map((mission) => {
        const metric = mission.success_metrics[0];
        const latestCycle = latestCycles[mission.id];
        const busy = busyMissionId === mission.id;
        const scheduleLabel =
          mission.schedule.mode === "interval"
            ? `Every ${mission.schedule.interval_minutes} minutes`
            : mission.schedule.mode === "continuous"
              ? "Works until you stop it"
              : "Manual schedule";

        return (
          <Card
            key={mission.id}
            className="flex rounded-[8px] border-border/80 shadow-sm"
          >
            <div className="flex min-w-0 flex-1 flex-col">
              <CardHeader className="gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="truncate text-base">
                      {mission.title}
                    </CardTitle>
                    <p className="mt-1 line-clamp-3 text-sm leading-6 text-muted-foreground">
                      {mission.objective}
                    </p>
                  </div>
                  <Badge variant={statusVariant(mission.status)}>
                    {STATUS_LABELS[mission.status]}
                  </Badge>
                </div>
                <MissionStatusNote mission={mission} />
              </CardHeader>
              <CardContent className="mt-auto space-y-4">
                {metric ? (
                  <div className="rounded-[8px] border border-border/70 bg-muted/25 p-3">
                    <div className="flex items-start justify-between gap-3 text-sm">
                      <span className="font-medium">{metric.label}</span>
                      <span className="shrink-0 text-muted-foreground">
                        {metric.verified_value} / {metric.target} {metric.unit}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-[width]"
                        style={{
                          width: `${Math.min(
                            100,
                            (metric.verified_value / metric.target) * 100
                          )}%`,
                        }}
                      />
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">
                      Verified: {metric.verified_value}. Estimated: {metric.estimated_value}.
                      Estimates are never counted as verified outcomes.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-[8px] border border-border/70 bg-muted/25 p-3">
                    <p className="text-sm font-medium">Adaptive outcome</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      This mission does not require a numeric success metric.
                      Rearvy records evidence and progress against the stated
                      outcome instead.
                    </p>
                  </div>
                )}

                <MissionPlanReview
                  mission={mission}
                  plan={plans[mission.id] ?? null}
                  busy={busy}
                  onGenerate={onGeneratePlan}
                  onReview={onReviewPlan}
                />

                {latestCycle ? (
                  <div className="flex items-start gap-2 rounded-[8px] border border-border/70 bg-muted/20 p-3">
                    <Activity className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-medium">Latest cycle</p>
                        <Badge variant="outline">{latestCycle.status}</Badge>
                      </div>
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                        {latestCycle.summary || "Cycle state was retained without a summary."}
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {formatDate(latestCycle.finished_at ?? latestCycle.created_at, mission.schedule.timezone)}
                        {latestCycle.artifact_id ? " · Evidence artifact retained" : ""}
                      </p>
                    </div>
                  </div>
                ) : null}

                <dl className="grid gap-3 text-xs text-muted-foreground sm:grid-cols-2">
                  <div className="flex items-start gap-2">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <div>
                      <dt className="font-medium text-foreground">Contract scope</dt>
                      <dd>{scopeSummary(mission)}</dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <div>
                      <dt className="font-medium text-foreground">Schedule</dt>
                      <dd>{scheduleLabel}</dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <CircleDollarSign className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <div>
                      <dt className="font-medium text-foreground">AI allocation</dt>
                      <dd>
                        {formatCurrency(mission.usage.model_cost_cents)} of {formatCurrency(mission.budget.model_cost_limit_cents)}
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    <div>
                      <dt className="font-medium text-foreground">Next wake</dt>
                      <dd>{formatDate(mission.next_wake_at, mission.schedule.timezone)}</dd>
                    </div>
                  </div>
                </dl>

                {mission.autonomy === "autopilot" &&
                !TERMINAL_STATUSES.has(mission.status) ? (
                  // An autopilot mission with no valid grant is stopped, not
                  // running quietly. Say which it is, and why, rather than
                  // leaving the owner to infer it from a stalled cycle count.
                  isMissionAutopilotAuthorized(mission) ? (
                    <p className="flex items-start gap-2 rounded-[8px] border border-border/70 bg-muted/25 px-3 py-2 text-xs leading-5 text-muted-foreground">
                      <ShieldCheck
                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        aria-hidden
                      />
                      <span>
                        {mission.access_level === "full"
                          ? "Full access. It does routine work on its own and only asks about the critical things: sending messages or posts, spending money, deleting data, and system changes."
                          : "Running between check-ins. Reads and drafts run on their own; writes, publishing, and spending wait for your exact approval."}{" "}
                        {mission.budget.model_cost_limit_cents > 0
                          ? `It may use up to ${formatCurrency(
                              mission.budget.model_cost_limit_cents
                            )} of AI allowance.`
                          : "It has no AI allowance ceiling."}{" "}
                        {mission.budget.external_spend_limit_cents > 0
                          ? `It may also spend up to ${formatCurrency(
                              mission.budget.external_spend_limit_cents
                            )} of your money.`
                          : "It cannot spend your money."}
                      </span>
                    </p>
                  ) : (
                    <p
                      role="status"
                      className="flex items-start gap-2 rounded-[8px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-700 dark:text-amber-400"
                    >
                      <ShieldOff
                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        aria-hidden
                      />
                      <span>
                        {describeMissionAutopilotBlock(mission) ??
                          "Autopilot is not authorized for this mission."}{" "}
                        It will not run until you authorize it.
                      </span>
                    </p>
                  )
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                  <p className="text-xs text-muted-foreground">
                    Contract v{mission.version} ·{" "}
                    {mission.schedule.mode === "continuous"
                      ? `${mission.usage.cycles} cycles · ${mission.usage.actions} actions so far`
                      : `${mission.usage.cycles}/${mission.budget.max_cycles} cycles · ${mission.usage.actions}/${mission.budget.max_total_actions} actions`}
                  </p>
                  <div className="flex gap-2">
                    {!TERMINAL_STATUSES.has(mission.status) ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => onEdit(mission)}
                      >
                        <Pencil className="h-4 w-4" aria-hidden />
                        Edit
                      </Button>
                    ) : null}
                    {mission.autonomy === "autopilot" &&
                    !TERMINAL_STATUSES.has(mission.status) ? (
                      isMissionAutopilotAuthorized(mission) ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void onSetAutopilot(mission, "revoke_autopilot")
                          }
                        >
                          <ShieldOff className="h-4 w-4" aria-hidden />
                          Revoke autopilot
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy}
                          onClick={() => {
                            void (async () => {
                              const spendCents =
                                mission.budget.external_spend_limit_cents;
                              const ok = await confirm({
                                title: `Let “${mission.title}” keep working between check-ins?`,
                                // A $0 cap means the mission may not spend at
                                // all, so naming it as a spending limit would
                                // read as permission to spend $0.00 rather than
                                // as a prohibition.
                                description: mission.access_level === "full"
                                  ? `With full access it does routine work (browsing, saving, calendar, documents) on its own, without asking. It still asks you before it sends a message or posts, spends money, deletes anything, or changes system settings, and it never uses passwords or keys. It keeps going until it uses ${formatCurrency(
                                      mission.budget.model_cost_limit_cents
                                    )} of AI allowance${
                                      spendCents > 0
                                        ? ` or ${formatCurrency(spendCents)} of your money`
                                        : ""
                                    }, or you revoke it.${
                                      mission.budget.model_cost_limit_cents === 0
                                        ? " A $0 AI allowance here means no ceiling."
                                        : ""
                                    }`
                                  : `It will read and draft without asking again, and still wait for your exact approval before any write, publish, or financial action, until it uses ${formatCurrency(
                                  mission.budget.model_cost_limit_cents
                                )} of AI allowance${
                                  spendCents > 0
                                    ? ` or ${formatCurrency(spendCents)} of your money`
                                    : ""
                                }, or you revoke it.${
                                  spendCents > 0
                                    ? ""
                                    : " It cannot spend money: the spending cap is $0."
                                } Destructive, credential, and administrative actions stay blocked.`,
                                confirmLabel: "Authorize run",
                                cancelLabel: "Not yet",
                              });
                              if (ok) {
                                await onSetAutopilot(
                                  mission,
                                  "authorize_autopilot"
                                );
                              }
                            })();
                          }}
                        >
                          <ShieldCheck className="h-4 w-4" aria-hidden />
                          Authorize run
                        </Button>
                      )
                    ) : null}
                    {(mission.status === "active" ||
                      mission.status === "sleeping") &&
                    mission.approved_plan_version === mission.version ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => void onRunMission(mission)}
                      >
                        <Play className="h-4 w-4" aria-hidden />
                        Run now
                      </Button>
                    ) : null}
                    {PAUSABLE_STATUSES.has(mission.status) ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void onControl(mission, "pause")}
                      >
                        <Pause className="h-4 w-4" aria-hidden />
                        Pause
                      </Button>
                    ) : null}
                    {mission.status === "paused" ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void onControl(mission, "resume")}
                      >
                        <Play className="h-4 w-4" aria-hidden />
                        Resume
                      </Button>
                    ) : null}
                    {!TERMINAL_STATUSES.has(mission.status) ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          void (async () => {
                            const ok = await confirm({
                              title: `Cancel “${mission.title}”?`,
                              description:
                                "This mission stops for good and cannot be resumed.",
                              confirmLabel: "Cancel mission",
                              cancelLabel: "Keep it",
                              destructive: true,
                            });
                            if (ok) await onControl(mission, "cancel");
                          })();
                        }}
                      >
                        <Ban className="h-4 w-4" aria-hidden />
                        Cancel
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => {
                        void (async () => {
                          const ok = await confirm({
                            title: `Delete “${mission.title}”?`,
                            description:
                              "This also removes its plans, cycles, and receipts. It cannot be undone.",
                            confirmLabel: "Delete permanently",
                            cancelLabel: "Keep it",
                            destructive: true,
                          });
                          if (ok) await onDelete(mission);
                        })();
                      }}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                      Delete
                    </Button>
                  </div>
                </div>
              </CardContent>
            </div>
          </Card>
        );
      })}
      </div>
    </>
  );
}
