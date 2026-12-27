"use client";

import { useState } from "react";
import { Bot, CheckCircle2, Loader2, ShieldCheck, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  applyMissionPlaybook,
  createDefaultMissionForm,
  MISSION_PLAYBOOKS,
  type MissionSetupForm,
} from "@/lib/work/mission-client";
import { MissionScopePicker } from "./mission-scope-picker";
import type { MissionSetupCatalog } from "./mission-ui-types";

type MissionSetupFormProps = {
  catalog: MissionSetupCatalog;
  defaultTimezone: string;
  initialForm?: MissionSetupForm;
  mode?: "create" | "edit";
  saving: boolean;
  showCancel: boolean;
  onCancel: () => void;
  onSubmit: (form: MissionSetupForm) => Promise<void>;
};

const INPUT_CLASS = "h-10 rounded-[8px]";
const SELECT_CLASS =
  "h-10 w-full rounded-[8px] border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

function applyRevenueEngineTemplate(form: MissionSetupForm): MissionSetupForm {
  return {
    ...form,
    title: "Revenue Engine",
    objective:
      "Keep working to make me money, without waiting for me to assign each task. Study my connected accounts, past work, skills, and audience to find the highest-value earning opportunities available to me right now, then advance them end to end: do the research, build the offer, write the content, prepare the outreach, and carry each one as far as it can go on its own. When something finishes, stalls, or stops being worth the time, move straight to the next best opportunity and tell me what you learned. Optimize for money actually earned, not activity.",
    // Revenue mode settles the target on an external record rather than on a
    // document the mission wrote itself, so "earned" means the money landed.
    objectiveMode: "revenue",
    autonomy: "autopilot",
    metricLabel: "Money earned",
    metricTarget: 1_000,
    metricUnit: "USD",
    // The old template forbade acting without approval, which is the opposite
    // of what autopilot is for. These are the limits that still make sense when
    // nobody is going to be asked: earn rather than gamble, never dress an
    // estimate up as income, and take on no obligations in the owner's name.
    nonGoalsText: [
      "Do not move, trade, or invest my money. Earn new money instead.",
      "Do not report projected or estimated income as money actually earned.",
      "Do not use spam, deception, or tactics that break a platform's rules.",
      "Do not commit me to contracts, subscriptions, or recurring obligations.",
    ].join("\n"),
    knowledgeAccess: "all_available",
    skillAccess: "all_available",
    toolAccess: "all_available",
    mcpAccess: "all_connected",
    browserAccess: "public_web",
    scheduleMode: "interval",
    intervalMinutes: 60,
  };
}

// Returns exactly what still blocks saving, so the submit button can explain
// itself instead of sitting disabled with no reason.
function missionFormIssues(form: MissionSetupForm): string[] {
  const issues: string[] = [];

  if (form.title.trim().length < 3) {
    issues.push("Give the mission a name of at least 3 characters.");
  }
  if (form.objective.trim().length < 20) {
    issues.push(
      `Describe the objective in at least 20 characters (currently ${form.objective.trim().length}).`
    );
  }
  // Adaptive is the only mode that builds no metric, so every other mode has to
  // carry a complete one.
  if (form.objectiveMode !== "adaptive") {
    if (form.metricLabel.trim().length === 0) {
      issues.push("Name the success measure, or switch to an adaptive outcome.");
    }
    if (!Number.isFinite(form.metricTarget) || form.metricTarget <= 0) {
      issues.push("Set a success target greater than zero.");
    }
    if (form.metricUnit.trim().length === 0) {
      issues.push("Set the unit for the success target.");
    }
  }
  if (!Number.isFinite(form.modelBudgetDollars) || form.modelBudgetDollars < 0) {
    issues.push("Set an AI allowance of $0 or more.");
  }
  if (
    !Number.isFinite(form.externalSpendBudgetDollars) ||
    form.externalSpendBudgetDollars < 0
  ) {
    issues.push("Set a spending cap of $0 or more.");
  }
  if (!Number.isFinite(form.maxCycles) || form.maxCycles < 1) {
    issues.push("Allow at least 1 cycle.");
  }
  if (!Number.isFinite(form.maxActionsPerCycle) || form.maxActionsPerCycle < 1) {
    issues.push("Allow at least 1 action per cycle.");
  }
  if (!Number.isFinite(form.maxRuntimeMinutes) || form.maxRuntimeMinutes < 1) {
    issues.push("Set a runtime limit of at least 1 minute.");
  }
  if (
    !Number.isFinite(form.maxConsecutiveFailures) ||
    form.maxConsecutiveFailures < 1
  ) {
    issues.push("Pause after at least 1 consecutive failure.");
  }
  if (
    !Number.isFinite(form.maxNoProgressCycles) ||
    form.maxNoProgressCycles < 1
  ) {
    issues.push("Pause after at least 1 cycle without progress.");
  }
  if (
    form.scheduleMode === "interval" &&
    (!Number.isFinite(form.intervalMinutes) ||
      form.intervalMinutes < 15 ||
      form.intervalMinutes > 10_080)
  ) {
    issues.push("Set the interval between 15 and 10080 minutes.");
  }

  return issues;
}

