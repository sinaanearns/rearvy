"use client";

import { AlertCircle, Download, FileText, ListChecks, Loader2, PanelRightOpen, Presentation as PresentationIcon, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { exportEditedDeck, formatBytes, saveFile } from "@/lib/presentations/client-files";
import type { CitationMap } from "@/lib/presentations/export";
import { presentationPanel, usePresentationPanel, type PanelDeck } from "@/lib/presentations/panel-store";
import { renderSlideDocument } from "@/lib/presentations/render";
import { isTemplateId, TEMPLATES, type Motion } from "@/lib/presentations/templates";
import { themeFor } from "@/lib/presentations/themes";
import { deckSchema, type OutlineSection, type PresentationDirection, type PresentationFile, type Slide } from "@/lib/presentations/types";
import { DataCardFrame, DataCardMessage } from "./data-card-frame";

type PresentationCardProps = {
  data: Record<string, unknown>;
  chatId?: string;
  toolCallId?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function OutlineView({
  title,
  outline,
  assumptions,
  citations,
}: {
  title: string;
  outline: OutlineSection[];
  assumptions: string[];
  citations: CitationMap;
}) {
  const sourceNames = (section: OutlineSection) => [...new Set(section.sourceRefs.map((id) => citations[id]?.name).filter(Boolean))] as string[];
  const empty = outline.filter((section) => !section.keyPoints.length).length;
  return (
    <DataCardFrame
      icon={ListChecks}
      title={title}
      subtitle={`Outline · ${outline.length} slides plus title and closing`}
      tone="neutral"
      className="max-w-2xl animate-in fade-in zoom-in duration-300"
    >
      <ol className="relative space-y-0">
        {outline.map((section, index) => {
          const names = sourceNames(section);
          const last = index === outline.length - 1;
          return (
            <li key={`${section.title}-${index}`} className="relative flex gap-4 pb-5 last:pb-0">
              {!last ? <span aria-hidden="true" className="absolute left-[15px] top-8 bottom-0 w-px bg-border dark:bg-white/10" /> : null}
              <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-background text-xs font-semibold tabular-nums text-foreground dark:border-white/15">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <h4 className="text-[15px] font-semibold leading-6 text-foreground">{section.title}</h4>
                  {!section.keyPoints.length ? (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">Needs content</span>
                  ) : null}
                </div>
                {section.purpose ? <p className="text-sm leading-5 text-muted-foreground">{section.purpose}</p> : null}
                {section.keyPoints.length ? (
                  <ul className="mt-2 space-y-1.5">
                    {section.keyPoints.map((point) => (
                      <li key={point} className="flex gap-2 text-sm leading-5 text-foreground/85">
                        <span aria-hidden="true" className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-foreground/40" />
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {names.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {names.map((name) => (
                      <span key={name} className="inline-flex items-center gap-1 rounded-full border border-border/70 px-2 py-0.5 text-[11px] text-muted-foreground dark:border-white/10">
                        <FileText className="h-3 w-3" aria-hidden="true" />
                        {name}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>

      {assumptions.length || empty ? (
        <div className="flex items-start gap-2.5 rounded-[8px] border border-amber-500/25 bg-amber-500/[0.07] p-3 text-xs leading-5 text-muted-foreground">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
          <ul className="space-y-0.5">
            {assumptions.map((assumption) => (
              <li key={assumption}>{assumption}</li>
            ))}
            {empty ? <li>{empty} section{empty === 1 ? " has" : "s have"} no supported points, so {empty === 1 ? "its slide" : "those slides"} will be flagged for review.</li> : null}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3 text-xs text-muted-foreground dark:border-white/10">
        <span>Reply</span>
        <button
          type="button"
          className="rounded-full bg-foreground px-2.5 py-1 font-medium text-background transition hover:opacity-85"
          onClick={() => window.dispatchEvent(new CustomEvent("rearvy:send-chat-prompt", { detail: { text: "Build it" } }))}
        >
          build it
        </button>
        <span>or tell me what to move, rename, add or remove.</span>
      </div>
    </DataCardFrame>
  );
}

/** Turns a tool result (progress beat or finished deck) into what the side panel shows. */
function toPanelDeck(key: string, data: Record<string, unknown>): PanelDeck | null {
  const direction = (typeof data.direction === "string" ? data.direction : "rearvy") as PresentationDirection;
  if (data.stage === "working") {
    const slides = Array.isArray(data.slides) ? (data.slides as Array<Slide | null>) : [];
    return {
      key,
      status: "working",
      title: typeof data.title === "string" && data.title ? data.title : "Presentation",
      direction,
      templateId: null,
      templateName: typeof data.templateName === "string" ? data.templateName : null,
      motion: typeof data.motion === "string" ? (data.motion as Motion) : null,
      slides,
      message: typeof data.message === "string" ? data.message : "Writing the slides…",
      done: typeof data.done === "number" ? data.done : 0,
      total: typeof data.total === "number" ? data.total : 0,
      deck: null,
      citations: {},
      files: [],
      assumptions: [],
      edited: false,
    };
  }
  const parsed = deckSchema.safeParse(data.deck);
  if (!parsed.success) return null;
  const templateRecord = isRecord(data.template) ? data.template : null;
  const template = templateRecord && isTemplateId(templateRecord.id) ? TEMPLATES[templateRecord.id] : null;
  return {
    key,
    status: "ready",
    title: parsed.data.title,
    direction,
    templateId: template?.id ?? null,
    templateName: template?.name ?? null,
    motion: template?.motion ?? null,
    slides: parsed.data.slides,
    message: "",
    done: parsed.data.slides.length,
    total: parsed.data.slides.length,
    deck: parsed.data,
    citations: (isRecord(data.citations) ? data.citations : {}) as CitationMap,
    files: (Array.isArray(data.files) ? data.files : []) as PresentationFile[],
    assumptions: Array.isArray(data.assumptions) ? (data.assumptions as string[]) : [],
    edited: false,
  };
}

function SlideThumb({ slide, direction, title }: { slide: Slide; direction: PresentationDirection; title: string }) {
  return (
    <iframe
      title={`Preview of ${slide.title || "the first slide"}`}
      sandbox=""
      tabIndex={-1}
      srcDoc={renderSlideDocument(slide, { theme: themeFor(direction), index: 0, deckTitle: title })}
      className="pointer-events-none block aspect-video w-full border-0"
    />
  );
}

/** Shown in the chat while slides are written; the panel beside the chat fills in live. */
function WorkingView({ panel }: { panel: PanelDeck }) {
  const pct = panel.total ? Math.max(6, Math.round((panel.done / panel.total) * 100)) : 6;
  const { deck: openDeck, open } = usePresentationPanel();
  const panelOpen = open && openDeck?.key === panel.key;
  return (
    <DataCardFrame icon={PresentationIcon} title={panel.title} subtitle="Building your presentation" tone="neutral" className="max-w-xl animate-in fade-in duration-300">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="flex min-w-0 items-center gap-2 text-foreground">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
            <span className="truncate">{panel.message}</span>
          </span>
          {panel.total ? (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {panel.done}/{panel.total} slides
            </span>
          ) : null}
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/60 dark:bg-white/10" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <div className="h-full rounded-full bg-foreground/70 transition-[width] duration-500" style={{ width: `${pct}%` }} />
        </div>
      </div>
      {!panelOpen ? (
        <Button type="button" variant="outline" size="sm" onClick={() => presentationPanel.open()}>
          <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
          Watch it being written
        </Button>
      ) : null}
    </DataCardFrame>
  );
}

/** The finished deck in the chat: a cover preview and quick actions. The full viewer lives in the side panel. */
function DeckSummary({ panel }: { panel: PanelDeck }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const cover = panel.slides.find((slide): slide is Slide => Boolean(slide));
  const flagged = panel.slides.filter((slide) => slide?.review.flag).length;
  const pptx = panel.files.find((file) => file.format === "pptx");

  async function download() {
    if (!pptx) return;
    setBusy(true);
    try {
      let file: PresentationFile | null | undefined = pptx;
      const live = presentationPanel.getState().deck;
      if (live?.key === panel.key && live.edited && live.deck && user) {
        file = await exportEditedDeck({ token: await user.getIdToken(), deck: live.deck, direction: live.direction, format: "pptx", citations: live.citations, template: live.templateId });
      }
      if (!file || !saveFile(file, "download")) throw new Error("save failed");
    } catch {
      toast.error("Could not prepare that file. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <DataCardFrame
      icon={PresentationIcon}
      title={panel.title}
      subtitle={`${panel.slides.length} slides${flagged ? ` · ${flagged} to review` : ""}`}
      tone="neutral"
      className="max-w-xl animate-in fade-in zoom-in duration-300"
    >
      <button
        type="button"
        onClick={() => presentationPanel.publish(panel, { open: true })}
        aria-label={`Open ${panel.title} in the side panel`}
        className="group relative block w-full overflow-hidden rounded-[10px] border border-border/70 text-left shadow-sm transition hover:border-foreground/30 dark:border-white/10"
      >
        {cover ? <SlideThumb slide={cover} direction={panel.direction} title={panel.title} /> : <div className="aspect-video bg-muted/40" />}
        <span className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/70 to-transparent px-3 py-2 text-xs text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
          <span>Open to view, edit and present</span>
          <PanelRightOpen className="h-4 w-4" aria-hidden="true" />
        </span>
      </button>
      {flagged ? (
        <div className="flex items-start gap-2.5 rounded-[8px] border border-amber-500/25 bg-amber-500/[0.07] p-3 text-xs leading-5 text-muted-foreground">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
          <span>
            {flagged} slide{flagged === 1 ? "" : "s"} could not be fully checked against the sources. They are marked in the panel.
          </span>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => presentationPanel.publish(panel, { open: true })}>
          <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
          Open
        </Button>
        {pptx ? (
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void download()} aria-label="Download PowerPoint">
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {busy ? "Preparing…" : "PowerPoint"}
            <span className="text-[11px] opacity-60">{formatBytes(pptx.sizeBytes)}</span>
          </Button>
        ) : null}
      </div>
    </DataCardFrame>
  );
}

export function PresentationCard({ data, toolCallId }: PresentationCardProps) {
  const key = toolCallId || (typeof data.title === "string" ? data.title : "presentation");
  const sawWorking = useRef(false);
  const failed = data.ok === false;
  const panel = useMemo(() => (failed || data.stage === "outline" ? null : toPanelDeck(key, data)), [failed, data, key]);

  // Publish into the side panel. Only a card that watched the build happen opens it on its own, so reopening an
  // old chat does not throw panels open.
  useEffect(() => {
    if (!panel) return;
    if (panel.status === "working") {
      const first = !sawWorking.current;
      sawWorking.current = true;
      presentationPanel.publish(panel, { open: first ? true : undefined });
    } else if (sawWorking.current) {
      presentationPanel.publish(panel, { open: true });
    }
  }, [panel]);

  if (failed) {
    return (
      <DataCardMessage
        icon={AlertCircle}
        title="Presentation failed"
        tone="rose"
        message={typeof data.message === "string" && data.message ? data.message : "Presentation generation returned an error."}
      />
    );
  }
  if (data.stage === "outline" && Array.isArray(data.outline)) {
    return (
      <OutlineView
        title={typeof data.title === "string" ? data.title : "Presentation"}
        outline={data.outline as OutlineSection[]}
        assumptions={Array.isArray(data.assumptions) ? (data.assumptions as string[]) : []}
        citations={(isRecord(data.citations) ? data.citations : {}) as CitationMap}
      />
    );
  }
  if (!panel) return <DataCardMessage icon={AlertCircle} title="Presentation unavailable" tone="rose" message="This presentation could not be displayed." />;
  return panel.status === "working" ? <WorkingView panel={panel} /> : <DeckSummary panel={panel} />;
}
