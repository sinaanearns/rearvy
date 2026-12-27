"use client";

import { ArrowRight, Plus } from "lucide-react";

import { cn } from "@/lib/utils";
import { COWORKER_LABEL } from "@/lib/work/coworkers/coworker-labels";
import type { CoworkerStatus } from "@/lib/work/coworkers/coworker-status";
import type { Slave } from "./slave-api";
import { SlaveAvatar, StatusDot } from "./slave-avatar";

/**
 * Every worker as a card: who it is, what it is for, and what it is doing now.
 * Opening a card goes to its conversation; the gear opens its settings.
 */
export function SlaveRosterGrid({
  slaves,
  statusOf,
  limit,
  onOpen,
  onEdit,
  onCreate,
}: {
  slaves: Slave[];
  statusOf: (slave: Slave) => CoworkerStatus;
  limit: number;
  onOpen: (slave: Slave) => void;
  onEdit: (slave: Slave) => void;
  onCreate: () => void;
}) {
  const visible = slaves.filter((slave) => !slave.hidden_at && !slave.retired_at);
  const hidden = slaves.filter((slave) => slave.hidden_at || slave.retired_at);
  const ordered = [...visible].sort(
    (left, right) =>
      Number(Boolean(right.pinned_at)) - Number(Boolean(left.pinned_at)) ||
      Number(right.is_default) - Number(left.is_default)
  );

  const card = (slave: Slave) => {
    const status = statusOf(slave);
    return (
      <li key={slave.id}>
        <div className="group relative flex h-full min-h-[10rem] flex-col gap-3 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-foreground/20">
          <div className="flex items-start justify-between gap-2">
            <SlaveAvatar name={slave.name} seed={slave.avatar_seed} size={40} working={status.state === "working"} />
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
              <StatusDot state={status.state} label={status.label} />
              {status.label}
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-semibold">{slave.name}</h3>
            <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
              {slave.title || "No title yet"}
            </p>
            <p className="mt-2 line-clamp-2 text-xs leading-4 text-muted-foreground">
              {slave.retired_at
                ? (slave.retirement_reason ?? "Retired.")
                : slave.role || "No standing role. It does what you ask."}
            </p>
          </div>
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => onOpen(slave)}
              aria-label={`Open ${slave.name}`}
              className="inline-flex items-center gap-1 text-xs font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring after:rounded-2xl"
            >
              Open
              <ArrowRight className="size-3.5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => onEdit(slave)}
              className="relative z-10 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Settings
            </button>
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{COWORKER_LABEL.plural}</h1>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            Each one is a named worker you can hand a job. They work on their own, use every ability you
            have, and ask before anything that writes, sends, publishes or spends.
          </p>
        </div>
        <button
          type="button"
          onClick={onCreate}
          disabled={slaves.length >= limit}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <Plus className="size-4" aria-hidden />
          New {COWORKER_LABEL.singular.toLowerCase()}
        </button>
      </div>

      <ul className={cn("grid gap-3 sm:grid-cols-2 lg:grid-cols-3")}>{ordered.map(card)}</ul>

      {hidden.length > 0 ? (
        <details className="mt-6">
          <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Hidden &amp; retired ({hidden.length})
          </summary>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{hidden.map(card)}</ul>
        </details>
      ) : null}
    </div>
  );
}
