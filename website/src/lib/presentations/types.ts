import { z } from "zod";

/**
 * A presentation is plain data: a brief, source-grounded slides, and review
 * flags. Chat, automations and workers all produce and consume this one shape,
 * and every export (PowerPoint, web page, Markdown) is rendered from it.
 */

export const SLIDE_LAYOUTS = [
  "title",
  "section",
  "bullets",
  "two-column",
  "stat",
  "quote",
  "closing",
  // Designed layouts driven by `items`: numbered agenda, 3-4 feature cards, a step-by-step flow, a row of figures.
  "agenda",
  "cards",
  "process",
  "stats",
] as const;
export type SlideLayout = (typeof SLIDE_LAYOUTS)[number];

export const PRESENTATION_GOALS = ["inform", "persuade", "report", "teach", "decide"] as const;
export type PresentationGoal = (typeof PRESENTATION_GOALS)[number];

export const PRESENTATION_DIRECTIONS = ["rearvy", "midnight", "paper"] as const;
export type PresentationDirection = (typeof PRESENTATION_DIRECTIONS)[number];

export const VISUAL_KINDS = ["none", "chart", "diagram", "photo", "icon", "table"] as const;

const text = (max: number) => z.string().trim().max(max);
const bulletList = (max: number, items: number) => z.array(text(max)).max(items);

export const slideSchema = z.object({
  layout: z.enum(SLIDE_LAYOUTS).default("bullets"),
  title: text(140).default(""),
  subtitle: text(220).default(""),
  bullets: bulletList(220, 6).default([]),
  /** agenda/cards/process: title + body. stats: title is the figure, body says what it measures. */
  items: z
    .array(z.object({ title: text(80).default(""), body: text(200).default("") }))
    .max(6)
    .default([]),
  left: z.object({ heading: text(80).default(""), bullets: bulletList(200, 5).default([]) }).default({ heading: "", bullets: [] }),
  right: z.object({ heading: text(80).default(""), bullets: bulletList(200, 5).default([]) }).default({ heading: "", bullets: [] }),
  stat: z.object({ value: text(24).default(""), label: text(200).default("") }).default({ value: "", label: "" }),
  quote: z.object({ text: text(400).default(""), attribution: text(120).default("") }).default({ text: "", attribution: "" }),
  notes: z.string().trim().max(4000).default(""),
  visual: z
    .object({ kind: z.enum(VISUAL_KINDS).default("none"), suggestion: text(200).default("") })
    .default({ kind: "none", suggestion: "" }),
  /** Ids of the source passages that support this slide, e.g. "s1#3". */
  sourceRefs: z.array(z.string().max(40)).max(12).default([]),
  review: z.object({ flag: z.boolean().default(false), reason: text(240).default("") }).default({ flag: false, reason: "" }),
});
export type Slide = z.infer<typeof slideSchema>;

export const deckSchema = z.object({
  title: text(140),
  slides: z.array(slideSchema).min(1).max(40),
  assumptions: z.array(text(240)).max(8).default([]),
});
export type Deck = z.infer<typeof deckSchema>;

export type PresentationBrief = {
  topic: string;
  /** Extra detail the owner wrote. Counts as a source the owner authored. */
  details?: string;
  audience?: string;
  goal?: PresentationGoal;
  tone?: string;
  language?: string;
  /** Total slides including title and closing. */
  slideCount?: number;
  direction?: PresentationDirection;
  /** A template id (see templates.ts). Omit to let Rearvy choose from the request. */
  template?: string;
};

export type PresentationSource = { name: string; text: string };

export type OutlineSection = {
  title: string;
  purpose: string;
  keyPoints: string[];
  sourceRefs: string[];
};

export const outlineSchema = z.object({
  sections: z
    .array(
      z.object({
        title: text(120),
        purpose: text(200).default(""),
        keyPoints: bulletList(220, 6).default([]),
        sourceRefs: z.array(z.string().max(40)).max(12).default([]),
      })
    )
    .min(1)
    .max(30),
  assumptions: z.array(text(240)).max(8).default([]),
});
export type Outline = z.infer<typeof outlineSchema>;

export type PresentationFormat = "pptx" | "html" | "markdown";
export const PRESENTATION_FORMATS: readonly PresentationFormat[] = ["pptx", "html", "markdown"];

export type PresentationFile = {
  format: PresentationFormat;
  label: string;
  fileName: string;
  mimeType: string;
  base64: string;
  sizeBytes: number;
};
