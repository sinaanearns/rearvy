"use client";

import { useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Circle,
  Loader2,
} from "lucide-react";

import { cn } from "@/lib/utils";
import type { ClipStage, ClipStageStatus } from "@/lib/clips/types";

const STATUS_ICON: Record<ClipStageStatus, typeof Check> = {
  idle: Circle,
  active: Loader2,
  completed: Check,
  error: AlertCircle,
};

const STATUS_STYLE: Record<ClipStageStatus, string> = {
  idle: "border-border/60 bg-muted/40 text-muted-foreground/60 dark:border-white/10",
  active:
    "border-cyan-300/50 bg-cyan-500/12 text-cyan-600 dark:border-cyan-300/30 dark:text-cyan-200",
  completed:
    "border-emerald-300/50 bg-emerald-500/12 text-emerald-600 dark:border-emerald-300/30 dark:text-emerald-200",
  error:
    "border-rose-300/50 bg-rose-500/12 text-rose-600 dark:border-rose-300/30 dark:text-rose-200",
};

export function ClipPipelineProgress({
  stages,
  overallProgress,
  showLogs = true,
}: {
  stages: ClipStage[];
  overallProgress: number;
  showLogs?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);

  const activeStage =
    stages.find((stage) => stage.status === "active") ??
    stages.find((stage) => stage.status === "error");
  const latestLog = activeStage?.logs.at(-1);

  return (
    <div className="space-y-2.5">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted dark:bg-white/10">
        <div
          className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-emerald-400 to-cyan-300 transition-[width] duration-500 ease-out"
          style={{ width: `${Math.max(2, overallProgress)}%` }}
        />
      </div>

      <ol className="flex flex-wrap items-center gap-1">
        {stages.map((stage) => {
          const Icon = STATUS_ICON[stage.status];
          return (
            <li key={stage.id}>
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                  STATUS_STYLE[stage.status]
                )}
              >
                <Icon
                  className={cn(
                    "h-2.5 w-2.5",
                    stage.status === "active" && "animate-spin"
                  )}
                  aria-hidden="true"
                />
                {stage.title}
              </span>
            </li>
          );
        })}
      </ol>

      {latestLog ? (
        <p className="truncate text-[11px] leading-4 text-muted-foreground">
          {/* Timestamps are useful in the expanded log but noise on one line. */}
          {latestLog.replace(/^\[[^\]]+\]\s*/, "")}
        </p>
      ) : null}

      {showLogs ? (
        <div>
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronDown
              className={cn(
                "h-3 w-3 transition-transform",
                expanded && "rotate-180"
              )}
              aria-hidden="true"
            />
            {expanded ? "Hide" : "Show"} pipeline log
          </button>

          {expanded ? (
            <div className="mt-2 max-h-48 space-y-2 overflow-y-auto rounded-[8px] border border-border/70 bg-muted/25 p-2.5 dark:border-white/10 dark:bg-white/[0.03]">
              {stages
                .filter((stage) => stage.logs.length > 0)
                .map((stage) => (
                  <div key={stage.id}>
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {stage.title}
                    </p>
                    <ul className="mt-0.5 space-y-0.5">
                      {stage.logs.map((entry, index) => (
                        <li
                          key={`${stage.id}-${index}`}
                          className="font-mono text-[10px] leading-4 text-muted-foreground/90"
                        >
                          {entry}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
