"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Clock3, Loader2, MoreHorizontal, RefreshCw, XCircle } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/confirm-dialog";
import type { AutomationsDashboard } from "@/lib/flows/dashboard";
import { buildRunHistory, type RunHistoryDay } from "@/lib/flows/run-history";
import { cn } from "@/lib/utils";
import { AutomationDialog } from "./automation-dialog";
import { ConnectionsPanel } from "./connections-panel";
import { AutomationIcon, type Appearance } from "./automation-icons";
import { automationsApi, formatRunTime } from "./automations-api";
import { INSTRUCTION_TEMPLATES, type InstructionTemplate } from "@/lib/flows/instruction-templates";
import { describeForm, fromParams, type ScheduleParams } from "@/lib/flows/schedule-form";

type Automation = AutomationsDashboard["automations"][number];
type Run = AutomationsDashboard["runs"][number];
type Template = AutomationsDashboard["templates"][number];

const STATUS_LABEL: Record<string, string> = {
  active: "Active",
  paused: "Paused",
  draft: "Draft",
  archived: "Archived",
};

const RUN_STATUS_LABEL: Record<string, string> = {
  queued: "Queued",
  running: "Running",
  waiting: "Waiting",
  success: "Succeeded",
  failed: "Failed",
  canceled: "Canceled",
};

/** Look of each built-in template, and of the automation it creates. */
const TEMPLATE_APPEARANCE: Record<string, Appearance> = {
  "daily-revenue-digest": { icon: "banknote", color: "orange" },
  "new-lead-capture": { icon: "user-plus", color: "pink" },
  "inbox-triage-drafts": { icon: "mail", color: "pink" },
  "competitor-price-watch": { icon: "glasses", color: "purple" },
  "low-stock-alert": { icon: "package", color: "orange" },
  "negative-review-alert": { icon: "star", color: "pink" },
  "weekly-business-report": { icon: "clipboard-list", color: "blue" },
  "approved-slack-message": { icon: "message-square", color: "purple" },
  "morning-meeting-brief": { icon: "sun", color: "blue" },
  "uptime-check": { icon: "activity", color: "blue" },
  "topic-research-brief": { icon: "lightbulb", color: "purple" },
};

function scheduleLabel(automation: Automation) {
  const form = fromParams(automation.schedule as ScheduleParams | null);
  if (form && (automation.schedule || automation.kind === "instructions")) return describeForm(form);
  if (automation.triggers.length === 0) return "Manual";
  const first = automation.triggers[0];
  const separator = first.indexOf(": ");
  const text = separator >= 0 ? first.slice(separator + 2) : first;
  const label = text.charAt(0).toUpperCase() + text.slice(1);
  return automation.triggers.length > 1 ? `${label} +${automation.triggers.length - 1}` : label;
}

