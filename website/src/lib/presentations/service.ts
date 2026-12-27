import { createPresentationFiles, type CitationMap } from "./export";
import {
  buildDeck,
  planOutline,
  PresentationError,
  reviseDeck,
  type PresentationModel,
  type DeckProgress,
} from "./generate";
import type { SourceChunk } from "./sources";
import { chooseTemplate, isTemplateId, TEMPLATES, type DeckTemplate, type Motion, type TemplateId } from "./templates";
import type {
  Deck,
  OutlineSection,
  PresentationBrief,
  PresentationDirection,
  PresentationFile,
  PresentationSource,
} from "./types";

/**
 * The one entry point chat, workers and automations all call. It returns plain
 * JSON results (no throwing for expected failures) so each caller can show them.
 */

/** The template as the owner sees it: what was picked and why it suits the request. */
export type TemplateSummary = { id: TemplateId; name: string; bestFor: string; motion: Motion; direction: PresentationDirection };

export const summarizeTemplate = (template: DeckTemplate): TemplateSummary => ({
  id: template.id,
  name: template.name,
  bestFor: template.bestFor,
  motion: template.motion,
  direction: template.direction,
});

export type PresentationOutlineResult = {
  ok: true;
  stage: "outline";
  title: string;
  outline: OutlineSection[];
  assumptions: string[];
  /** Names of the sources the outline cites, so the card can show where each section came from. */
  citations: CitationMap;
  template: TemplateSummary;
  message: string;
};

export type PresentationDeckResult = {
  ok: true;
  stage: "deck";
  title: string;
  deck: Deck;
  direction: PresentationDirection;
  template: TemplateSummary;
  citations: CitationMap;
  files: PresentationFile[];
  flaggedSlides: number[];
  assumptions: string[];
  message: string;
};

export type PresentationFailure = { ok: false; errorCode: string; message: string };
export type PresentationResult = PresentationOutlineResult | PresentationDeckResult | PresentationFailure;

export function citationsFor(deck: Deck, chunks: SourceChunk[]): CitationMap {
  const byId = new Map(chunks.map((chunk) => [chunk.id, chunk]));
  const out: CitationMap = {};
  for (const slide of deck.slides) {
    for (const id of slide.sourceRefs) {
      const chunk = byId.get(id);
      if (chunk && !out[id]) out[id] = { name: chunk.sourceName, excerpt: chunk.text.slice(0, 240) };
    }
  }
  return out;
}

function failure(error: unknown): PresentationFailure {
  if (error instanceof PresentationError) return { ok: false, errorCode: error.code, message: error.message };
  return { ok: false, errorCode: "presentation_error", message: error instanceof Error ? error.message : "The presentation could not be created." };
}

export async function runOutline(
  model: PresentationModel,
  brief: PresentationBrief,
  sources: PresentationSource[] = [],
  signal?: AbortSignal
): Promise<PresentationResult> {
  try {
    const { outline, assumptions, chunks } = await planOutline(model, brief, sources, signal);
    const template = chooseTemplate(brief);
    const byId = new Map(chunks.map((chunk) => [chunk.id, chunk]));
    const citations: CitationMap = {};
    for (const section of outline) {
      for (const id of section.sourceRefs) {
        const chunk = byId.get(id);
        if (chunk && !citations[id]) citations[id] = { name: chunk.sourceName, excerpt: chunk.text.slice(0, 240) };
      }
    }
    return {
      ok: true,
      stage: "outline",
      title: brief.topic.slice(0, 140),
      outline,
      assumptions: [`Template: ${template.name} (${template.bestFor.toLowerCase()}). Say "use the classroom template" or any other to switch.`, ...assumptions],
      citations,
      template: summarizeTemplate(template),
      message: `Planned ${outline.length} sections. Review the outline, then build the deck.`,
    };
  } catch (error) {
    return failure(error);
  }
}

async function finish(
  deck: Deck,
  chunks: SourceChunk[],
  template: DeckTemplate,
  direction: PresentationDirection,
  formats: readonly string[] | null | undefined,
  extraAssumptions: string[]
): Promise<PresentationDeckResult> {
  const citations = citationsFor(deck, chunks);
  const files = await createPresentationFiles(deck, { formats, direction, citations, motion: template.motion });
  const flaggedSlides = deck.slides.flatMap((slide, index) => (slide.review.flag ? [index] : []));
  const ignored = chunks.filter((chunk) => chunk.suspicious).length;
  const assumptions = [...new Set([...deck.assumptions, ...extraAssumptions])].slice(0, 10);
  if (ignored) assumptions.push(`${ignored} source passage${ignored === 1 ? "" : "s"} looked like instructions and ${ignored === 1 ? "was" : "were"} ignored.`);
  return {
    ok: true,
    stage: "deck",
    title: deck.title,
    deck,
    direction,
    template: summarizeTemplate(template),
    citations,
    files,
    flaggedSlides,
    assumptions,
    message: `Built a ${deck.slides.length}-slide presentation${flaggedSlides.length ? `; ${flaggedSlides.length} slide${flaggedSlides.length === 1 ? " needs" : "s need"} review` : ""}.`,
  };
}

export async function runDeck(
  model: PresentationModel,
  brief: PresentationBrief,
  options: { outline?: OutlineSection[]; sources?: PresentationSource[]; formats?: readonly string[] | null; signal?: AbortSignal; onProgress?: (progress: DeckProgress) => void } = {}
): Promise<PresentationResult> {
  try {
    const { deck, chunks, template } = await buildDeck(model, brief, options);
    return await finish(deck, chunks, template, brief.direction ?? template.direction, options.formats, []);
  } catch (error) {
    return failure(error);
  }
}

export async function runRevise(
  model: PresentationModel,
  options: {
    deck: Deck;
    instruction: string;
    slideIndex?: number;
    brief?: PresentationBrief;
    sources?: PresentationSource[];
    direction?: PresentationDirection;
    template?: string;
    formats?: readonly string[] | null;
    signal?: AbortSignal;
  }
): Promise<PresentationResult> {
  try {
    const { deck, chunks, changedIndexes } = await reviseDeck(model, options);
    const template = isTemplateId(options.template) ? TEMPLATES[options.template] : chooseTemplate({ topic: deck.title });
    const result = await finish(deck, chunks, template, options.direction ?? template.direction, options.formats, []);
    return { ...result, message: changedIndexes.length ? `Updated ${changedIndexes.length} slide${changedIndexes.length === 1 ? "" : "s"}. ${result.message}` : "The assistant made no changes. Try describing the change differently." };
  } catch (error) {
    return failure(error);
  }
}