export function MissionSetupFormComponent({
  catalog,
  defaultTimezone,
  initialForm,
  mode = "create",
  saving,
  showCancel,
  onCancel,
  onSubmit,
}: MissionSetupFormProps) {
  const [form, setForm] = useState(() =>
    initialForm ?? createDefaultMissionForm(defaultTimezone)
  );
  const [showIssues, setShowIssues] = useState(false);
  const issues = missionFormIssues(form);
  const isValid = issues.length === 0;

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (saving) return;
        if (!isValid) {
          setShowIssues(true);
          return;
        }
        void onSubmit(form);
      }}
    >
      <Card className="rounded-[8px] border-border/80 shadow-sm">
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Bot className="h-4 w-4" aria-hidden />
                {mode === "edit" ? "Edit mission contract" : "Mission contract"}
              </CardTitle>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                {mode === "edit"
                  ? "Saving creates a new contract version, stops any active cycle, and requires a new plan review."
                  : "Describe the work Rearvy should keep advancing. A numeric success target is optional."}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setForm((current) => applyRevenueEngineTemplate(current))}
            >
              <Sparkles className="h-4 w-4" aria-hidden />
              Revenue Engine template
            </Button>
            <select
              aria-label="Business playbook"
              className={`${SELECT_CLASS} w-auto min-w-44`}
              defaultValue=""
              onChange={(event) => {
                if (!event.target.value) return;
                setForm((current) =>
                  applyMissionPlaybook(
                    current,
                    event.target.value as (typeof MISSION_PLAYBOOKS)[number]["id"]
                  )
                );
                event.target.value = "";
              }}
            >
              <option value="">Choose a playbook</option>
              {MISSION_PLAYBOOKS.filter(
                (playbook) => playbook.id !== "revenue-engine"
              ).map((playbook) => (
                <option key={playbook.id} value={playbook.id}>
                  {playbook.label}
                </option>
              ))}
            </select>
          </div>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="space-y-2">
            <Label htmlFor="mission-title">Mission name</Label>
            <Input
              id="mission-title"
              className={INPUT_CLASS}
              value={form.title}
              maxLength={160}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              placeholder="Build a qualified consulting pipeline"
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mission-objective">Objective</Label>
            <Textarea
              id="mission-objective"
              className="min-h-28 rounded-[8px]"
              value={form.objective}
              maxLength={4000}
              onChange={(event) => setForm({ ...form, objective: event.target.value })}
              placeholder="Describe the outcome Rearvy should achieve, for whom, and under which constraints."
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mission-objective-mode">How should Rearvy judge progress?</Label>
            <select
              id="mission-objective-mode"
              className={SELECT_CLASS}
              value={form.objectiveMode}
              onChange={(event) =>
                setForm({
                  ...form,
                  objectiveMode: event.target
                    .value as MissionSetupForm["objectiveMode"],
                })
              }
            >
              <option value="adaptive">Adaptive outcome — keep advancing the objective</option>
              <option value="measurable">Measurable target — track a numeric result</option>
              <option value="revenue">Money earned — count only confirmed income</option>
            </select>
            <p className="text-xs leading-5 text-muted-foreground">
              {form.objectiveMode === "revenue"
                ? "Revenue missions only count money confirmed by an external record, such as an order or a payout. Work the mission produced itself never counts toward the target."
                : "Adaptive missions decide the next useful step from evidence and the approved plan. They still stop at budgets, deadlines, failures, and approval boundaries."}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="mission-autonomy">How much may it do on its own?</Label>
            <select
              id="mission-autonomy"
              className={SELECT_CLASS}
              value={form.autonomy}
              onChange={(event) =>
                setForm({
                  ...form,
                  autonomy: event.target.value as MissionSetupForm["autonomy"],
                })
              }
            >
              <option value="supervised">
                Supervised — ask me before anything leaves my accounts
              </option>
              <option value="autopilot">
                Autopilot — keep working between check-ins once I authorize it
              </option>
            </select>
            <p className="text-xs leading-5 text-muted-foreground">
              {form.autonomy === "autopilot"
                ? "You authorize the run once, and it keeps working between check-ins until the budget runs out or you revoke it. It reads and drafts on its own, but every write, publish, and financial action still waits for your exact approval. Editing this contract cancels the authorization, so new terms always need a fresh one."
                : "Every write, publish, and financial action pauses for you to approve that exact payload and destination before it runs."}
            </p>
          </div>
          {form.autonomy === "autopilot" ? (
            <div className="space-y-2">
              <Label htmlFor="mission-access">When it needs to do something</Label>
              <select
                id="mission-access"
                className={SELECT_CLASS}
                value={form.accessLevel}
                onChange={(event) =>
                  setForm({
                    ...form,
                    accessLevel: event.target.value as MissionSetupForm["accessLevel"],
                  })
                }
              >
                <option value="ask">Ask me first — it asks before anything that changes something</option>
                <option value="full">Full access — it just does the work and only asks about critical things</option>
              </select>
              <p className="text-xs leading-5 text-muted-foreground">
                {form.accessLevel === "full"
                  ? "Routine work (browsing, saving, calendar, documents) runs on its own and it keeps trying when something fails. It still asks before it sends a message or post, spends money, deletes data, or changes system settings, and it never uses passwords or keys."
                  : "It reads and drafts on its own and asks before every write, so you see each change first."}
              </p>
            </div>
          ) : null}
          {form.objectiveMode !== "adaptive" ? (
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px_160px]">
              <div className="space-y-2">
                <Label htmlFor="mission-metric">Success measure</Label>
                <Input
                  id="mission-metric"
                  className={INPUT_CLASS}
                  value={form.metricLabel}
                  maxLength={120}
                  onChange={(event) => setForm({ ...form, metricLabel: event.target.value })}
                  placeholder="Qualified opportunities"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="mission-target">Target</Label>
                <Input
                  id="mission-target"
                  className={INPUT_CLASS}
                  type="number"
                  min={1}
                  value={form.metricTarget}
                  onChange={(event) =>
                    setForm({ ...form, metricTarget: Number(event.target.value) })
                  }
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="mission-unit">Unit</Label>
                <Input
                  id="mission-unit"
                  className={INPUT_CLASS}
                  value={form.metricUnit}
                  maxLength={40}
                  onChange={(event) => setForm({ ...form, metricUnit: event.target.value })}
                  required
                />
              </div>
            </div>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="mission-non-goals">Non-goals and forbidden approaches</Label>
            <Textarea
              id="mission-non-goals"
              className="min-h-24 rounded-[8px]"
              value={form.nonGoalsText}
              onChange={(event) => setForm({ ...form, nonGoalsText: event.target.value })}
              placeholder="One explicit exclusion per line"
            />
          </div>
        </CardContent>
      </Card>

      <Card className="rounded-[8px] border-border/80 shadow-sm">
        <CardHeader>
          <CardTitle className="text-base">Knowledge, skills, and tools</CardTitle>
        </CardHeader>
        <CardContent>
          <MissionScopePicker catalog={catalog} form={form} onChange={setForm} />
        </CardContent>
      </Card>

      <Card className="rounded-[8px] border-border/80 shadow-sm">
        <CardHeader>
          <CardTitle className="text-base">Schedule and limits</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="space-y-2">
            <Label htmlFor="mission-schedule">Wake schedule</Label>
            <select
              id="mission-schedule"
              className={SELECT_CLASS}
              value={form.scheduleMode}
              onChange={(event) =>
                setForm({
                  ...form,
                  scheduleMode: event.target.value as
                    | "manual"
                    | "interval"
                    | "continuous",
                })
              }
            >
              <option value="manual">Manual</option>
              <option value="interval">Recurring interval</option>
              <option value="continuous">Keep working until I stop it</option>
            </select>
          </div>
          {form.scheduleMode === "interval" ? (
            <div className="space-y-2">
              <Label htmlFor="mission-interval">Minutes between cycles</Label>
              <Input
                id="mission-interval"
                className={INPUT_CLASS}
                type="number"
                min={15}
                max={10080}
                value={form.intervalMinutes}
                onChange={(event) =>
                  setForm({ ...form, intervalMinutes: Number(event.target.value) })
                }
              />
            </div>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="mission-model-budget">AI allowance (USD)</Label>
            <Input
              id="mission-model-budget"
              className={INPUT_CLASS}
              type="number"
              min={0}
              step="0.5"
              value={form.modelBudgetDollars}
              onChange={(event) =>
                setForm({ ...form, modelBudgetDollars: Number(event.target.value) })
              }
              aria-describedby="mission-model-budget-help"
            />
            <p
              id="mission-model-budget-help"
              className="text-xs leading-5 text-muted-foreground"
            >
              {form.modelBudgetDollars > 0
                ? "The most this mission may spend on AI in total. It stops when it reaches this."
                : "$0 means no ceiling: the mission keeps working until you stop it."}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="mission-spend-budget">Spending cap (USD)</Label>
            <Input
              id="mission-spend-budget"
              className={INPUT_CLASS}
              type="number"
              min={0}
              step="1"
              value={form.externalSpendBudgetDollars}
              onChange={(event) =>
                setForm({
                  ...form,
                  externalSpendBudgetDollars: Number(event.target.value),
                })
              }
              aria-describedby="mission-spend-budget-help"
            />
            <p
              id="mission-spend-budget-help"
              className="text-xs leading-5 text-muted-foreground"
            >
              {form.externalSpendBudgetDollars > 0
                ? "The most this mission may spend in total on ads, tools, or anything else that costs money."
                : "$0 means the mission cannot spend at all — not that it is unlimited. Raise it to let the mission buy anything."}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="mission-max-cycles">Maximum cycles</Label>
            <Input
              id="mission-max-cycles"
              className={INPUT_CLASS}
              type="number"
              min={1}
              max={10000}
              value={form.maxCycles}
              onChange={(event) =>
                setForm({ ...form, maxCycles: Number(event.target.value) })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mission-cycle-actions">Actions per cycle</Label>
            <Input
              id="mission-cycle-actions"
              className={INPUT_CLASS}
              type="number"
              min={1}
              max={10}
              value={form.maxActionsPerCycle}
              onChange={(event) =>
                setForm({ ...form, maxActionsPerCycle: Number(event.target.value) })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mission-runtime-limit">Runtime limit (minutes)</Label>
            <Input
              id="mission-runtime-limit"
              className={INPUT_CLASS}
              type="number"
              min={1}
              max={525600}
              value={form.maxRuntimeMinutes}
              onChange={(event) =>
                setForm({ ...form, maxRuntimeMinutes: Number(event.target.value) })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mission-failure-limit">Pause after failures</Label>
            <Input
              id="mission-failure-limit"
              className={INPUT_CLASS}
              type="number"
              min={1}
              max={20}
              value={form.maxConsecutiveFailures}
              onChange={(event) =>
                setForm({
                  ...form,
                  maxConsecutiveFailures: Number(event.target.value),
                })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mission-no-progress-limit">Pause without progress</Label>
            <Input
              id="mission-no-progress-limit"
              className={INPUT_CLASS}
              type="number"
              min={1}
              max={20}
              value={form.maxNoProgressCycles}
              onChange={(event) =>
                setForm({
                  ...form,
                  maxNoProgressCycles: Number(event.target.value),
                })
              }
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mission-deadline">Optional deadline</Label>
            <Input
              id="mission-deadline"
              className={INPUT_CLASS}
              type="datetime-local"
              value={form.deadlineAt}
              onChange={(event) => setForm({ ...form, deadlineAt: event.target.value })}
            />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="mission-timezone">Timezone</Label>
            <Input
              id="mission-timezone"
              className={INPUT_CLASS}
              value={form.timezone}
              maxLength={80}
              onChange={(event) => setForm({ ...form, timezone: event.target.value })}
            />
          </div>
          <div className="rounded-[8px] border border-border/70 bg-muted/25 px-3 py-2.5 text-xs leading-5 text-muted-foreground md:col-span-2">
            {form.autonomy === "autopilot"
              ? "On autopilot the mission keeps working inside these ceilings, and anything that writes, publishes, or spends still waits for your exact approval. You confirm both figures again when you authorize the run."
              : "The AI allowance limits model usage. External spend remains $0 unless a future contract explicitly sets a spend budget; financial actions always require an exact approval before execution."}
          </div>
        </CardContent>
      </Card>

      <div className="space-y-3 rounded-[8px] border border-border bg-card p-4 shadow-sm">
        {showIssues && !isValid ? (
          <div
            id="mission-form-issues"
            role="alert"
            className="rounded-[8px] border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive"
          >
            <p className="font-medium">
              {issues.length === 1
                ? "One thing still needs attention:"
                : `${issues.length} things still need attention:`}
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 leading-6">
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2 text-sm">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            {form.autonomy === "autopilot" ? (
              <p className="leading-6 text-muted-foreground">
                On autopilot, reads and private drafts run between check-ins
                inside the budget ceilings. Writes, publishing, and financial
                actions still require exact approval. Destructive, credential,
                and administrative actions are denied. Saving only creates the
                mission; it does nothing until you authorize the run.
              </p>
            ) : (
              <p className="leading-6 text-muted-foreground">
                Reads and private drafts may be automatic after plan approval. Writes,
                publishing, and financial actions require exact approval. Destructive,
                credential, and administrative actions are denied.
              </p>
            )}
          </div>
          <div className="flex shrink-0 gap-2">
            {showCancel ? (
              <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
                Cancel
              </Button>
            ) : null}
            <Button type="submit" disabled={saving} aria-describedby="mission-form-issues">
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <CheckCircle2 className="h-4 w-4" aria-hidden />
              )}
              {mode === "edit" ? "Save new contract version" : "Save draft mission"}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}