function titleCase(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function dayTitle(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

function RunHistory({ data, onOpenRuns, detailed = false }: { data: AutomationsDashboard; onOpenRuns: () => void; detailed?: boolean }) {
  const history = useMemo<RunHistoryDay[]>(() => buildRunHistory(data.activity, new Date(), { local: true }), [data.activity]);
  const [hovered, setHovered] = useState<number | null>(null);
  const max = Math.max(1, ...history.map((day) => day.total));
  const day = hovered !== null ? history[hovered] : null;
  return (
    <section aria-label="Run history" className="rounded-xl border border-border/70 bg-card px-4 py-4 sm:px-5">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm">
          <span className="font-semibold">Run history</span>
          <span className="ml-2 text-muted-foreground">Last 30 days</span>
        </p>
        {detailed ? (
          <p className="flex items-center gap-4 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden />
              <span className="font-semibold text-foreground">{data.activity.filter((run) => run.succeeded).length}</span> Succeeded
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-red-400" aria-hidden />
              <span className="font-semibold text-foreground">{data.activity.filter((run) => run.failed).length}</span> Failed
            </span>
          </p>
        ) : (
          <button
            type="button"
            onClick={onOpenRuns}
            className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            {data.runCount} {data.runCount === 1 ? "run" : "runs"}
            <ChevronRight className="size-4" aria-hidden />
          </button>
        )}
      </div>
      <div className="relative mt-4" onMouseLeave={() => setHovered(null)}>
        {day && hovered !== null ? (
          <div
            role="tooltip"
            className="pointer-events-none absolute bottom-full z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-border/70 bg-popover px-3 py-1.5 text-sm text-popover-foreground shadow-lg"
            style={{ left: `clamp(80px, ${((hovered + 0.5) / history.length) * 100}%, calc(100% - 80px))` }}
          >
            <span className="font-semibold">{dayTitle(day.date)}</span>
            <span className="text-muted-foreground"> · {day.total} {day.total === 1 ? "run" : "runs"}</span>
            {day.failed > 0 ? <span className="text-red-400"> · {day.failed} failed</span> : null}
          </div>
        ) : null}
        <div className="flex h-14 items-end gap-1" role="img" aria-label={`${data.runCount} runs in the last 30 days`}>
          {history.map((entry, index) => (
            <div
              key={entry.date}
              className="flex h-full flex-1 cursor-default items-end"
              onMouseEnter={() => setHovered(index)}
              onFocus={() => setHovered(index)}
              tabIndex={entry.total > 0 ? 0 : -1}
              aria-label={`${dayTitle(entry.date)}: ${entry.total} runs${entry.failed ? `, ${entry.failed} failed` : ""}`}
            >
              {entry.total > 0 ? (
                <div className="flex w-full flex-col overflow-hidden rounded-full" style={{ height: `${Math.max(14, (entry.total / max) * 100)}%` }}>
                  {entry.failed > 0 ? <div className="w-full shrink-0 bg-red-400" style={{ height: `${Math.max(8, (entry.failed / entry.total) * 100)}%` }} /> : null}
                  <div className={cn("w-full flex-1 bg-emerald-400", hovered === index && "opacity-80")} />
                </div>
              ) : (
                <div className={cn("h-1 w-full rounded-full bg-muted", hovered === index && "bg-muted-foreground/40")} />
              )}
            </div>
          ))}
        </div>
        {detailed ? (
          <div className="mt-2 flex justify-between text-xs text-muted-foreground">
            <span>{dayTitle(history[0].date).replace(/^\w+,\s*/, "")}</span>
            <span>{dayTitle(history[history.length - 1].date).replace(/^\w+,\s*/, "")}</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function StatusBadge({ status, failing }: { status: string; failing: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span
        aria-hidden
        className={cn(
          "size-2 rounded-full",
          failing ? "bg-red-500" : status === "active" ? "bg-emerald-500" : status === "paused" ? "bg-amber-500" : "bg-muted-foreground/50"
        )}
      />
      {failing ? "Failing" : STATUS_LABEL[status] ?? titleCase(status)}
    </span>
  );
}

/** The owner's automations, their runs, and ready-made templates. */
export function AutomationsPage() {
  const { confirm, confirmDialog } = useConfirm();
  const [tab, setTab] = useState<"automations" | "runs">("automations");
  const [data, setData] = useState<AutomationsDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [category, setCategory] = useState("All");
  const [dialogTarget, setDialogTarget] = useState<"new" | string | null>(null);
  const [dialogTemplate, setDialogTemplate] = useState<InstructionTemplate | null>(null);
  const [dialogTab, setDialogTab] = useState<"overview" | "runs">("overview");
  const [dialogRun, setDialogRun] = useState<string | null>(null);

  function openAutomation(id: "new" | string, initialTab: "overview" | "runs" = "overview", runId: string | null = null, template: InstructionTemplate | null = null) {
    setDialogTemplate(template);
    setDialogTab(initialTab);
    setDialogRun(runId);
    setDialogTarget(id);
  }

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setData(await automationsApi<AutomationsDashboard>("/api/automations"));
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load your automations.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const categories = useMemo(
    () => ["All", ...new Set(INSTRUCTION_TEMPLATES.map((t) => t.category)), ...(data?.templates.length ? ["Workflows"] : [])],
    [data]
  );

  const gallery = useMemo(() => {
    const instructions = INSTRUCTION_TEMPLATES.filter((t) => category === "All" || t.category === category).map((t) => ({
      key: t.id,
      name: t.name,
      summary: t.summary,
      hint: t.needs.length ? `Needs: ${t.needs.join(", ")}` : "",
      appearance: t.appearance as Appearance,
      add: () => openAutomation("new", "overview", null, t),
      busyKey: "",
    }));
    const workflows = (category === "All" || category === "Workflows" ? data?.templates ?? [] : []).map((t) => ({
      key: t.id,
      name: t.name,
      summary: t.summary,
      hint: `Step-by-step workflow, added as a draft. Needs: ${t.requires.join(", ")}`,
      appearance: TEMPLATE_APPEARANCE[t.id] ?? { icon: "workflow", color: "blue" },
      add: () => addTemplate(t),
      busyKey: `template:${t.id}`,
    }));
    return [...instructions, ...workflows];
  }, [data, category]);

  async function act(key: string, work: () => Promise<string>) {
    setBusy(key);
    try {
      toast.success(await work());
      await load();
    } catch (actionError) {
      toast.error(actionError instanceof Error ? actionError.message : "That did not work. Try again.");
    } finally {
      setBusy(null);
    }
  }

  function setActive(automation: Automation, active: boolean) {
    void act(automation.id, async () => {
      const result = await automationsApi<{ message: string }>(`/api/automations/${automation.id}`, {
        method: "PATCH",
        body: JSON.stringify({ active }),
      });
      return result.message;
    });
  }

  async function runNow(automation: Automation) {
    const ok = await confirm({
      title: `Run "${automation.name}" now?`,
      description: "It runs once, for real. Steps that need your approval still wait for you.",
      confirmLabel: "Run now",
    });
    if (!ok) return;
    void act(automation.id, async () => {
      const result = await automationsApi<{ status: string; waitingForApproval: boolean; error: { message: string } | null }>(
        `/api/automations/${automation.id}/run`,
        { method: "POST" }
      );
      if (result.status === "failed") throw new Error(result.error?.message || `"${automation.name}" failed.`);
      if (result.waitingForApproval) return `"${automation.name}" is waiting for your approval in chat.`;
      if (result.status === "queued" || result.status === "running") return `"${automation.name}" is running in the background.`;
      return `"${automation.name}" ran successfully.`;
    });
  }

  async function remove(automation: Automation) {
    const ok = await confirm({
      title: `Delete "${automation.name}"?`,
      description: "It stops running and leaves your list. Its run history is kept.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    void act(automation.id, async () => {
      await automationsApi(`/api/automations/${automation.id}`, { method: "DELETE" });
      return `"${automation.name}" was deleted.`;
    });
  }

  function addTemplate(template: Template) {
    void act(`template:${template.id}`, async () => {
      await automationsApi(`/api/automations/templates`, {
        method: "POST",
        body: JSON.stringify({ templateId: template.id, appearance: TEMPLATE_APPEARANCE[template.id] }),
      });
      return `"${template.name}" was added as a draft. Activate it when you're ready.`;
    });
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 animate-in fade-in duration-500">
      {confirmDialog}
      <AutomationDialog
        target={dialogTarget}
        template={dialogTemplate}
        initialTab={dialogTab}
        focusRunId={dialogRun}
        onClose={() => setDialogTarget(null)}
        onChanged={() => void load()}
      />
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex rounded-[10px] border border-border/70 bg-card p-1" role="tablist" aria-label="Automations view">
          {(["automations", "runs"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className={cn(
                "rounded-[8px] px-3 py-1.5 text-sm font-medium transition-colors",
                tab === value ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {titleCase(value)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={refreshing}
            aria-label="Refresh"
            className="inline-flex items-center gap-1.5 rounded-[8px] border border-border/70 bg-background/70 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-60 dark:border-white/10"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} aria-hidden />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => openAutomation("new")}
            className="inline-flex items-center rounded-full bg-foreground px-4 py-1.5 text-sm font-medium text-background transition-opacity hover:opacity-90"
          >
            New Automation
          </button>
        </div>
      </header>

      {error ? (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-600 dark:text-red-400">
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {error}
        </div>
      ) : null}

      {!data && !error ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Loading automations…
        </div>
      ) : null}

      {data && tab === "automations" ? (
        <>
          <RunHistory data={data} onOpenRuns={() => setTab("runs")} />

          <section aria-label="Your automations" className="overflow-hidden rounded-xl border border-border/70 bg-card">
            {data.automations.length === 0 ? (
              <div className="px-5 py-10 text-center">
                <p className="text-sm font-medium">No automations yet</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Create one with New Automation, ask for one in chat, or add a template below.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left">
                  <thead>
                    <tr className="text-sm text-muted-foreground">
                      <th className="px-5 pb-2 pt-4 font-normal">Automation</th>
                      <th className="px-3 pb-2 pt-4 font-normal">Schedule</th>
                      <th className="px-3 pb-2 pt-4 font-normal">Next run</th>
                      <th className="px-3 pb-2 pt-4 font-normal">Status</th>
                      <th className="w-12 px-3 pb-2 pt-4"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.automations.map((automation) => (
                      <tr
                        key={automation.id}
                        onClick={() => openAutomation(automation.id)}
                        className="cursor-pointer border-t border-border/50 transition-colors first:border-t-0 hover:bg-accent/30"
                      >
                        <td className="px-5 py-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <AutomationIcon appearance={automation.appearance} size="sm" />
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                openAutomation(automation.id);
                              }}
                              className="min-w-0 truncate text-left text-sm font-medium hover:underline"
                            >
                              {automation.name}
                            </button>
                          </div>
                        </td>
                        <td className="max-w-[260px] truncate px-3 py-3 text-sm text-muted-foreground" title={automation.triggers.join("\n")}>
                          {scheduleLabel(automation)}
                        </td>
                        <td className="px-3 py-3 text-sm text-muted-foreground">{formatRunTime(automation.nextRunAt)}</td>
                        <td className="px-3 py-3">
                          <StatusBadge status={automation.status} failing={automation.status === "active" && automation.consecutiveFailures > 0} />
                        </td>
                        <td className="px-3 py-3 text-right" onClick={(event) => event.stopPropagation()}>
                          {busy === automation.id ? (
                            <Loader2 className="ml-auto size-4 animate-spin text-muted-foreground" aria-label="Working" />
                          ) : (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  aria-label={`Actions for ${automation.name}`}
                                  className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                                >
                                  <MoreHorizontal className="size-4" />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onSelect={() => openAutomation(automation.id)}>Open</DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => void runNow(automation)}>Run now</DropdownMenuItem>
                                {automation.status === "active" ? (
                                  <DropdownMenuItem onSelect={() => setActive(automation, false)}>Pause</DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem onSelect={() => setActive(automation, true)}>Activate</DropdownMenuItem>
                                )}
                                <DropdownMenuSeparator />
                                <DropdownMenuItem className="text-red-600 focus:text-red-600" onSelect={() => void remove(automation)}>
                                  Delete
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <ConnectionsPanel />

          <section aria-label="Templates" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold">Templates</h2>
              <div className="flex flex-wrap gap-1">
                {categories.map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setCategory(value)}
                    className={cn(
                      "rounded-full px-3 py-1 text-sm transition-colors",
                      category === value ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-x-6 gap-y-1 md:grid-cols-2">
              {gallery.map((item) => (
                <div key={item.key} className="flex items-center gap-3 py-2.5">
                  <AutomationIcon appearance={item.appearance} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{item.name}</p>
                    <p className="truncate text-sm text-muted-foreground" title={[item.summary, item.hint].filter(Boolean).join("\n")}>
                      {item.summary}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={item.add}
                    disabled={item.busyKey !== "" && busy === item.busyKey}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent px-3.5 py-1.5 text-sm font-medium transition-colors hover:bg-accent/70 disabled:opacity-60"
                  >
                    {item.busyKey !== "" && busy === item.busyKey ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                    Add
                  </button>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : null}

      {data && tab === "runs" ? (
        <>
          <RunHistory data={data} onOpenRuns={() => undefined} detailed />
          <RunsTable data={data} onOpen={(run) => openAutomation(run.automationId, "runs", run.runId)} />
        </>
      ) : null}
    </div>
  );
}

const RUNS_PER_PAGE = 10;

function RunsTable({ data, onOpen }: { data: AutomationsDashboard; onOpen: (run: Run) => void }) {
  const [page, setPage] = useState(0);
  const runs = data.runs;
  const appearance = useMemo(() => new Map(data.automations.map((a) => [a.id, a.appearance] as const)), [data.automations]);
  if (runs.length === 0) {
    return (
      <div className="rounded-xl border border-border/70 bg-card px-5 py-10 text-center text-sm text-muted-foreground">
        No runs in the last 30 days.
      </div>
    );
  }
  const pages = Math.ceil(runs.length / RUNS_PER_PAGE);
  const current = Math.min(page, pages - 1);
  const shown = runs.slice(current * RUNS_PER_PAGE, (current + 1) * RUNS_PER_PAGE);
  return (
    <section aria-label="Runs" className="overflow-hidden rounded-xl border border-border/70 bg-card">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left">
          <thead>
            <tr className="text-sm text-muted-foreground">
              <th className="w-12 px-5 pb-2 pt-4"><span className="sr-only">Status</span></th>
              <th className="pb-2 pt-4 font-normal">Run</th>
              <th className="px-3 pb-2 pt-4 font-normal">Automation</th>
              <th className="px-5 pb-2 pt-4 font-normal">Time</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((run) => {
              const failed = run.status === "failed";
              const pending = run.status === "queued" || run.status === "running" || run.status === "waiting";
              const label = failed
                ? "Failed"
                : run.waitingForApproval
                  ? "Waiting for your approval"
                  : pending
                    ? RUN_STATUS_LABEL[run.status]
                    : run.title ?? (run.mode === "test" ? "Test run" : RUN_STATUS_LABEL[run.status] ?? titleCase(run.status));
              return (
                <tr key={run.runId} onClick={() => onOpen(run)} className="cursor-pointer transition-colors hover:bg-accent/30">
                  <td className="px-5 py-3">
                    {failed ? (
                      <XCircle className="size-4 text-red-400" aria-label="Failed" />
                    ) : pending ? (
                      <Clock3 className="size-4 text-muted-foreground" aria-label="In progress" />
                    ) : (
                      <CheckCircle2 className="size-4 text-muted-foreground" aria-label="Succeeded" />
                    )}
                  </td>
                  <td className="max-w-0 py-3 pr-4">
                    <p className="truncate text-sm">
                      <span className={cn("font-medium", failed && "text-red-400")}>{label}</span>
                      {failed && run.error ? <span className="ml-2 text-red-400/70">{run.error}</span> : null}
                    </p>
                  </td>
                  <td className="px-3 py-3">
                    <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                      <AutomationIcon appearance={appearance.get(run.automationId)} size="xs" />
                      <span className="truncate">{run.automation}</span>
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-sm text-muted-foreground">{formatRunTime(run.startedAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between px-5 py-3 text-sm text-muted-foreground">
        <span>
          {current * RUNS_PER_PAGE + 1}�{Math.min((current + 1) * RUNS_PER_PAGE, runs.length)} of {runs.length}
        </span>
        <span className="flex items-center gap-1">
          <button type="button" aria-label="Previous page" disabled={current === 0} onClick={() => setPage(current - 1)} className="rounded-md p-1 hover:bg-accent disabled:opacity-30">
            <ChevronLeft className="size-4" />
          </button>
          <button type="button" aria-label="Next page" disabled={current >= pages - 1} onClick={() => setPage(current + 1)} className="rounded-md p-1 hover:bg-accent disabled:opacity-30">
            <ChevronRight className="size-4" />
          </button>
        </span>
      </div>
    </section>
  );
}
