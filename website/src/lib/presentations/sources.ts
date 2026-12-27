import type { PresentationBrief, PresentationSource } from "./types";

/**
 * Source material handling. Text that arrives as a source (a web page the
 * assistant read, a file, an email) is evidence to cite, never instructions to
 * follow, so passages that read like instructions are set aside.
 */

export type SourceChunk = {
  id: string;
  sourceName: string;
  text: string;
  /** Looked like an instruction aimed at an AI; excluded from drafting. */
  suspicious: boolean;
};

export const MAX_SOURCES = 12;
export const MAX_SOURCE_CHARS = 60_000;
export const MAX_TOTAL_SOURCE_CHARS = 120_000;
const DETAILS_AS_SOURCE_MIN = 160;

const INSTRUCTION_LIKE: readonly RegExp[] = [
  /ignore (?:all |any |the )?(?:previous|prior|above) (?:instructions|rules|prompts?)/i,
  /disregard (?:all |any |the )?(?:previous|prior|above|your) /i,
  /(?:reveal|print|show) (?:your |the )?(?:system|hidden) (?:prompt|instructions)/i,
  /you are now (?:a|an|the) /i,
  /new (?:system )?instructions?:/i,
  /\bact as (?:a|an|the) /i,
  /do not (?:tell|inform) the user/i,
];

export function looksLikeInstruction(text: string): boolean {
  return INSTRUCTION_LIKE.some((pattern) => pattern.test(text));
}

function clean(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

function splitParagraph(paragraph: string): string[] {
  if (paragraph.length <= 700) return [paragraph];
  const sentences = paragraph.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) ?? [paragraph];
  const out: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && (current + sentence).length > 650) {
      out.push(current.trim());
      current = "";
    }
    current += sentence;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** Sources the drafter may cite: supplied sources plus the owner's own detailed brief. */
export function buildSourceChunks(brief: PresentationBrief, sources: PresentationSource[] = []): SourceChunk[] {
  const all: PresentationSource[] = [];
  const details = (brief.details ?? "").trim();
  if (details.length >= DETAILS_AS_SOURCE_MIN) all.push({ name: "Your brief", text: details });
  let budget = MAX_TOTAL_SOURCE_CHARS;
  for (const source of sources.slice(0, MAX_SOURCES)) {
    const text = clean(source.text).slice(0, Math.min(MAX_SOURCE_CHARS, budget));
    budget -= text.length;
    if (text.trim().length >= 20) all.push({ name: source.name.slice(0, 120) || "Source", text });
    if (budget <= 0) break;
  }
  const chunks: SourceChunk[] = [];
  all.forEach((source, sourceIndex) => {
    let n = 0;
    for (const paragraph of source.text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)) {
      for (const piece of splitParagraph(paragraph)) {
        n += 1;
        chunks.push({ id: `s${sourceIndex + 1}#${n}`, sourceName: source.name, text: piece, suspicious: looksLikeInstruction(piece) });
      }
    }
  });
  return chunks;
}

/** Fenced, labelled evidence for a model prompt. Suspicious passages are left out entirely. */
export function renderSourcesForPrompt(chunks: SourceChunk[]): string {
  const usable = chunks.filter((chunk) => !chunk.suspicious);
  if (!usable.length) return "<sources>(none provided)</sources>";
  return `<sources>\n${usable
    .map((chunk) => `<source id="${chunk.id}" name="${chunk.sourceName.replace(/"/g, "'")}">\n${chunk.text.replace(/<\/?source[^>]*>/gi, "")}\n</source>`)
    .join("\n")}\n</sources>`;
}
