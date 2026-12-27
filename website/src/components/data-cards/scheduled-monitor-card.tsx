"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Clock,
  Play,
  Pause,
  Trash2,
  ExternalLink,
  Bell,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Radio,
  Eye,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface ScheduledMonitorData {
  scheduled?: boolean;
  missionId?: string;
  planId?: string;
  title?: string;
  objective?: string;
  category?: string;
  target?: string;
  frequency?: string;
  intervalMinutes?: number;
  cadenceLabel?: string;
  condition?: string;
  channels?: string[];
  status?: "active" | "paused" | "completed" | "canceled" | "awaiting_plan_approval";
  version?: number;
  nextWakeAt?: string | null;
  summary?: string;
  executedImmediately?: boolean;
}

interface ScheduledMonitorCardProps {
  data?: ScheduledMonitorData | null;
  isLoading?: boolean;
}

export function formatCountdown(nextWakeAt?: string | null): string {
  if (!nextWakeAt) return "Not scheduled";
  const target = new Date(nextWakeAt).getTime();
  if (!Number.isFinite(target)) return "Scheduled";

  const diffMs = target - Date.now();
  if (diffMs <= 0) return "Due shortly";

  // Round up so a timestamp created for exactly 30 minutes from now does not
  // display as 29m after a few milliseconds pass between calculations.
  const diffMinutes = Math.ceil(diffMs / (60 * 1000));
  if (diffMinutes < 60) return `in ${diffMinutes}m`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    const remainingMins = diffMinutes % 60;
    return remainingMins > 0 ? `in ${diffHours}h ${remainingMins}m` : `in ${diffHours}h`;
  }

  const diffDays = Math.floor(diffHours / 24);
  return `in ${diffDays}d`;
}

export function ScheduledMonitorCard({ data, isLoading }: ScheduledMonitorCardProps) {
  const [status, setStatus] = useState<string>(data?.status || "active");
  const [isPending, startTransition] = useTransition();
  const [runningCycle, setRunningCycle] = useState(false);

  if (!data && isLoading) {
    return (
      <div className="flex items-center gap-3 rounded-[8px] border border-border/70 bg-card/60 p-4 shadow-sm backdrop-blur-md">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        <span className="text-sm font-medium text-muted-foreground">
          Configuring autonomous monitor & scheduling mission...
        </span>
      </div>
    );
  }

  const missionId = data?.missionId || "";
  const title = data?.title || "Autonomous Monitor";
  const cadenceLabel = data?.cadenceLabel || data?.frequency || "Daily";
  const target = data?.target;
  const condition = data?.condition;
  const channels = Array.isArray(data?.channels) ? data.channels : ["notifications", "chat"];
  const nextWakeCountdown = formatCountdown(data?.nextWakeAt);
  const version = data?.version || 1;

  const isActive = status === "active";
  const isPaused = status === "paused";

  const handleTogglePause = async () => {
    if (!missionId) return;
    const nextAction = isActive ? "pause" : "resume";

    startTransition(async () => {
      try {
        const response = await fetch(`/api/work/missions/${encodeURIComponent(missionId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: nextAction,
            expectedVersion: version,
          }),
        });

        if (!response.ok) {
          const errData = await response.json().catch(() => ({}));
          throw new Error(errData.error || `Failed to ${nextAction} monitor.`);
        }

        const newStatus = isActive ? "paused" : "active";
        setStatus(newStatus);
        toast.success(
          isActive
            ? `Monitor "${title}" paused.`
            : `Monitor "${title}" resumed and active.`
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Action failed";
        toast.error(message);
      }
    });
  };

  const handleRunNow = async () => {
    if (!missionId || runningCycle) return;
    setRunningCycle(true);

    try {
      const response = await fetch(`/api/work/missions/${encodeURIComponent(missionId)}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedVersion: version,
        }),
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || "Failed to trigger cycle run.");
      }

      toast.success(`Inspection cycle triggered for "${title}". Results will sync shortly.`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Run trigger failed";
      toast.error(message);
    } finally {
      setRunningCycle(false);
    }
  };

  return (
    <div className="relative w-full max-w-2xl overflow-hidden rounded-[8px] border border-border/70 bg-gradient-to-b from-card/90 to-card/70 p-4 shadow-sm backdrop-blur-md transition-all hover:border-border sm:p-5">
      {/* Top Header Pill Row */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/40 pb-3.5">
        <div className="flex items-center gap-2">
          {isActive ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-400">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500"></span>
              </span>
              Monitoring
            </span>
          ) : isPaused ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs font-semibold text-amber-400">
              <Pause className="h-3 w-3" />
              Paused
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-muted-foreground/30 bg-muted/40 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              <Clock className="h-3 w-3" />
              {status}
            </span>
          )}

          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <Clock className="h-3.5 w-3.5" />
            {cadenceLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span>Next check:</span>
          <span className="font-semibold text-foreground">{nextWakeCountdown}</span>
        </div>
      </div>

      {/* Main Title & Overview */}
      <div className="mt-3.5 space-y-2">
        <div className="flex items-start justify-between gap-3">
          <h4 className="text-base font-semibold tracking-tight text-foreground sm:text-lg">
            {title}
          </h4>
        </div>

        {target && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground/80">Target:</span>
            {target.startsWith("http://") || target.startsWith("https://") ? (
              <a
                href={target}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-sky-400 hover:underline"
              >
                {target.replace(/^https?:\/\//, "").slice(0, 45)}
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : (
              <span className="font-mono text-foreground/90">{target}</span>
            )}
          </div>
        )}

        {condition && (
          <div className="rounded-[8px] border border-border/50 bg-background/50 p-2.5 text-xs text-foreground/90">
            <div className="flex items-start gap-2">
              <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <div>
                <span className="font-semibold text-muted-foreground">Alert Filter: </span>
                <span>{condition}</span>
              </div>
            </div>
          </div>
        )}

        {/* Channel Badges */}
        {channels.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[11px] font-medium text-muted-foreground">Alert Channels:</span>
            {channels.map((channel) => (
              <Badge
                key={channel}
                variant="secondary"
                className="rounded-[6px] px-2 py-0.5 text-[11px] font-normal capitalize"
              >
                <Bell className="mr-1 h-2.5 w-2.5 text-muted-foreground" />
                {channel}
              </Badge>
            ))}
          </div>
        )}
      </div>

      {/* Interactive Action Toolbar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/40 pt-3">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={handleRunNow}
            disabled={runningCycle || !missionId}
            className="h-8 rounded-[8px] border-border/60 text-xs font-medium hover:bg-card"
          >
            {runningCycle ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="mr-1.5 h-3.5 w-3.5 text-emerald-400" />
            )}
            Run Now
          </Button>

          <Button
            size="sm"
            variant="ghost"
            onClick={handleTogglePause}
            disabled={isPending || !missionId}
            className="h-8 rounded-[8px] text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            {isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : isActive ? (
              <Pause className="mr-1.5 h-3.5 w-3.5 text-amber-400" />
            ) : (
              <Play className="mr-1.5 h-3.5 w-3.5 text-emerald-400" />
            )}
            {isActive ? "Pause" : "Resume"}
          </Button>
        </div>

        {missionId && (
          <Link
            href={`/work?missionId=${encodeURIComponent(missionId)}`}
            className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>View in Missions</span>
            <ExternalLink className="h-3 w-3" />
          </Link>
        )}
      </div>
    </div>
  );
}
