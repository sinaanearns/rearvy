"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlarmClock,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Pause,
  Play,
  Rocket,
  Trash2,
  X,
  XCircle,
} from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/confirm-dialog";
import type { AutomationDetail } from "@/lib/flows/editor";
import { cn } from "@/lib/utils";
import type { InstructionTemplate } from "@/lib/flows/instruction-templates";
import { AutomationIcon, IconPicker, type Appearance } from "./automation-icons";
import { automationsApi, chatHref, formatRunTime } from "./automations-api";
import {
  ALL_DAYS,
  DAY_ORDER,
  DAY_SHORT,
  DEFAULT_FORM,
  daysLabel,
  frequencyLabel,
  fromParams,
  hourLabel,
  toParams,
  type Frequency,
  type ScheduleForm,
  type ScheduleParams,
} from "@/lib/flows/schedule-form";

type Tab = "overview" | "runs";
type Access = "standard" | "routine" | "full";

type Draft = {
  name: string;
  appearance: Appearance;
  /** null: a saved schedule the form cannot show; left untouched unless the user picks a new one. */
  schedule: ScheduleForm | null;
  instructions: string;
  access: Access;
  notify: boolean;
};

const NEW_DRAFT: Draft = {
  name: "",
  appearance: { icon: null, color: null },
  schedule: { ...DEFAULT_FORM },
  instructions: "",
  // What a run may do is set by the owner's own instructions.
  access: "full",
  notify: true,
};

function draftFrom(detail: AutomationDetail): Draft {
  const editor = detail.editor;
  return {
    name: detail.name,
    appearance: detail.appearance,
    schedule: fromParams(editor.schedule as ScheduleParams | null),
    instructions: editor.kind === "instructions" ? editor.instructions : "",
    access: editor.kind === "instructions" ? editor.access : "standard",
    notify: editor.kind === "instructions" ? editor.notify : true,
  };
}

const FREQUENCIES: Frequency[] = ["hourly", "daily", "weekly", "monthly", "manual"];
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

function Chip({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex h-9 items-center gap-1 rounded-lg bg-accent px-3 text-sm font-medium text-foreground", className)}>
      {children}
    </span>
  );
}

function ChipMenu({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="inline-flex h-9 items-center gap-1 rounded-lg bg-accent px-3 text-sm font-medium transition-colors hover:bg-accent/70">
          {label}
          <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DaysMenu({ days, onChange }: { days: number[]; onChange: (days: number[]) => void }) {
  return (
    <ChipMenu label={daysLabel(days)}>
      <DropdownMenuItem onSelect={() => onChange(ALL_DAYS)}>Every day</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => onChange([1, 2, 3, 4, 5])}>Weekdays</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => onChange([0, 6])}>Weekends</DropdownMenuItem>
      <DropdownMenuSeparator />
      {DAY_ORDER.map((day) => (
        <DropdownMenuCheckboxItem
          key={day}
          checked={days.includes(day)}
          onSelect={(event) => event.preventDefault()}
          onCheckedChange={(checked) => {
            const next = checked ? [...days, day] : days.filter((d) => d !== day);
            if (next.length > 0) onChange(next);
          }}
        >
          {DAY_SHORT[day]}
        </DropdownMenuCheckboxItem>
      ))}
    </ChipMenu>
  );
}

function TimeChip({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <input
      type="time"
      value={value}
      onChange={(event) => event.target.value && onChange(event.target.value)}
      aria-label="Time of day"
      className="h-9 rounded-lg border-0 bg-accent px-3 text-sm font-medium text-foreground outline-none [color-scheme:light] focus-visible:ring-2 focus-visible:ring-ring dark:[color-scheme:dark]"
    />
  );
}

