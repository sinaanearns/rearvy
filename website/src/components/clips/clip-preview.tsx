"use client";

import { useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Flame,
  Play,
  Clock,
} from "lucide-react";

import { cn } from "@/lib/utils";
import type { ClipHighlight } from "@/lib/clips/types";

const ASPECT_CLASS: Record<string, string> = {
  "9:16": "aspect-[9/16]",
  "1:1": "aspect-square",
  "16:9": "aspect-video",
};

function scoreTone(score: number) {
  if (score >= 85) {
    return "border-emerald-300/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-200";
  }
  if (score >= 70) {
    return "border-amber-300/40 bg-amber-500/12 text-amber-700 dark:text-amber-200";
  }
  return "border-slate-300/40 bg-slate-500/10 text-slate-700 dark:text-slate-200";
}

export function formatClipDuration(seconds: number): string {
  const total = Math.round(seconds);
  if (total < 60) {
    return `${total}s`;
  }
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
}

export function formatTimecode(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

export function ClipPreview({
  clip,
  sourceTitle,
  className,
  width = "w-[200px]",
}: {
  clip: ClipHighlight;
  sourceTitle?: string;
  className?: string;
  width?: string;
}) {
  const [copied, setCopied] = useState(false);

  const aspectClass = ASPECT_CLASS[clip.aspectRatio] ?? ASPECT_CLASS["9:16"];
  const captionToCopy = [clip.suggestedCaption, clip.suggestedHashtags?.join(" ")]
    .filter(Boolean)
    .join("\n\n");

  const handleCopyCaption = async () => {
    if (!captionToCopy) return;
    try {
      await navigator.clipboard.writeText(captionToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard can be blocked; the caption is still visible on screen.
    }
  };

  const downloadName = `${(sourceTitle || "clip")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .slice(0, 40)
    .replace(/\s+/g, "-")
    .toLowerCase()}-${clip.title
    .replace(/[^\w\s-]/g, "")
    .trim()
    .slice(0, 40)
    .replace(/\s+/g, "-")
    .toLowerCase()}.mp4`;

  if (clip.renderError) {
    return (
      <div
        className={cn(
          "shrink-0 rounded-[8px] border border-rose-200/60 bg-rose-50/60 p-3 dark:border-rose-900/50 dark:bg-rose-950/25",
          width,
          className
        )}
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 dark:text-rose-200">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          Render failed
        </div>
        <p className="mt-1.5 line-clamp-2 text-xs font-medium text-foreground">
          {clip.title}
        </p>
        <p className="mt-1 line-clamp-3 text-[11px] leading-4 text-rose-700/80 dark:text-rose-200/70">
          {clip.renderError}
        </p>
      </div>
    );
  }

  return (
    <figure
      className={cn(
        "group shrink-0 overflow-hidden rounded-[8px] border border-border/70 bg-background/80 shadow-sm shadow-slate-950/[0.03] dark:border-white/10 dark:bg-white/[0.04]",
        width,
        className
      )}
    >
      <div className={cn("relative w-full bg-slate-950", aspectClass)}>
        {clip.videoUrl ? (
          <video
            className="h-full w-full object-cover"
            src={clip.videoUrl}
            poster={clip.thumbnailUrl}
            controls
            playsInline
            preload="metadata"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-white/40">
            <Play className="h-6 w-6" aria-hidden="true" />
          </div>
        )}

        <span
          className={cn(
            "pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur",
            scoreTone(clip.viralityScore)
          )}
        >
          <Flame className="h-2.5 w-2.5" aria-hidden="true" />
          {clip.viralityScore}
        </span>

        <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-slate-950/70 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur">
          <Clock className="h-2.5 w-2.5" aria-hidden="true" />
          {formatClipDuration(clip.duration)}
        </span>
      </div>

      <figcaption className="space-y-2 p-2.5">
        <p className="line-clamp-2 text-xs font-semibold leading-4 text-foreground">
          {clip.title}
        </p>

        {clip.hook ? (
          <p className="line-clamp-2 text-[11px] leading-4 text-muted-foreground">
            &ldquo;{clip.hook}&rdquo;
          </p>
        ) : null}

        <p className="text-[10px] font-medium text-muted-foreground/80">
          {formatTimecode(clip.startTime)} – {formatTimecode(clip.endTime)} in the source
        </p>

        <div className="flex items-center gap-1.5">
          {clip.videoUrl ? (
            <a
              href={clip.videoUrl}
              download={downloadName}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-[6px] border border-border/70 bg-background/70 px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-accent dark:border-white/10"
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              Download
            </a>
          ) : null}

          {captionToCopy ? (
            <button
              type="button"
              onClick={handleCopyCaption}
              title="Copy the suggested caption and hashtags"
              className="inline-flex items-center justify-center gap-1 rounded-[6px] border border-border/70 bg-background/70 px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-accent dark:border-white/10"
            >
              {copied ? (
                <Check className="h-3 w-3 text-emerald-500" aria-hidden="true" />
              ) : (
                <Copy className="h-3 w-3" aria-hidden="true" />
              )}
              {copied ? "Copied" : "Caption"}
            </button>
          ) : null}
        </div>
      </figcaption>
    </figure>
  );
}
