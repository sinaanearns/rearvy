"use client";

import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import {
  Download,
  Flame,
  ImageIcon,
  MessageSquare,
  Scissors,
  Sparkles,
  Upload,
  Video,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { formatClipDuration } from "@/components/clips/clip-preview";
import type { LibraryMediaItem, LibraryMediaSource } from "@/lib/library/media";

const SOURCE_META: Record<
  LibraryMediaSource,
  { label: string; icon: typeof Upload; className: string }
> = {
  sent: {
    label: "Sent",
    icon: Upload,
    className: "border-slate-300/40 bg-slate-500/10 text-slate-700 dark:text-slate-200",
  },
  generated: {
    label: "Generated",
    icon: Sparkles,
    className: "border-violet-300/40 bg-violet-500/12 text-violet-700 dark:text-violet-200",
  },
  clip: {
    label: "Clip",
    icon: Scissors,
    className: "border-emerald-300/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-200",
  },
};

function downloadName(item: LibraryMediaItem): string {
  const base = item.title
    .replace(/[^\w\s.-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .toLowerCase()
    .slice(0, 60);
  const fallback = item.kind === "image" ? "image.png" : "video.mp4";
  return /\.\w{2,4}$/.test(base) ? base : `${base || "media"}-${item.kind}.${item.kind === "image" ? "png" : "mp4"}` || fallback;
}

function MediaThumb({ item }: { item: LibraryMediaItem }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="flex h-full w-full items-center justify-center text-muted-foreground/60">
        {item.kind === "image" ? (
          <ImageIcon className="h-6 w-6" aria-hidden="true" />
        ) : (
          <Video className="h-6 w-6" aria-hidden="true" />
        )}
      </div>
    );
  }

  if (item.kind === "video") {
    return (
      <video
        className="h-full w-full object-cover"
        src={item.url}
        poster={item.thumbnailUrl}
        controls
        playsInline
        preload="metadata"
        onError={() => setFailed(true)}
      />
    );
  }

  // Remote hosts are not in the next.config image allowlist, so keep the plain
  // element for anything that is not a local Rearvy asset.
  const isLocalAsset = item.url.startsWith("/");

  return isLocalAsset ? (
    <Image
      src={item.url}
      alt={item.title}
      fill
      unoptimized
      sizes="(max-width: 768px) 50vw, 220px"
      className="object-cover"
      onError={() => setFailed(true)}
    />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={item.url}
      alt={item.title}
      loading="lazy"
      className="h-full w-full object-cover"
      onError={() => setFailed(true)}
    />
  );
}

export function MediaGrid({ items }: { items: LibraryMediaItem[] }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
      {items.map((item) => {
        const meta = SOURCE_META[item.source];
        const SourceIcon = meta.icon;

        return (
          <figure
            key={item.id}
            className="group overflow-hidden rounded-[8px] border border-border/70 bg-card/85 shadow-sm shadow-slate-950/[0.03] dark:border-white/10 dark:bg-white/[0.04]"
          >
            <div
              className={cn(
                "relative w-full bg-slate-950",
                item.kind === "video" ? "aspect-[9/16]" : "aspect-square"
              )}
            >
              <MediaThumb item={item} />

              <span
                className={cn(
                  "pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur",
                  meta.className
                )}
              >
                <SourceIcon className="h-2.5 w-2.5" aria-hidden="true" />
                {meta.label}
              </span>

              {typeof item.viralityScore === "number" ? (
                <span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-slate-950/70 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur">
                  <Flame className="h-2.5 w-2.5" aria-hidden="true" />
                  {item.viralityScore}
                </span>
              ) : null}
            </div>

            <figcaption className="space-y-1.5 p-2.5">
              <p className="line-clamp-1 text-xs font-semibold text-foreground" title={item.title}>
                {item.title}
              </p>

              <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                {item.durationSeconds ? (
                  <span>{formatClipDuration(item.durationSeconds)}</span>
                ) : null}
                <span>{new Date(item.createdAt).toLocaleDateString()}</span>
              </p>

              <div className="flex items-center gap-1.5 pt-0.5">
                <a
                  href={item.url}
                  download={downloadName(item)}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-[6px] border border-border/70 bg-background/70 px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-accent dark:border-white/10"
                >
                  <Download className="h-3 w-3" aria-hidden="true" />
                  Save
                </a>

                {item.chatId ? (
                  <Link
                    href={`/chat/${encodeURIComponent(item.chatId)}`}
                    title={item.chatTitle ?? "Open chat"}
                    className="inline-flex items-center justify-center rounded-[6px] border border-border/70 bg-background/70 px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground dark:border-white/10"
                  >
                    <MessageSquare className="h-3 w-3" aria-hidden="true" />
                  </Link>
                ) : null}
              </div>
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
}
