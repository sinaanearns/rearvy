"use client";

import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Circle,
  CircleAlert,
  Clock3,
  ChevronDown,
  LockKeyhole,
  Loader2,
  Play,
  Shield,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useState, type FormEvent, type KeyboardEvent } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ModelSelectorMenu,
  type ModelSpeed,
  type ReasoningEffort,
} from "@/components/chat/model-selector-menu";
import type { ChatModelTier } from "@/lib/ai/models";
import type { ChatPermissionMode } from "@/lib/chat/permissions";
import { getIdToken } from "@/lib/firebase/auth";
import { cn } from "@/lib/utils";

export type WorkspaceRunPanelProps = {
  prompt: string;
  onPromptChange: (prompt: string) => void;
  className?: string;
  hideHeader?: boolean;
  model?: ChatModelTier;
  onModelChange?: (model: ChatModelTier) => void;
  effort?: ReasoningEffort;
  onEffortChange?: (effort: ReasoningEffort) => void;
  speed?: ModelSpeed;
  onSpeedChange?: (speed: ModelSpeed) => void;
  permissionMode?: ChatPermissionMode;
  onPermissionModeChange?: (mode: ChatPermissionMode) => void;
  isDesktop?: boolean;
  onPickWorkspaceFolder?: () => void;
  workspaceLabel?: string;
  heading?: string;
  description?: string;
  promptLabel?: string;
  placeholder?: string;
  submitLabel?: string;
  examples?: string[];
};

type RunStep = {
  id: string;
  name: string;
  capability: string;
  connectorName: string | null;
  status: string;
  risk: string | null;
  error: string | null;
};

type RunResult = {
  executionId: string;
  agentName: string;
  status: string;
  summary: string;
  confidenceScore: number;
  needsApproval: boolean;
  assumptions: string[];
  capabilitiesUsed: string[];
  mcpServersUsed: string[];
  steps: RunStep[];
  error: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readStringArray(value: unknown) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
}

function readNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseRunStep(value: unknown, index: number): RunStep | null {
  if (!isRecord(value)) {
    return null;
  }

  const name = readString(value.name);
  const capability = readString(value.capability);
  if (!name || !capability) {
    return null;
  }

  return {
    id: readString(value.id) || "step-" + String(index + 1),
    name,
    capability,
    connectorName: readString(value.connector_name) || readString(value.mcp_server_name),
    status: readString(value.status) || "pending",
    risk: readString(value.risk),
    error: readString(value.error),
  };
}

function parseRunResult(value: unknown): RunResult | null {
  if (!isRecord(value)) {
    return null;
  }

  const executionId = readString(value.executionId);
  const summary = readString(value.summary);
  const status = readString(value.status);
  if (!executionId || !summary || !status) {
    return null;
  }

  const steps = Array.isArray(value.steps)
    ? value.steps.flatMap((step, index) => {
        const parsed = parseRunStep(step, index);
        return parsed ? [parsed] : [];
      })
    : [];
  const needsApproval =
    value.needsApproval === true ||
    steps.some((step) => step.status === "awaiting_approval");
  const confidenceScore = Math.min(
    1,
    Math.max(0, readNumber(value.confidenceScore) || 0)
  );

  return {
    executionId,
    agentName: readString(value.agentName) || "Rearvy coordinator",
    status,
    summary,
    confidenceScore,
    needsApproval,
    assumptions: readStringArray(value.assumptions),
    capabilitiesUsed: readStringArray(value.capabilitiesUsed),
    mcpServersUsed: readStringArray(value.mcpServersUsed),
    steps,
    error: readString(value.error),
  };
}

