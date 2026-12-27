import type { SourceChunk } from "./sources";
import { deckSchema, slideSchema, type Deck, type Slide } from "./types";

/**
 * Deterministic check applied to every deck, whichever model wrote it. It never
 * rewrites content; it only flags what cannot be traced to a source so a person
 * decides. Invalid source references are dropped.
 */

const digitsOf = (value: string) => value.replace(/[^0-9.%$]/g, "");

function hasContent(slide: Slide): boolean {
  return Boolean(
    slide.bullets.length || slide.items.length || slide.left.bullets.length || slide.right.bullets.length || slide.stat.value || slide.quote.text
  );
}

export function verifySlideGrounding(slide: Slide, chunks: SourceChunk[]): Slide {
  const byId = new Map(chunks.map((chunk) => [chunk.id, chunk]));
  const refs = slide.sourceRefs.filter((id) => byId.has(id) && !byId.get(id)?.suspicious);
  const cited = refs.map((id) => byId.get(id)?.text ?? "").join("\n").toLowerCase();
  const reasons: string[] = [];
  // Title, section and agenda slides only restate the structure of the deck, so they need no source.
  const contentSlide = !["title", "section", "agenda"].includes(slide.layout);

  if (slide.review.flag) reasons.push(slide.review.reason || "Flagged for review.");
  if (contentSlide && hasContent(slide)) {
    if (!chunks.length) reasons.push("No sources were provided. Verify every claim before sharing.");
    else if (!refs.length && slide.layout !== "closing") reasons.push("No source reference for this slide.");
  }
  if (contentSlide && !hasContent(slide)) reasons.push("This slide has no content yet.");
  if (slide.layout === "stat" && slide.stat.value) {
    if (!cited || !digitsOf(cited).includes(digitsOf(slide.stat.value))) {
      reasons.push(`The figure "${slide.stat.value}" was not found in the cited source.`);
    }
  }
  if (slide.layout === "stats") {
    for (const item of slide.items) {
      if (/[0-9]/.test(item.title) && (!cited || !digitsOf(cited).includes(digitsOf(item.title)))) {
        reasons.push(`The figure "${item.title}" was not found in the cited source.`);
      }
    }
  }
  if (slide.layout === "quote" && slide.quote.text) {
    const quoted = slide.quote.text.toLowerCase().replace(/^["“]|["”]$/g, "");
    if (!cited || !cited.includes(quoted)) reasons.push("This quotation was not found verbatim in a cited source.");
  }

  const reason = [...new Set(reasons)].join(" ").slice(0, 240);
  return { ...slide, sourceRefs: refs, review: reason ? { flag: true, reason } : { flag: false, reason: "" } };
}

export function verifyDeckGrounding(deck: Deck, chunks: SourceChunk[]): Deck {
  return { ...deck, slides: deck.slides.map((slide) => verifySlideGrounding(slide, chunks)) };
}

/** Coerces untrusted model output into a valid deck (never throws on soft problems). */
export function coerceDeck(raw: unknown, fallbackTitle: string): Deck | null {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const slides = Array.isArray(record.slides)
    ? record.slides.flatMap((slide) => {
        const parsed = slideSchema.safeParse(slide);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
  if (!slides.length) return null;
  const parsed = deckSchema.safeParse({
    title: typeof record.title === "string" && record.title.trim() ? record.title : fallbackTitle,
    slides: slides.slice(0, 40),
    assumptions: Array.isArray(record.assumptions) ? record.assumptions.filter((a) => typeof a === "string").slice(0, 8) : [],
  });
  return parsed.success ? parsed.data : null;
}
