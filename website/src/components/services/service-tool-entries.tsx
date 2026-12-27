"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ArrowUpRight, CheckCircle2, Clock, Loader2 } from "lucide-react";

import { ServiceLogo } from "@/components/services/service-logo";
import {
  SERVICE_ACCESS_BADGES,
  serviceStatusLabel,
  type ServiceDisplayAccess,
  type ServiceDisplayBlock,
  type ServiceDisplayEntry,
  type ServiceDisplaySuggestion,
} from "@/lib/chat/service-tool-display";
import { cn } from "@/lib/utils";

function AccessBadge({ access }: { access: ServiceDisplayAccess }) {
  const free = access === "free" || access === "included";
  return (
    <span
      className={cn(
        "rounded-full border px-1.5 py-px text-[10px] font-semibold",
        free
          ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
          : "border-sky-500/30 text-sky-700 dark:text-sky-300"
      )}
    >
      {SERVICE_ACCESS_BADGES[access]}
    </span>
  );
}

function StatusIcon({ status }: { status: ServiceDisplayEntry["status"] }) {
  if (status === "succeeded" || status === "already_completed") {
    return <CheckCircle2 className="h-3 w-3 text-emerald-500" aria-hidden="true" />;
  }
  if (status === "pending" || status === "in_progress") {
    return <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />;
  }
  if (status === "rate_limited") return <Clock className="h-3 w-3 text-amber-500" aria-hidden="true" />;
  return <AlertTriangle className="h-3 w-3 text-amber-500" aria-hidden="true" />;
}

/** A cost label read as its own short sentence after the reason. */
function costSentence(label: string | null) {
  return label ? ` ${label.charAt(0).toUpperCase()}${label.slice(1)}.` : "";
}

/** "at 10:42" today, a short date otherwise — always in the viewer's timezone. */
function formatReset(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? `at ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
    : date.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/**
 * The reset time in the viewer's own timezone and locale. Formatted after
 * mount, because a server render cannot know either and a mismatch would
 * break hydration.
 */
function useResetLabel(iso: string | null) {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    setLabel(iso ? formatReset(iso) : null);
  }, [iso]);
  return label;
}

function Entry({ entry }: { entry: ServiceDisplayEntry }) {
  const reset = useResetLabel(entry.resets_at);
  return (
    <div className="text-xs">
      <div className="flex flex-wrap items-center gap-1.5 font-medium text-muted-foreground">
        <ServiceLogo src={entry.logo_url} name={entry.app_name} size={14} />
        {entry.role === "attempted" ? <span>Tried first:</span> : null}
        <span className="text-foreground/85">{entry.app_name}</span>
        <span aria-hidden="true">·</span>
        <span>{entry.tool_name}</span>
        {entry.access ? <AccessBadge access={entry.access} /> : null}
        <span className="inline-flex items-center gap-1">
          <StatusIcon status={entry.status} />
          {serviceStatusLabel(entry.status)}
        </span>
      </div>
      <p className="mt-0.5 pl-5 text-[11px] leading-5 text-muted-foreground">
        {entry.reason}
        {costSentence(entry.cost_label)}
        {reset ? ` Resets ${reset}.` : ""}
      </p>
    </div>
  );
}

function Suggestion({ suggestion }: { suggestion: ServiceDisplaySuggestion }) {
  const label = suggestion.access === "free" || suggestion.access === "included" ? "Free option" : "Paid option";
  const link = suggestion.action.url;
  const linkText =
    suggestion.action.kind === "enable"
      ? "Enable in Apps"
      : suggestion.action.kind === "upgrade"
        ? "View cost"
        : null;
  const external = link ? /^https:\/\//.test(link) : false;

  return (
    <div className="rounded-[8px] border border-dashed border-border/70 px-2.5 py-1.5 text-xs dark:border-white/10">
      <div className="flex flex-wrap items-center gap-1.5 font-medium text-muted-foreground">
        <ServiceLogo src={suggestion.logo_url} name={suggestion.app_name} size={14} />
        <span className="text-foreground/85">{suggestion.app_name}</span>
        <span aria-hidden="true">·</span>
        <span>{label}</span>
        <span className="text-[10px] uppercase tracking-wide">Suggested</span>
      </div>
      <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
        {suggestion.reason}
        {costSentence(suggestion.cost_label)}
        {link && linkText ? (
          <>
            {" "}
            <a
              href={link}
              {...(external ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})}
              className="inline-flex items-center gap-0.5 font-medium text-foreground/80 underline underline-offset-2 hover:text-foreground"
            >
              {linkText}
              {external ? <ArrowUpRight className="h-3 w-3" aria-hidden="true" /> : null}
            </a>
          </>
        ) : null}
      </p>
    </div>
  );
}

/**
 * The compact line under an assistant turn that used a service: which app and
 * tool ran (and any tried first), how it was paid for, what happened, and why
 * — followed by options that were not run.
 */
export function ServiceToolEntries({ block }: { block: ServiceDisplayBlock }) {
  return (
    <div className="mb-1.5 space-y-1.5">
      {block.entries.map((entry, index) => (
        <Entry key={`${entry.role}-${entry.app_name}-${index}`} entry={entry} />
      ))}
      {block.suggestions.length > 0 ? (
        <div className="space-y-1.5 pt-0.5">
          {block.suggestions.map((suggestion, index) => (
            <Suggestion key={`${suggestion.app_name}-${index}`} suggestion={suggestion} />
          ))}
        </div>
      ) : null}
    </div>
  );
}