function formatLabel(value: string) {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function getStatusLabel(status: string) {
  const labels: Record<string, string> = {
    planning: "Planning",
    executing: "Running",
    waiting: "Waiting",
    completed: "Complete",
    partially_completed: "Partially complete",
    failed: "Failed",
    retrying: "Retrying",
    canceled: "Canceled",
  };

  return labels[status] || formatLabel(status);
}

function getStepStatusLabel(status: string) {
  const labels: Record<string, string> = {
    pending: "Queued",
    running: "Running",
    succeeded: "Complete",
    failed: "Failed",
    skipped: "Skipped",
    blocked: "Blocked",
    awaiting_approval: "Needs review",
    awaiting_connection: "Needs connection",
    awaiting_input: "Needs input",
  };

  return labels[status] || formatLabel(status);
}

function RunStatusIcon({ status }: { status: string }) {
  if (status === "completed" || status === "succeeded") {
    return <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />;
  }

  if (status === "failed" || status === "canceled") {
    return <CircleAlert className="h-4 w-4 text-red-300" aria-hidden="true" />;
  }

  if (status === "waiting" || status === "awaiting_approval") {
    return <Clock3 className="h-4 w-4 text-amber-300" aria-hidden="true" />;
  }

  return <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />;
}

function StepStatusIcon({ status }: { status: string }) {
  if (status === "succeeded") {
    return <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />;
  }

  if (status === "failed" || status === "blocked") {
    return <CircleAlert className="h-4 w-4 text-red-300" aria-hidden="true" />;
  }

  if (status === "awaiting_approval" || status === "awaiting_connection" || status === "awaiting_input") {
    return <Clock3 className="h-4 w-4 text-amber-300" aria-hidden="true" />;
  }

  if (status === "running") {
    return <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />;
  }

  return <Circle className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
}

const EXAMPLES = [
  "Compare my website traffic with YouTube performance and suggest the next campaign.",
  "Read the connected project context, improve the homepage, and prepare the code changes for review.",
  "Analyze the latest video, create a short-form editing plan, and save the deliverables to the workspace.",
];

export function WorkspaceRunPanel({
  prompt,
  onPromptChange,
  className,
  hideHeader = false,
  model,
  onModelChange,
  effort,
  onEffortChange,
  speed,
  onSpeedChange,
  permissionMode,
  onPermissionModeChange,
  isDesktop = false,
  onPickWorkspaceFolder,
  workspaceLabel,
  heading = "Give Rearvy an outcome",
  description = "Rearvy can plan dependent work across websites, services, and desktop tools.",
  promptLabel = "What should Rearvy coordinate?",
  placeholder = "Connect the context, make the changes, and prepare the next steps…",
  submitLabel = "Run with Rearvy",
  examples = EXAMPLES,
}: WorkspaceRunPanelProps) {
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);

  const submitGoal = useCallback(async () => {
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt || isRunning) {
      return;
    }

    setIsRunning(true);
    setError(null);
    setResult(null);

    try {
      const token = await getIdToken();
      if (!token) {
        throw new Error("Your session expired. Sign in again to run workspace work.");
      }

      const isDesktopApp =
        typeof window !== "undefined" && "electron" in window;
      const response = await fetch("/api/mcp/orchestrate", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          prompt: trimmedPrompt,
          isDesktopApp,
          ...(model ? { modelTier: model } : {}),
        }),
      });
      const payload = (await response.json().catch(() => null)) as unknown;

      if (!response.ok) {
        const message =
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Rearvy could not start this workspace run.";
        throw new Error(message);
      }

      const parsedResult = parseRunResult(payload);
      if (!parsedResult) {
        throw new Error("Rearvy returned an invalid workflow result.");
      }

      setResult(parsedResult);
    } catch (runError) {
      setError(
        runError instanceof Error
          ? runError.message
          : "Rearvy could not start this workspace run."
      );
    } finally {
      setIsRunning(false);
    }
  }, [isRunning, model, prompt]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitGoal();
  };

  const handlePromptKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void submitGoal();
    }
  };

  return (
    <section
      aria-label={hideHeader ? "Workspace task prompt" : undefined}
      aria-labelledby={hideHeader ? undefined : "workspace-run-heading"}
      className={cn(
        "rounded-2xl border border-border/70 bg-card/40 p-4 shadow-sm sm:p-5",
        hideHeader && "border-0 bg-transparent p-0 shadow-none",
        className
      )}
    >
      {!hideHeader && (
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
            <Play className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Multi-app execution
            </p>
            <h2 id="workspace-run-heading" className="mt-1 text-lg font-semibold">
              {heading}
            </h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className={cn(!hideHeader && "mt-5")}>
        <label
          htmlFor="workspace-goal"
          className="text-xs font-medium text-foreground"
        >
          {promptLabel}
        </label>
        <textarea
          id="workspace-goal"
          name="workspace-goal"
          value={prompt}
          onChange={(event) => onPromptChange(event.target.value)}
          onKeyDown={handlePromptKeyDown}
          maxLength={2000}
          rows={5}
          autoComplete="off"
          placeholder={placeholder}
          className="mt-2 block min-h-32 w-full resize-y rounded-xl border border-border/70 bg-background/60 px-3 py-3 text-sm leading-6 text-foreground outline-none placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-ring"
          aria-describedby="workspace-goal-help"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {model && onModelChange ? (
            <ModelSelectorMenu
              model={model}
              onModelChange={onModelChange}
              effort={effort}
              onEffortChange={onEffortChange}
              speed={speed}
              onSpeedChange={onSpeedChange}
              disabled={isRunning}
            />
          ) : null}

          {permissionMode && onPermissionModeChange ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild disabled={isRunning}>
                <button
                  type="button"
                  className={cn(
                    "inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                    permissionMode === "full-access"
                      ? "border-amber-400/30 bg-amber-400/10 text-amber-200 hover:bg-amber-400/15"
                      : "border-border/70 bg-background/40 text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                  aria-label="Workspace permission mode"
                >
                  {permissionMode === "full-access" ? (
                    <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {permissionMode === "full-access" ? "Full access" : "Approval mode"}
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="top" className="w-64">
                <DropdownMenuLabel className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                  Permission mode
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => onPermissionModeChange("approval")}
                  className="flex-col items-start gap-0.5 text-xs"
                >
                  <span className="font-medium">Approval mode</span>
                  <span className="text-[11px] text-muted-foreground">
                    Review writes, publishes, and sensitive actions before they run.
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onPermissionModeChange("full-access")}
                  disabled={!isDesktop}
                  className="flex-col items-start gap-0.5 text-xs"
                >
                  <span className="font-medium">Full access · Desktop</span>
                  <span className="text-[11px] text-muted-foreground">
                    {isDesktop
                      ? "Runs local work faster while safety gates still apply."
                      : "Open this workspace in Rearvy Desktop to enable it."}
                  </span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="whitespace-normal text-[11px] font-normal leading-4 text-muted-foreground">
                  Rearvy never skips approval for publishing, payments, destructive actions, or irreversible changes.
                </DropdownMenuLabel>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}

          {workspaceLabel && onPickWorkspaceFolder && isDesktop ? (
            <button
              type="button"
              onClick={onPickWorkspaceFolder}
              className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border border-border/70 bg-background/40 px-2.5 py-1 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              title={workspaceLabel}
            >
              <span className="max-w-44 truncate">{workspaceLabel}</span>
            </button>
          ) : null}

          <div className="ml-auto flex items-center gap-2">
            <p id="workspace-goal-help" className="hidden text-[11px] text-muted-foreground sm:block">
              Ctrl/⌘ + Enter · {prompt.length}/2000
            </p>
            <button
              type="submit"
              disabled={isRunning || !prompt.trim()}
              className="inline-flex min-h-9 items-center justify-center gap-2 rounded-md bg-primary px-3.5 text-xs font-semibold text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            >
              {isRunning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {isRunning ? "Planning…" : submitLabel}
            </button>
          </div>
        </div>
      </form>

      {examples.length > 0 ? (
        <div className="mt-5">
          <p className="text-[11px] font-medium text-muted-foreground">Try a goal</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {examples.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => onPromptChange(example)}
                className="rounded-full border border-border/70 bg-background/40 px-2.5 py-1.5 text-left text-[11px] leading-4 text-muted-foreground outline-none hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                {example}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="mt-5 flex items-start gap-2 rounded-xl border border-red-400/25 bg-red-400/5 p-3 text-xs leading-5 text-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {result ? (
        <div
          className="mt-5 border-t border-border/70 pt-5"
          aria-live="polite"
          aria-label="Workspace run result"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <RunStatusIcon status={result.status} />
              <div className="min-w-0">
                <p className="text-sm font-semibold">{getStatusLabel(result.status)}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {result.agentName} · Run {result.executionId}
                </p>
              </div>
            </div>
            <span className="rounded-full border border-border/70 px-2 py-1 text-[11px] text-muted-foreground">
              {Math.round(result.confidenceScore * 100)}% confidence
            </span>
          </div>

          <p className="mt-4 text-sm leading-6 text-foreground/90">{result.summary}</p>

          {result.capabilitiesUsed.length > 0 ? (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {result.capabilitiesUsed.map((capability) => (
                <span
                  key={capability}
                  className="rounded-full border border-primary/20 bg-primary/5 px-2 py-1 text-[11px] text-primary"
                >
                  {formatLabel(capability)}
                </span>
              ))}
            </div>
          ) : null}

          {result.assumptions.length > 0 ? (
            <div className="mt-4 rounded-xl border border-border/70 bg-background/30 p-3">
              <p className="text-xs font-medium">Assumptions</p>
              <ul className="mt-2 space-y-1 text-xs leading-5 text-muted-foreground">
                {result.assumptions.map((assumption) => (
                  <li key={assumption}>• {assumption}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {result.needsApproval ? (
            <div className="mt-4 rounded-xl border border-amber-400/25 bg-amber-400/5 p-3">
              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                <div>
                  <p className="text-xs font-semibold text-amber-200">Review required</p>
                  <p className="mt-1 text-xs leading-5 text-amber-100/80">
                    Review the exact affected step before Rearvy continues.
                  </p>
                  <Link
                    href="/work/runs"
                    className="mt-2 inline-flex text-xs font-medium text-amber-200 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Open run details
                  </Link>
                </div>
              </div>
            </div>
          ) : null}

          {result.steps.length > 0 ? (
            <div className="mt-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium">Execution plan</p>
                <span className="text-[11px] text-muted-foreground">
                  {result.steps.length} {result.steps.length === 1 ? "step" : "steps"}
                </span>
              </div>
              <ol className="mt-2 space-y-2">
                {result.steps.map((step, index) => (
                  <li
                    key={step.id}
                    className="flex items-start gap-2.5 rounded-lg border border-border/60 bg-background/25 p-3"
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground">
                      {index + 1}
                    </span>
                    <StepStatusIcon status={step.status} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-xs font-medium">{step.name}</p>
                        <span className="text-[10px] text-muted-foreground">
                          {getStepStatusLabel(step.status)}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                        {step.connectorName || "Rearvy"} · {formatLabel(step.capability)}
                        {step.risk ? " · " + formatLabel(step.risk) : ""}
                      </p>
                      {step.error ? (
                        <p className="mt-1 text-[11px] leading-5 text-red-200">{step.error}</p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          {result.mcpServersUsed.length > 0 ? (
            <p className="mt-4 text-[11px] text-muted-foreground">
              Connected execution sources: {result.mcpServersUsed.join(", ")}
            </p>
          ) : null}

          {result.error ? (
            <p className="mt-3 text-xs leading-5 text-red-200">{result.error}</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
