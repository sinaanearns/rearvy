"use client";

import Link from "next/link";
import {
  AlertCircle,
  ExternalLink,
  Library,
  Scissors,
  X,
} from "lucide-react";

import { DataCardFrame, DataCardMessage } from "./data-card-frame";
import { ClipPipelineProgress } from "@/components/clips/clip-pipeline-progress";
import { ClipPreview } from "@/components/clips/clip-preview";
import { useClipJob } from "@/hooks/use-clip-job";
import type { ClipJobSnapshot } from "@/lib/clips/types";

type ClipStudioCardProps = {
  data: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asSnapshot(data: Record<string, unknown>): ClipJobSnapshot | null {
  if (data.kind !== "clip_job" || typeof data.jobId !== "string") {
    return null;
  }

  return data as unknown as ClipJobSnapshot;
}

export function ClipStudioCard({ data }: ClipStudioCardProps) {
  // The tool output is the seed; the hook keeps it current while the job runs.
  const seed = asSnapshot(data);
  const { snapshot, cancel } = useClipJob(seed?.jobId ?? null, seed);

  if (!seed) {
    const message = readString(data.message);

    if (data.kind === "clip_job_unavailable") {
      const hint = readString(data.hint);
      return (
        <DataCardFrame
          icon={AlertCircle}
          title="Clipping is not available here"
          subtitle="Video rendering needs a local runtime"
          tone="amber"
        >
          <div className="space-y-2 rounded-[8px] border border-amber-200/60 bg-amber-50/60 p-3 text-sm leading-6 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/25 dark:text-amber-100">
            <p>{message || "This Rearvy runtime cannot render video clips."}</p>
            {hint ? <p className="text-xs opacity-90">{hint}</p> : null}
          </div>
        </DataCardFrame>
      );
    }

    return (
      <DataCardMessage
        icon={AlertCircle}
        title="Clipping failed to start"
        tone="rose"
        message={message || "Rearvy could not start the clipping job."}
      />
    );
  }

  const job = snapshot ?? seed;
  const isRunning = job.status === "queued" || job.status === "processing";
  const renderedClips = job.clips.filter((clip) => clip.videoUrl || clip.renderError);
  const sourceTitle = job.source.title || "Source video";

  const tone =
    job.status === "failed"
      ? "rose"
      : job.status === "completed"
        ? "emerald"
        : "cyan";

  const subtitle = isRunning
    ? `${job.overallProgress}% · ${job.options.clipCount} clips at ${job.options.aspectRatio}`
    : job.status === "completed"
      ? `${renderedClips.filter((clip) => clip.videoUrl).length} clips ready · ${job.options.aspectRatio}`
      : job.status === "cancelled"
        ? "Cancelled"
        : "Failed";

  return (
    <DataCardFrame
      icon={Scissors}
      title={sourceTitle}
      subtitle={subtitle}
      tone={tone}
      accessory={
        isRunning ? (
          <button
            type="button"
            onClick={() => void cancel()}
            className="inline-flex items-center gap-1 rounded-[6px] border border-border/70 bg-background/70 px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground dark:border-white/10"
          >
            <X className="h-3 w-3" aria-hidden="true" />
            Stop
          </button>
        ) : job.source.url ? (
          <a
            href={job.source.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-[6px] border border-border/70 bg-background/70 px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground dark:border-white/10"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            Source
          </a>
        ) : null
      }
    >
      {isRunning || job.status === "failed" ? (
        <ClipPipelineProgress
          stages={job.stages}
          overallProgress={job.overallProgress}
        />
      ) : null}

      {job.status === "failed" ? (
        <div className="space-y-1.5 rounded-[8px] border border-rose-200/60 bg-rose-50/60 p-3 text-sm leading-6 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/25 dark:text-rose-100">
          <p>{job.error || "The clipping pipeline failed."}</p>
          {job.errorHint ? (
            <p className="text-xs opacity-90">{job.errorHint}</p>
          ) : null}
        </div>
      ) : null}

      {renderedClips.length > 0 ? (
        <div className="-mx-1 flex gap-2.5 overflow-x-auto px-1 pb-1">
          {renderedClips.map((clip) => (
            <ClipPreview key={clip.id} clip={clip} sourceTitle={sourceTitle} />
          ))}
        </div>
      ) : null}

      {job.status === "completed" ? (
        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5 dark:border-white/10">
          <p className="text-[11px] text-muted-foreground">
            Saved to your Clip Library.
          </p>
          <Link
            href="/library"
            className="inline-flex items-center gap-1 rounded-[6px] border border-border/70 bg-background/70 px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-accent dark:border-white/10"
          >
            <Library className="h-3 w-3" aria-hidden="true" />
            Open library
          </Link>
        </div>
      ) : null}
    </DataCardFrame>
  );
}

/** Renders the `listClipLibrary` tool output as a compact recap. */
export function ClipLibraryCard({ data }: ClipStudioCardProps) {
  const jobs = Array.isArray(data.jobs) ? data.jobs : [];
  const message = readString(data.message);

  if (jobs.length === 0) {
    return (
      <DataCardMessage
        icon={Library}
        title="Clip Library"
        tone="cyan"
        message={message || "No clips saved yet."}
      />
    );
  }

  return (
    <DataCardFrame
      icon={Library}
      title="Clip Library"
      subtitle={message}
      tone="cyan"
      accessory={
        <Link
          href="/library"
          className="inline-flex items-center gap-1 rounded-[6px] border border-border/70 bg-background/70 px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-accent dark:border-white/10"
        >
          Open
        </Link>
      }
    >
      <ul className="space-y-2">
        {jobs.slice(0, 6).map((entry, index) => {
          if (!isRecord(entry)) return null;
          const clips = Array.isArray(entry.clips) ? entry.clips : [];

          return (
            <li
              key={readString(entry.jobId) || index}
              className="rounded-[8px] border border-border/70 bg-background/70 p-2.5 dark:border-white/10 dark:bg-white/[0.04]"
            >
              <p className="line-clamp-1 text-xs font-semibold text-foreground">
                {readString(entry.title) || "Untitled video"}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {clips.length} {clips.length === 1 ? "clip" : "clips"} ·{" "}
                {readString(entry.status) || "unknown"}
              </p>
            </li>
          );
        })}
      </ul>
    </DataCardFrame>
  );
}