function ScheduleEditor({
  form,
  savedLabel,
  onChange,
}: {
  form: ScheduleForm | null;
  savedLabel: string;
  onChange: (form: ScheduleForm) => void;
}) {
  if (!form) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Chip>{savedLabel}</Chip>
        <ChipMenu label="Change">
          {FREQUENCIES.map((frequency) => (
            <DropdownMenuItem key={frequency} onSelect={() => onChange({ ...DEFAULT_FORM, frequency })}>
              {frequencyLabel(frequency)}
            </DropdownMenuItem>
          ))}
        </ChipMenu>
      </div>
    );
  }
  const set = (patch: Partial<ScheduleForm>) => onChange({ ...form, ...patch });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ChipMenu label={frequencyLabel(form.frequency)}>
        {FREQUENCIES.map((frequency) => (
          <DropdownMenuItem
            key={frequency}
            onSelect={() => set({ frequency, days: frequency === "weekly" && form.days.length === 7 ? [1] : form.days })}
          >
            {frequencyLabel(frequency)}
          </DropdownMenuItem>
        ))}
      </ChipMenu>
      {form.frequency === "hourly" || form.frequency === "daily" || form.frequency === "weekly" ? (
        <>
          <span className="text-sm text-muted-foreground">on</span>
          <DaysMenu days={form.days} onChange={(days) => set({ days })} />
        </>
      ) : null}
      {form.frequency === "monthly" ? (
        <>
          <span className="text-sm text-muted-foreground">on day</span>
          <ChipMenu label={String(form.dayOfMonth)}>
            {Array.from({ length: 31 }, (_, i) => i + 1).map((day) => (
              <DropdownMenuItem key={day} onSelect={() => set({ dayOfMonth: day })}>
                {day}
              </DropdownMenuItem>
            ))}
          </ChipMenu>
        </>
      ) : null}
      {form.frequency === "hourly" ? (
        <div className="flex basis-full flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Between</span>
          <ChipMenu label={hourLabel(form.startHour)}>
            {HOURS.filter((hour) => hour <= form.endHour).map((hour) => (
              <DropdownMenuItem key={hour} onSelect={() => set({ startHour: hour })}>
                {hourLabel(hour)}
              </DropdownMenuItem>
            ))}
          </ChipMenu>
          <span className="text-sm text-muted-foreground">–</span>
          <ChipMenu label={hourLabel(form.endHour, true)}>
            {HOURS.filter((hour) => hour >= form.startHour).map((hour) => (
              <DropdownMenuItem key={hour} onSelect={() => set({ endHour: hour })}>
                {hourLabel(hour, true)}
              </DropdownMenuItem>
            ))}
          </ChipMenu>
        </div>
      ) : null}
      {form.frequency === "daily" || form.frequency === "weekly" || form.frequency === "monthly" ? (
        <>
          <span className="text-sm text-muted-foreground">at</span>
          <TimeChip value={form.time} onChange={(time) => set({ time })} />
        </>
      ) : null}
    </div>
  );
}

