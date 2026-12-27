"use client";

import Link from "next/link";
import { AlertTriangle, ArrowUpRight, RefreshCw } from "lucide-react";

type ScheduledTaskData = {
  ok?: boolean;
  error?: string;
  id?: string;
  name?: string;
  status?: string;
  schedule?: string;
  timezone?: string;
  access?: string;
  instructions?: string;
};

const ACCESS_LABEL: Record<string, string> = {
  standard: "Research & draft",
  routine: "Routine actions",
  full: "Can send & post",
};

/** The scheduled task a chat turn created, the way Grok shows a task at the top of its thread. */
export function ScheduledTaskCard({ data }: { data: unknown }) {
  const task = (data && typeof data === "object" ? data : {}) as ScheduledTaskData;
  if (task.ok === false || !task.id) {
    return (
      <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-600 dark:text-red-400">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{task.error || "The task could not be scheduled."}</span>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-border/70 bg-card px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Link href="/automations" className="inline-flex min-w-0 items-center gap-1 text-sm font-semibold hover:underline">
          <span className="truncate">{task.name}</span>
          <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </Link>
        <span className="inline-flex items-center gap-1.5 text-sm font-medium">
          {task.schedule}
          <RefreshCw className="size-3.5 text-muted-foreground" aria-hidden />
        </span>
      </div>
      {task.instructions ? <p className="mt-1.5 line-clamp-2 text-sm leading-6 text-muted-foreground">{task.instructions}</p> : null}
      <p className="mt-2 text-xs text-muted-foreground">
        {task.status === "active" ? "Active" : "Saved"}
        {task.access ? ` · ${ACCESS_LABEL[task.access] ?? task.access}` : ""}
        {task.timezone ? ` · ${task.timezone}` : ""} · Results post in this chat
      </p>
    </div>
  );
}
