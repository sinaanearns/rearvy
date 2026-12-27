"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Clapperboard,
  ExternalLink,
  ImageIcon,
  Film,
  Flame,
  Loader2,
  MessageSquare,
  RefreshCw,
  Scissors,
  Search,
  Trash2,
} from "lucide-react";

import { DashboardPageHero } from "@/components/dashboard/dashboard-page-hero";
import { ClipPipelineProgress } from "@/components/clips/clip-pipeline-progress";
import { ClipPreview, formatClipDuration } from "@/components/clips/clip-preview";
import { MediaGrid } from "./media-grid";
import type { LibraryMediaItem, LibraryMediaKind, LibraryMediaSource } from "@/lib/library/media";
import { useAuthContext } from "@/hooks/use-auth-context";
import { getIdToken } from "@/lib/firebase/auth";
import { cn } from "@/lib/utils";
import type { ClipJobSnapshot } from "@/lib/clips/types";

type CapabilityInfo = {
  available: boolean;
  reason: string | null;
  hint: string | null;
  missing: string[];
};

type LibraryFilter = "all" | "ready" | "running" | "failed";

const FILTERS: Array<{ id: LibraryFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "ready", label: "Ready" },
  { id: "running", label: "In progress" },
  { id: "failed", label: "Needs attention" },
];

type LibraryTab = "media" | "jobs";

type MediaFilter = "all" | "video" | "image" | "sent" | "generated" | "clip";

const MEDIA_FILTERS: Array<{ id: MediaFilter; label: string }> = [
  { id: "all", label: "Everything" },
  { id: "video", label: "Videos" },
  { id: "image", label: "Images" },
  { id: "clip", label: "Clips" },
  { id: "generated", label: "Generated" },
  { id: "sent", label: "Sent" },
];

const MEDIA_KINDS: MediaFilter[] = ["video", "image"];

function matchesMediaFilter(item: LibraryMediaItem, filter: MediaFilter): boolean {
  if (filter === "all") return true;
  if (MEDIA_KINDS.includes(filter)) return item.kind === (filter as LibraryMediaKind);
  return item.source === (filter as LibraryMediaSource);
}

const REFRESH_INTERVAL_MS = 6000;

function matchesFilter(job: ClipJobSnapshot, filter: LibraryFilter): boolean {
  switch (filter) {
    case "ready":
      return job.status === "completed";
    case "running":
      return job.status === "processing" || job.status === "queued";
    case "failed":
      return job.status === "failed" || job.status === "cancelled";
    default:
      return true;
  }
}