function RunsPanel({ detail, focusRunId }: { detail: AutomationDetail; focusRunId: string | null }) {
  const [open, setOpen] = useState<string | null>(focusRunId);
  const total = detail.counts.succeeded + detail.counts.failed;
  return (
    <div className="space-y-4">
      <div>
        <div className="flex h-2 overflow-hidden rounded-full bg-muted">
          {total > 0 ? (
            <>
              <div className="bg-emerald-400" style={{ width: `${(detail.counts.succeeded / total) * 100}%` }} />
              <div className="bg-red-400" style={{ width: `${(detail.counts.failed / total) * 100}%` }} />
            </>
          ) : null}
        </div>
        <div className="mt-2 flex items-center justify-between text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-emerald-400" aria-hidden />
            <span className="font-semibold text-foreground">{detail.counts.succeeded}</span> Succeeded
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-red-400" aria-hidden />
            <span className="font-semibold text-foreground">{detail.counts.failed}</span> Failed
          </span>
        </div>
      </div>
      {detail.runs.length === 0 ? (
        <p className="rounded-xl border border-border/70 px-4 py-8 text-center text-sm text-muted-foreground">No runs yet.</p>
      ) : (
        <ul className="max-h-[52vh] overflow-y-auto rounded-xl border border-border/70">
          {detail.runs.map((run) => {
            const failed = run.status === "failed";
            const pending = run.status === "queued" || run.status === "running" || run.status === "waiting";
            const label = failed
              ? "Failed"
              : run.waitingForApproval
                ? "Waiting for your approval"
                : pending
                  ? run.status === "running" ? "Running" : run.status === "queued" ? "Queued" : "Waiting"
                  : run.status === "canceled"
                    ? "Canceled"
                    : run.title ?? (run.mode === "test" ? "Test run" : "Ran successfully");
            const expanded = open === run.runId;
            return (
              <li key={run.runId} className="border-t border-border/50 first:border-t-0">
                <button
                  type="button"
                  onClick={() => setOpen(expanded ? null : run.runId)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent/40"
                  aria-expanded={expanded}
                >
                  {failed ? (
                    <XCircle className="size-4 shrink-0 text-red-400" aria-hidden />
                  ) : pending ? (
                    <Clock3 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  ) : (
                    <CheckCircle2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="min-w-0 flex-1 truncate text-sm">
                    <span className={cn("font-medium", failed && "text-red-400")}>{label}</span>
                    {failed && run.error ? <span className="ml-2 text-red-400/70">{run.error}</span> : null}
                    {run.mode === "test" && !failed ? <span className="ml-2 text-xs text-muted-foreground">test</span> : null}
                  </span>
                  <span className="shrink-0 text-sm text-muted-foreground">{formatRunTime(run.startedAt)}</span>
                </button>
                {expanded && (run.summary || run.error) ? (
                  <div className="whitespace-pre-wrap border-t border-border/40 bg-accent/20 px-4 py-3 text-sm leading-6 text-muted-foreground">
                    {run.summary ?? run.error}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * Create or edit one automation. Instruction automations (schedule + AI
 * worker) are fully editable here; step-built ones change their name, look
 * and schedule here and their steps in chat.
 */
export function AutomationDialog({
  target,
  template,
  initialTab = "overview",
  focusRunId = null,
  onClose,
  onChanged,
}: {
  /** "new" to create; an automation id to edit; null when closed. */
  target: "new" | string | null;
  /** Pre-fills a new automation; nothing is saved until Create. */
  template?: InstructionTemplate | null;
  initialTab?: Tab;
  /** Opens this run's report on the Runs tab. */
  focusRunId?: string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirm();
  const creating = target === "new";
  const [tab, setTab] = useState<Tab>("overview");
  const [detail, setDetail] = useState<AutomationDetail | null>(null);
  const [draft, setDraft] = useState<Draft>(NEW_DRAFT);
  const [initial, setInitial] = useState<Draft>(NEW_DRAFT);
  const [scheduleTouched, setScheduleTouched] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "save" | "action">(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (id: string) => {
    try {
      const next = await automationsApi<AutomationDetail>(`/api/automations/${id}`);
      setDetail(next);
      const nextDraft = draftFrom(next);
      setDraft(nextDraft);
      setInitial(nextDraft);
      setScheduleTouched(false);
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load this automation.");
    }
  }, []);

  useEffect(() => {
    setTab(target === "new" ? "overview" : initialTab);
    setPickerOpen(false);
    setDetail(null);
    setLoadError(null);
    setDraft(
      target === "new" && template
        ? {
            name: template.name,
            appearance: template.appearance,
            schedule: { ...template.schedule },
            instructions: template.instructions,
            access: "full",
            notify: true,
          }
        : NEW_DRAFT
    );
    setInitial(NEW_DRAFT);
    setScheduleTouched(false);
    if (target && target !== "new") void load(target);
  }, [target, template, initialTab, load]);

  useEffect(() => {
    if (!pickerOpen) return;
    const close = (event: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) setPickerOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [pickerOpen]);

  const editor = detail?.editor ?? null;
  const isInstructions = creating || editor?.kind === "instructions";
  const scheduleEditable = isInstructions || (editor?.kind === "workflow" && editor.scheduleEditable);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(initial) || scheduleTouched, [draft, initial, scheduleTouched]);
  const canSave = dirty && draft.name.trim().length > 0 && (!isInstructions || draft.instructions.trim().length > 0) && busy === null;

  function update(patch: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  async function save() {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const body: Record<string, unknown> = { name: draft.name.trim(), appearance: draft.appearance, timezone };
    if (isInstructions) {
      body.instructions = draft.instructions;
      if (creating) {
        body.access = draft.access;
        body.notify = draft.notify;
      }
    }
    if (scheduleEditable && (creating || scheduleTouched) && draft.schedule) body.schedule = toParams(draft.schedule);
    if (detail) body.expectedVersion = detail.version;
    setBusy("save");
    try {
      if (creating) {
        const created = await automationsApi<AutomationDetail>("/api/automations", { method: "POST", body: JSON.stringify(body) });
        toast.success(`"${created.name}" is ${created.status === "active" ? "active" : "saved"}.`);
        onChanged();
        onClose();
        return;
      }
      const saved = await automationsApi<AutomationDetail & { pausedBecauseActionsChanged?: boolean }>(`/api/automations/${detail!.id}`, {
        method: "PUT",
        body: JSON.stringify(body),
      });
      toast.success(
        saved.pausedBecauseActionsChanged
          ? `Saved. "${saved.name}" was paused because it can now take actions; activate it to confirm.`
          : "Saved."
      );
      onChanged();
      await load(saved.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save.");
    } finally {
      setBusy(null);
    }
  }

  async function action(kind: "pause" | "activate" | "run" | "delete") {
    if (!detail) return;
    if (kind === "run") {
      const ok = await confirm({
        title: `Run "${detail.name}" now?`,
        description: "It runs once, for real. Steps that need your approval still wait for you.",
        confirmLabel: "Run now",
      });
      if (!ok) return;
    }
    if (kind === "delete") {
      const ok = await confirm({
        title: `Delete "${detail.name}"?`,
        description: "It stops running and leaves your list. Its run history is kept.",
        confirmLabel: "Delete",
        destructive: true,
      });
      if (!ok) return;
    }
    setBusy("action");
    try {
      if (kind === "delete") {
        await automationsApi(`/api/automations/${detail.id}`, { method: "DELETE" });
        toast.success(`"${detail.name}" was deleted.`);
        onChanged();
        onClose();
        return;
      }
      if (kind === "run") {
        const result = await automationsApi<{ status: string; waitingForApproval: boolean; error: { message: string } | null }>(
          `/api/automations/${detail.id}/run`,
          { method: "POST" }
        );
        if (result.status === "failed") toast.error(result.error?.message || "The run failed.");
        else if (result.waitingForApproval) toast.success("The run is waiting for your approval in chat.");
        else if (result.status === "success") toast.success("Run finished.");
        else toast.success("The run continues in the background.");
        setTab("runs");
      } else {
        const result = await automationsApi<{ message: string }>(`/api/automations/${detail.id}`, {
          method: "PATCH",
          body: JSON.stringify({ active: kind === "activate" }),
        });
        toast.success(result.message);
      }
      onChanged();
      await load(detail.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That did not work.");
    } finally {
      setBusy(null);
    }
  }

  const savedScheduleLabel = detail?.triggers[0]?.split(": ").slice(1).join(": ") || "Custom schedule";

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      {confirmDialog}
      <DialogContent showCloseButton={false} className="flex max-h-[90vh] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-xl">
        <DialogTitle className="sr-only">{creating ? "New automation" : detail?.name ?? "Automation"}</DialogTitle>
        <DialogDescription className="sr-only">Edit the automation&apos;s triggers and instructions, or review its runs.</DialogDescription>
        <div className="flex items-center justify-between gap-3 px-6 pb-2 pt-5">
          <div className="inline-flex gap-1" role="tablist">
            {(creating ? (["overview"] as const) : (["overview", "runs"] as const)).map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                onClick={() => setTab(value)}
                className={cn(
                  "rounded-full px-4 py-1.5 text-sm font-medium transition-colors",
                  tab === value ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {value === "overview" ? "Overview" : "Runs"}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            {detail ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label="More actions" disabled={busy !== null} className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
                    {busy === "action" ? <Loader2 className="size-4 animate-spin" /> : <MoreHorizontal className="size-4" />}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {detail.status === "active" ? (
                    <DropdownMenuItem onSelect={() => void action("pause")}>
                      <Pause className="size-4" /> Pause
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onSelect={() => void action("activate")}>
                      <Play className="size-4" /> Activate
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => void action("run")}>
                    <Rocket className="size-4" /> Run now
                  </DropdownMenuItem>
                  {editor?.kind === "workflow" ? (
                    <DropdownMenuItem onSelect={() => router.push(chatHref(`Edit my automation "${detail.name}" (id ${detail.id}): `))}>
                      <MessageSquare className="size-4" /> Edit steps in chat
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-red-500 focus:text-red-500" onSelect={() => void action("delete")}>
                    <Trash2 className="size-4" /> Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
              <X className="size-4" />
            </button>
          </div>
        </div>

        {loadError ? (
          <p className="px-6 py-10 text-center text-sm text-red-500">{loadError}</p>
        ) : !creating && !detail ? (
          <div className="flex items-center justify-center gap-2 px-6 py-16 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading…
          </div>
        ) : tab === "runs" && detail ? (
          <div className="overflow-y-auto px-6 pb-6 pt-2">
            <RunsPanel detail={detail} focusRunId={focusRunId} />
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 pb-4 pt-2">
              <div className="flex items-center gap-3">
                <div className="relative" ref={pickerRef}>
                  <button
                    type="button"
                    onClick={() => setPickerOpen((value) => !value)}
                    aria-label="Change icon and color"
                    aria-expanded={pickerOpen}
                    className="rounded-xl transition-opacity hover:opacity-80"
                  >
                    <AutomationIcon appearance={draft.appearance} size="lg" />
                  </button>
                  {pickerOpen ? (
                    <div className="absolute left-0 top-full z-50 mt-2">
                      <IconPicker value={draft.appearance} onChange={(appearance) => update({ appearance })} />
                    </div>
                  ) : null}
                </div>
                <input
                  value={draft.name}
                  onChange={(event) => update({ name: event.target.value.slice(0, 100) })}
                  placeholder="Name this automation"
                  aria-label="Name"
                  className="h-12 min-w-0 flex-1 rounded-xl border border-border/70 bg-transparent px-4 text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <section className="space-y-2">
                <h3 className="text-sm text-muted-foreground">Triggers</h3>
                <div className="flex items-start gap-3 rounded-xl border border-border/70 p-3">
                  <span className="mt-1 grid size-8 shrink-0 place-items-center rounded-full bg-[#0a84ff] text-white">
                    <AlarmClock className="size-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    {scheduleEditable ? (
                      <ScheduleEditor
                        form={draft.schedule}
                        savedLabel={savedScheduleLabel}
                        onChange={(schedule) => {
                          update({ schedule });
                          setScheduleTouched(true);
                        }}
                      />
                    ) : (
                      <ul className="space-y-1 py-1 text-sm">
                        {(detail?.triggers ?? []).map((trigger) => (
                          <li key={trigger}>{trigger}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
                {draft.schedule?.frequency !== "manual" ? (
                  <p className="text-xs text-muted-foreground">
                    Times use your timezone ({Intl.DateTimeFormat().resolvedOptions().timeZone}).
                  </p>
                ) : null}
              </section>

              {isInstructions ? (
                <>
                  <section className="space-y-2">
                    <h3 className="text-sm text-muted-foreground">Instructions</h3>
                    <textarea
                      value={draft.instructions}
                      onChange={(event) => update({ instructions: event.target.value.slice(0, 8000) })}
                      placeholder="What should Rearvy do on each run? For example: Find five new manpower supply companies in the UAE, with their website and a contact email from their own site, and list them."
                      aria-label="Instructions"
                      rows={9}
                      className="w-full resize-y rounded-xl border border-border/70 bg-transparent px-4 py-3 text-sm leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </section>
                </>
              ) : detail ? (
                <section className="space-y-2">
                  <h3 className="text-sm text-muted-foreground">Steps</h3>
                  <ol className="space-y-1 rounded-xl border border-border/70 px-4 py-3 text-sm">
                    {detail.steps.map((step, index) => (
                      <li key={step.name} className="flex gap-2">
                        <span className="w-5 shrink-0 text-muted-foreground">{index + 1}.</span>
                        <span className="min-w-0 truncate">{step.name}</span>
                      </li>
                    ))}
                  </ol>
                  <button
                    type="button"
                    onClick={() => router.push(chatHref(`Edit my automation "${detail.name}" (id ${detail.id}): `))}
                    className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    Edit these steps in chat
                  </button>
                </section>
              ) : null}
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-border/50 px-6 py-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-border/70 px-4 py-2 text-sm font-medium transition-colors hover:bg-accent"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void save()}
                disabled={!canSave}
                className="inline-flex items-center gap-2 rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {busy === "save" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                {creating ? "Create" : "Save"}
              </button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
