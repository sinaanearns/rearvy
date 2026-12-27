"use client";

import { ChevronDown, Download, ExternalLink, Pencil, Play, Presentation as PresentationIcon, TriangleAlert, X } from "lucide-react";
import { memo, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { exportEditedDeck, formatBytes, saveFile } from "@/lib/presentations/client-files";
import { presentationPanel, usePresentationPanel, type PanelDeck } from "@/lib/presentations/panel-store";
import { renderSlideDocument } from "@/lib/presentations/render";
import { themeFor } from "@/lib/presentations/themes";
import type { PresentationFile, PresentationFormat, Slide } from "@/lib/presentations/types";
import { cn } from "@/lib/utils";
import { SlideEditor } from "./presentation-slide-editor";

const FORMATS: Array<{ format: PresentationFormat; label: string; hint: string }> = [
  { format: "pptx", label: "PowerPoint", hint: ".pptx, editable text and notes" },
  { format: "html", label: "Web page", hint: ".html, opens anywhere" },
  { format: "markdown", label: "Markdown", hint: ".md, outline, notes and sources" },
];

const SlideFrame = memo(function SlideFrame({ html, title, className }: { html: string; title: string; className?: string }) {
  return <iframe title={title} sandbox="" srcDoc={html} tabIndex={-1} className={cn("block aspect-video w-full border-0", className)} />;
});

function SlideSkeleton({ label }: { label: string }) {
  return (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 bg-muted/40 text-xs text-muted-foreground dark:bg-white/[0.04]">
      <span className="h-1.5 w-24 animate-pulse rounded-full bg-foreground/15" />
      <span className="h-1.5 w-16 animate-pulse rounded-full bg-foreground/10" />
      <span>{label}</span>
    </div>
  );
}

function PresentOverlay({ deck, start, onClose }: { deck: PanelDeck; start: number; onClose: () => void }) {
  const [index, setIndex] = useState(start);
  const slides = deck.slides.filter((slide): slide is Slide => Boolean(slide));
  const theme = themeFor(deck.direction);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(event.key)) setIndex((i) => Math.min(i + 1, slides.length - 1));
      else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(event.key)) setIndex((i) => Math.max(i - 1, 0));
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, slides.length]);
  const slide = slides[Math.min(index, slides.length - 1)];
  if (!slide) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Presentation" className="fixed inset-0 z-[80] flex items-center justify-center bg-black">
      <button type="button" aria-label="Previous slide" className="absolute inset-y-0 left-0 w-1/4 cursor-w-resize" onClick={() => setIndex((i) => Math.max(i - 1, 0))} />
      <button type="button" aria-label="Next slide" className="absolute inset-y-0 right-0 w-1/4 cursor-e-resize" onClick={() => setIndex((i) => Math.min(i + 1, slides.length - 1))} />
      <div className="w-[min(100vw,177.78vh)]">
        <SlideFrame title={`Slide ${index + 1}`} html={renderSlideDocument(slide, { theme, index, deckTitle: deck.title, motion: deck.motion })} />
      </div>
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/70 to-transparent px-4 py-3 text-xs text-white/70">
        <span>
          {index + 1} / {slides.length}
        </span>
        <span>← → to move · Esc to exit</span>
        <button type="button" aria-label="Exit presentation" className="rounded-full bg-white/15 p-1.5 text-white" onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function PaneBody({ deck }: { deck: PanelDeck }) {
  const { user } = useAuth();
  const [index, setIndex] = useState(0);
  const [follow, setFollow] = useState(true);
  const [editing, setEditing] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [busy, setBusy] = useState<PresentationFormat | null>(null);
  const theme = themeFor(deck.direction);
  const working = deck.status === "working";

  const writtenCount = deck.slides.filter(Boolean).length;
  useEffect(() => {
    if (!follow) return;
    const last = deck.slides.reduce((found, slide, i) => (slide ? i : found), 0);
    setIndex(last);
  }, [follow, deck.slides, writtenCount]);

  const current = deck.slides[Math.min(index, Math.max(deck.slides.length - 1, 0))] ?? null;
  const currentIndex = Math.min(index, Math.max(deck.slides.length - 1, 0));
  const flagged = deck.slides.filter((slide) => slide?.review.flag).length;
  const sources = useMemo(
    () => (current ? [...new Set(current.sourceRefs.map((id) => deck.citations[id]).filter(Boolean))] : []),
    [current, deck.citations]
  );

  // Thumbnails stay still; only the slide being looked at plays the template's motion.
  const html = (slide: Slide, i: number, motion?: PanelDeck["motion"]) => renderSlideDocument(slide, { theme, index: i, deckTitle: deck.title, showReview: false, motion });

  async function download(format: PresentationFormat, mode: "download" | "open" = "download") {
    setBusy(format);
    try {
      let file: PresentationFile | null | undefined;
      if (deck.edited && deck.deck) {
        if (!user) throw new Error("not signed in");
        file = await exportEditedDeck({ token: await user.getIdToken(), deck: deck.deck, direction: deck.direction, format, citations: deck.citations, template: deck.templateId });
      } else file = deck.files.find((item) => item.format === format);
      if (!file || !saveFile(file, mode)) throw new Error("missing");
    } catch {
      toast.error("Could not prepare that file. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  const select = (i: number) => {
    setFollow(false);
    setIndex(i);
  };

  return (
    <aside
      aria-label="Presentation"
      className={cn(
        "relative flex flex-col border-l border-border/70 bg-background shadow-xl backdrop-blur-xl",
        "lg:static lg:h-full lg:w-[560px] lg:shrink-0 lg:overflow-hidden xl:w-[720px]",
        "fixed inset-0 z-50 h-dvh overflow-hidden"
      )}
    >
      <header className="flex items-center gap-3 border-b border-border/70 px-4 py-3 dark:border-white/10">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-border/70 bg-muted/50 text-foreground dark:border-white/15 dark:bg-white/[0.06]">
          <PresentationIcon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-foreground" title={deck.title}>
            {deck.title}
          </h2>
          <p className="truncate text-xs text-muted-foreground" aria-live="polite">
            {working
              ? `${deck.message}${deck.total ? ` · ${deck.done}/${deck.total}` : ""}`
              : `${deck.slides.length} slides${deck.templateName ? ` · ${deck.templateName} template` : ""}${flagged ? ` · ${flagged} to review` : ""}${deck.edited ? " · edited" : ""}`}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={working || !writtenCount} onClick={() => setPresenting(true)} aria-label="Present">
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          Present
        </Button>
        <Button type="button" variant={editing ? "default" : "outline"} size="sm" disabled={working} aria-pressed={editing} onClick={() => setEditing(!editing)}>
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          Edit
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" disabled={working || busy !== null} aria-label="Download">
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {busy ? "Preparing…" : "Download"}
              <ChevronDown className="h-3 w-3 opacity-60" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            {FORMATS.map(({ format, label, hint }) => {
              const size = deck.files.find((file) => file.format === format)?.sizeBytes;
              return (
                <DropdownMenuItem key={format} onSelect={() => void download(format)} className="flex-col items-start gap-0">
                  <span className="text-sm font-medium">
                    {label}
                    {size && !deck.edited ? <span className="ml-2 text-[11px] font-normal text-muted-foreground">{formatBytes(size)}</span> : null}
                  </span>
                  <span className="text-xs text-muted-foreground">{hint}</span>
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuItem onSelect={() => void download("html", "open")} className="gap-2 text-sm">
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              Open web page
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close presentation panel" onClick={() => presentationPanel.close()}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </header>

      {working ? (
        <div className="h-0.5 w-full bg-border/60 dark:bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={deck.total ? Math.round((deck.done / deck.total) * 100) : 5}>
          <div className="h-full bg-foreground/70 transition-[width] duration-500" style={{ width: `${deck.total ? Math.max(5, (deck.done / deck.total) * 100) : 5}%` }} />
        </div>
      ) : null}

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <div className="overflow-hidden rounded-[10px] border border-border/70 shadow-sm dark:border-white/10">
          {current ? (
            <SlideFrame title={`Slide ${currentIndex + 1}: ${current.title || current.layout}`} html={html(current, currentIndex, deck.motion)} />
          ) : (
            <SlideSkeleton label={working ? `Writing slide ${currentIndex + 1}…` : "No slide"} />
          )}
        </div>

        {current?.review.flag ? (
          <div className="flex items-start gap-3 rounded-[8px] border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-5 text-muted-foreground">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <p className="font-medium text-foreground">Needs review</p>
              <p>{current.review.reason}</p>
              {editing ? (
                <button type="button" className="underline" onClick={() => presentationPanel.updateSlide(currentIndex, { ...current, review: { flag: false, reason: "" } })}>
                  Mark as reviewed
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {sources.length ? (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {sources.map((source) => (
              <li key={source.name + source.excerpt} className="rounded-[8px] border border-border/70 bg-muted/30 p-2 dark:border-white/10 dark:bg-white/[0.04]">
                <span className="font-medium text-foreground">{source.name}</span> · {source.excerpt.length > 200 ? `${source.excerpt.slice(0, 200)}…` : source.excerpt}
              </li>
            ))}
          </ul>
        ) : null}

        {current ? (
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">Speaker notes</p>
            {editing ? (
              <textarea
                aria-label="Speaker notes"
                rows={4}
                maxLength={4000}
                value={current.notes}
                placeholder="Enter your presentation speaker notes"
                className="w-full rounded-[8px] border border-border/70 bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-foreground/40 dark:border-white/10"
                onChange={(event) => presentationPanel.updateSlide(currentIndex, { ...current, notes: event.target.value })}
              />
            ) : (
              <p className="whitespace-pre-wrap rounded-[8px] border border-border/70 bg-muted/30 p-3 text-sm leading-6 text-foreground/90 dark:border-white/10 dark:bg-white/[0.04]">
                {current.notes || <span className="text-muted-foreground">No speaker notes for this slide.</span>}
              </p>
            )}
          </div>
        ) : null}

        {editing && current ? <SlideEditor slide={current} onChange={(next) => presentationPanel.updateSlide(currentIndex, next)} /> : null}

        {deck.assumptions.length ? (
          <ul className="space-y-0.5 text-xs leading-5 text-muted-foreground">
            {deck.assumptions.map((assumption) => (
              <li key={assumption}>• {assumption}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <nav aria-label="Slides" className="border-t border-border/70 bg-muted/20 px-3 py-3 dark:border-white/10 dark:bg-white/[0.02]">
        <ol className="flex gap-2 overflow-x-auto pb-1">
          {deck.slides.map((slide, i) => (
            <li key={i} className="shrink-0">
              <button
                type="button"
                aria-label={slide ? `Slide ${i + 1}: ${slide.title || slide.layout}` : `Slide ${i + 1}, writing`}
                aria-current={i === currentIndex ? "true" : undefined}
                onClick={() => select(i)}
                className={cn(
                  "relative block w-[132px] overflow-hidden rounded-[6px] border-2 transition",
                  i === currentIndex ? "border-foreground" : "border-transparent opacity-80 hover:opacity-100",
                  slide?.review.flag && i !== currentIndex ? "border-amber-500/50" : ""
                )}
              >
                {slide ? <SlideFrame title="" html={html(slide, i)} className="pointer-events-none" /> : <SlideSkeleton label="" />}
                <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] font-semibold tabular-nums text-white">{i + 1}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      {presenting ? <PresentOverlay deck={deck} start={currentIndex} onClose={() => setPresenting(false)} /> : null}
    </aside>
  );
}

/** Mounted beside the chat, like the browser and desktop panes. Shows nothing until a deck is open. */
export function PresentationWorkspacePane() {
  const { open, deck } = usePresentationPanel();
  if (!open || !deck) return null;
  return <PaneBody deck={deck} />;
}