function formatRelative(iso: string): string {
  const timestamp = new Date(iso).getTime();
  if (!Number.isFinite(timestamp)) return "";

  const diffMinutes = Math.round((Date.now() - timestamp) / 60000);
  if (diffMinutes < 1) return "just now";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;

  const diffHours = Math.round(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.round(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;

  return new Date(timestamp).toLocaleDateString();
}

export function ClipLibrary() {
  const { user, loading: authLoading } = useAuthContext();
  const [jobs, setJobs] = useState<ClipJobSnapshot[]>([]);
  const [media, setMedia] = useState<LibraryMediaItem[]>([]);
  const [capability, setCapability] = useState<CapabilityInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<LibraryTab>("media");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>("all");
  const [query, setQuery] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(
    async (options: { silent?: boolean; skipMedia?: boolean; refreshMedia?: boolean } = {}) => {
      if (!options.silent) {
        setRefreshing(true);
      }

      try {
        const token = await getIdToken();
        if (!token) {
          setError("Sign in to see your clip library.");
          return;
        }

        const authHeader = { Authorization: `Bearer ${token}` };
        // Media scanning costs hundreds of Firestore reads, so the progress poll
        // skips it — only a first load or an explicit refresh re-scans.
        const [jobsResponse, mediaResponse] = await Promise.all([
          fetch("/api/clips/jobs?limit=100", { headers: authHeader, cache: "no-store" }),
          options.skipMedia
            ? Promise.resolve(null)
            : fetch(
                `/api/library/media?limit=300${options.refreshMedia ? "&refresh=1" : ""}`,
                { headers: authHeader, cache: "no-store" }
              ),
        ]);

        if (!jobsResponse.ok) {
          setError("Could not load your library.");
          return;
        }

        const payload = (await jobsResponse.json()) as {
          jobs?: ClipJobSnapshot[];
          capability?: CapabilityInfo;
        };

        setJobs(payload.jobs ?? []);
        setCapability(payload.capability ?? null);

        // Media is supplementary — a failure there should not blank the page.
        if (mediaResponse?.ok) {
          const mediaPayload = (await mediaResponse.json()) as {
            items?: LibraryMediaItem[];
          };
          setMedia(mediaPayload.items ?? []);
        }

        setError(null);
      } catch {
        setError("Could not load your library.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    []
  );

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setLoading(false);
      return;
    }

    void load({ silent: true });
  }, [authLoading, user, load]);

  const hasRunningJob = useMemo(
    () => jobs.some((job) => job.status === "processing" || job.status === "queued"),
    [jobs]
  );

  useEffect(() => {
    // Only poll while something is actually rendering.
    if (!hasRunningJob || !user) return;

    const timer = setInterval(
      () => void load({ silent: true, skipMedia: true }),
      REFRESH_INTERVAL_MS
    );
    return () => clearInterval(timer);
  }, [hasRunningJob, user, load]);

  const handleDelete = useCallback(
    async (jobId: string) => {
      setDeletingId(jobId);
      try {
        const token = await getIdToken();
        if (!token) return;

        const response = await fetch(`/api/clips/jobs/${encodeURIComponent(jobId)}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });

        if (response.ok) {
          setJobs((current) => current.filter((job) => job.jobId !== jobId));
        }
      } finally {
        setDeletingId(null);
      }
    },
    []
  );

  const visibleJobs = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return jobs.filter((job) => {
      if (!matchesFilter(job, filter)) return false;
      if (!normalizedQuery) return true;

      const haystack = [
        job.source.title,
        job.source.channel,
        job.source.url,
        ...job.clips.map((clip) => `${clip.title} ${clip.tags.join(" ")}`),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return haystack.includes(normalizedQuery);
    });
  }, [jobs, filter, query]);

  const visibleMedia = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return media.filter((item) => {
      if (!matchesMediaFilter(item, mediaFilter)) return false;
      if (!normalizedQuery) return true;

      return [item.title, item.chatTitle, item.source, item.kind]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(normalizedQuery);
    });
  }, [media, mediaFilter, query]);

  const totals = useMemo(() => {
    const clips = jobs.flatMap((job) => job.clips.filter((clip) => clip.videoUrl));
    const totalSeconds = clips.reduce((sum, clip) => sum + clip.duration, 0);

    return {
      clipCount: clips.length,
      totalSeconds,
      videoCount: media.filter((item) => item.kind === "video").length,
      imageCount: media.filter((item) => item.kind === "image").length,
    };
  }, [jobs, media]);

  return (
    <div className="mx-auto max-w-7xl space-y-5 animate-in fade-in duration-500">
      <DashboardPageHero
        eyebrow="Media"
        title="Library"
        description="Every image and video in Rearvy — what you sent, what Rearvy generated, and every vertical clip cut from your long-form videos."
        icon={Clapperboard}
        accent="indigo"
        metrics={[
          { label: "Videos", value: totals.videoCount, icon: Film },
          { label: "Images", value: totals.imageCount, icon: ImageIcon },
          { label: "Clips rendered", value: totals.clipCount, icon: Scissors },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load({ refreshMedia: true })}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-[8px] border border-border/70 bg-background/70 px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-60 dark:border-white/10"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", refreshing && "animate-spin")}
                aria-hidden="true"
              />
              Refresh
            </button>
            <Link
              href="/chat/new"
              className="inline-flex items-center gap-1.5 rounded-[8px] bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
              Clip a video
            </Link>
          </div>
        }
      />

      {capability && !capability.available ? (
        <div className="flex items-start gap-3 rounded-[8px] border border-amber-200/70 bg-amber-50/70 p-4 dark:border-amber-900/50 dark:bg-amber-950/25">
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300"
            aria-hidden="true"
          />
          <div className="min-w-0 text-sm leading-6 text-amber-900 dark:text-amber-100">
            <p className="font-medium">Clipping is unavailable in this runtime</p>
            <p className="mt-0.5 opacity-90">{capability.reason}</p>
            {capability.hint ? (
              <p className="mt-1 text-xs opacity-80">{capability.hint}</p>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex items-center gap-1 border-b border-border/60 dark:border-white/10">
        {([
          { id: "media" as const, label: "All media", count: media.length },
          { id: "jobs" as const, label: "Clip jobs", count: jobs.length },
        ]).map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setTab(entry.id)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              tab === entry.id
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {entry.label}
            <span className="ml-1.5 text-xs text-muted-foreground">{entry.count}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={
              tab === "media" ? "Search images, videos, and clips" : "Search clips, videos, or tags"
            }
            className="w-full rounded-[8px] border border-border/70 bg-background/70 py-2 pl-9 pr-3 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/50 dark:border-white/10"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-[8px] border border-border/70 bg-background/70 p-1 dark:border-white/10">
          {tab === "media"
            ? MEDIA_FILTERS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setMediaFilter(entry.id)}
                  className={cn(
                    "rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors",
                    mediaFilter === entry.id
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {entry.label}
                </button>
              ))
            : FILTERS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setFilter(entry.id)}
                  className={cn(
                    "rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors",
                    filter === entry.id
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {entry.label}
                </button>
              ))}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-[8px] border border-border/70 bg-card/60 py-16 text-sm text-muted-foreground dark:border-white/10">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Loading your clips…
        </div>
      ) : error ? (
        <div className="rounded-[8px] border border-rose-200/70 bg-rose-50/60 p-4 text-sm text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/25 dark:text-rose-100">
          {error}
        </div>
      ) : tab === "media" ? (
        visibleMedia.length === 0 ? (
          <EmptyLibrary hasJobs={media.length > 0} />
        ) : (
          <MediaGrid items={visibleMedia} />
        )
      ) : visibleJobs.length === 0 ? (
        <EmptyLibrary hasJobs={jobs.length > 0} />
      ) : (
        <div className="space-y-4">
          {visibleJobs.map((job) => (
            <ClipJobRow
              key={job.jobId}
              job={job}
              onDelete={handleDelete}
              deleting={deletingId === job.jobId}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function EmptyLibrary({ hasJobs }: { hasJobs: boolean }) {
  return (
    <div className="rounded-[8px] border border-dashed border-border/70 bg-card/50 px-6 py-16 text-center dark:border-white/10">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[8px] border border-border/70 bg-background/70 dark:border-white/10">
        <Clapperboard className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
      </span>
      <p className="mt-4 text-sm font-medium text-foreground">
        {hasJobs ? "Nothing matches that filter" : "Nothing here yet"}
      </p>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-muted-foreground">
        {hasJobs
          ? "Try a different filter or clear the search."
          : "Anything you send to Rearvy or Rearvy makes for you — images, videos, and clips — shows up here. Paste a YouTube link in chat and say “clip this video” to start."}
      </p>
      {!hasJobs ? (
        <Link
          href="/chat/new"
          className="mt-5 inline-flex items-center gap-1.5 rounded-[8px] bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
        >
          <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
          Clip a video
        </Link>
      ) : null}
    </div>
  );
}

function ClipJobRow({
  job,
  onDelete,
  deleting,
}: {
  job: ClipJobSnapshot;
  onDelete: (jobId: string) => void | Promise<void>;
  deleting: boolean;
}) {
  const isRunning = job.status === "processing" || job.status === "queued";
  const clips = job.clips.filter((clip) => clip.videoUrl || clip.renderError);
  const readyCount = job.clips.filter((clip) => clip.videoUrl).length;

  return (
    <section className="overflow-hidden rounded-[8px] border border-border/70 bg-card/85 shadow-sm shadow-slate-950/[0.03] dark:border-white/10 dark:bg-white/[0.04]">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 p-4 dark:border-white/10">
        <div className="min-w-0">
          <h2 className="line-clamp-1 text-sm font-semibold text-foreground">
            {job.source.title || job.source.url}
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {job.source.channel ? <span>{job.source.channel}</span> : null}
            <span>{formatRelative(job.createdAt)}</span>
            <span>
              {readyCount} of {job.options.clipCount} clips · {job.options.aspectRatio}
            </span>
            <StatusPill status={job.status} />
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {job.chatId ? (
            <Link
              href={`/chat/${encodeURIComponent(job.chatId)}`}
              className="inline-flex items-center gap-1 rounded-[6px] border border-border/70 bg-background/70 px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground dark:border-white/10"
            >
              <MessageSquare className="h-3 w-3" aria-hidden="true" />
              Chat
            </Link>
          ) : null}

          {job.source.url ? (
            <a
              href={job.source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-[6px] border border-border/70 bg-background/70 px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground dark:border-white/10"
            >
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
              Source
            </a>
          ) : null}

          <button
            type="button"
            onClick={() => void onDelete(job.jobId)}
            disabled={deleting}
            className="inline-flex items-center gap-1 rounded-[6px] border border-border/70 bg-background/70 px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-60 dark:border-white/10"
          >
            {deleting ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            )}
            Delete
          </button>
        </div>
      </header>

      <div className="space-y-3 p-4">
        {isRunning ? (
          <ClipPipelineProgress
            stages={job.stages}
            overallProgress={job.overallProgress}
            showLogs={false}
          />
        ) : null}

        {job.status === "failed" ? (
          <div className="space-y-1 rounded-[8px] border border-rose-200/60 bg-rose-50/60 p-3 text-xs leading-5 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/25 dark:text-rose-100">
            <p>{job.error || "This job failed."}</p>
            {job.errorHint ? <p className="opacity-90">{job.errorHint}</p> : null}
          </div>
        ) : null}

        {clips.length > 0 ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
            {clips.map((clip) => (
              <ClipPreview
                key={clip.id}
                clip={clip}
                sourceTitle={job.source.title}
                width="w-full"
              />
            ))}
          </div>
        ) : !isRunning && job.status !== "failed" ? (
          <p className="text-xs text-muted-foreground">No clips were rendered for this job.</p>
        ) : null}
      </div>
    </section>
  );
}

function StatusPill({ status }: { status: ClipJobSnapshot["status"] }) {
  const styles: Record<ClipJobSnapshot["status"], string> = {
    queued: "border-cyan-300/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-200",
    processing: "border-cyan-300/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-200",
    completed:
      "border-emerald-300/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-200",
    failed: "border-rose-300/40 bg-rose-500/10 text-rose-700 dark:text-rose-200",
    cancelled: "border-slate-300/40 bg-slate-500/10 text-slate-700 dark:text-slate-200",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold capitalize",
        styles[status]
      )}
    >
      {status}
    </span>
  );
}
