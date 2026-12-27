import type { PresentationBrief, PresentationDirection, PresentationGoal } from "./types";

/**
 * Rearvy's own deck templates. A template is a complete point of view for one kind of deck: which look it uses,
 * which slide layouts it leans on, how slides move, and how the writing should sound. Rearvy picks one from the
 * request (or the owner names one), so a board update, an investor pitch and a training session do not come out
 * looking and reading the same.
 *
 * These are original designs. They cover the same kinds of decks that template marketplaces sell, but nothing here
 * is copied from, or depends on, any third-party template.
 */

export const TEMPLATE_IDS = ["boardroom", "pitch", "story", "classroom", "launch", "report"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

/** How slides come in. `morph` eases the decoration between slides the way PowerPoint's Morph transition feels. */
export const MOTIONS = ["fade", "rise", "zoom", "slide", "morph"] as const;
export type Motion = (typeof MOTIONS)[number];

export type DeckTemplate = {
  id: TemplateId;
  name: string;
  /** One line shown to the owner. */
  bestFor: string;
  direction: PresentationDirection;
  motion: Motion;
  /** Layouts to rotate through for body slides, given how many points a section has. */
  layouts: { many: readonly string[]; few: readonly string[] };
  /** Goals this template suits when nothing more specific is said. */
  goals: readonly PresentationGoal[];
  /** Words in the topic or audience that point to this template. */
  keywords: RegExp;
  /** Added to the writing instructions for every slide. */
  voice: string;
};

export const TEMPLATES: Record<TemplateId, DeckTemplate> = {
  boardroom: {
    id: "boardroom",
    name: "Boardroom",
    bestFor: "Leadership, board and executive briefings",
    direction: "rearvy",
    motion: "fade",
    layouts: { many: ["cards", "bullets", "process"], few: ["bullets", "cards", "two-column"] },
    goals: ["decide", "inform"],
    keywords: /\b(board|executive|leadership|c-?suite|steering|stakeholders?|governance|strategy|strategic|budget|approval)\b/i,
    voice: "Calm and precise. Lead each slide with the conclusion, then the evidence. No hype, no filler.",
  },
  pitch: {
    id: "pitch",
    name: "Pitch",
    bestFor: "Investor, sales and partner pitches",
    direction: "midnight",
    motion: "rise",
    layouts: { many: ["stats", "cards", "process"], few: ["stat", "bullets", "cards"] },
    goals: ["persuade"],
    keywords: /\b(investors?|pitch|fundrais\w*|seed|series [a-c]|venture|sales?|prospects?|clients?|customers?|proposal|partner(ship)?s?)\b/i,
    voice: "Confident and punchy. Open on the problem, make the numbers big, and end on a clear ask. Short sentences.",
  },
  story: {
    id: "story",
    name: "Story",
    bestFor: "Narrative talks, keynotes and brand stories",
    direction: "paper",
    motion: "morph",
    layouts: { many: ["bullets", "cards", "two-column"], few: ["quote", "bullets", "stat"] },
    goals: ["inform"],
    keywords: /\b(story|keynote|journey|history|vision|mission|brand|culture|talk|narrative|manifesto)\b/i,
    voice: "Human and vivid. Each slide moves the story forward with one idea; let a slide breathe rather than fill it.",
  },
  classroom: {
    id: "classroom",
    name: "Classroom",
    bestFor: "Training, onboarding and teaching",
    direction: "paper",
    motion: "slide",
    layouts: { many: ["process", "cards", "bullets"], few: ["bullets", "process", "two-column"] },
    goals: ["teach"],
    keywords: /\b(training|onboarding|lesson|course|workshop|students?|learners?|teach\w*|tutorial|how to|guide|curriculum|new hires?)\b/i,
    voice: "Clear and encouraging. Explain in order, one idea per slide, with steps and plain examples.",
  },
  launch: {
    id: "launch",
    name: "Launch",
    bestFor: "Product launches, feature announcements and demos",
    direction: "midnight",
    motion: "zoom",
    layouts: { many: ["cards", "stats", "process"], few: ["cards", "stat", "bullets"] },
    goals: ["inform", "persuade"],
    keywords: /\b(launch\w*|release|announce\w*|new feature|product|roadmap|demo|beta|rollout|go-?to-?market)\b/i,
    voice: "Energetic and concrete. Say what is new, why it matters, and how to start. Show, do not describe.",
  },
  report: {
    id: "report",
    name: "Report",
    bestFor: "Progress, results and quarterly reviews",
    direction: "rearvy",
    motion: "rise",
    layouts: { many: ["stats", "cards", "two-column"], few: ["stats", "bullets", "two-column"] },
    goals: ["report"],
    keywords: /\b(report|quarter\w*|q[1-4]|monthly|weekly|results|kpis?|metrics|performance|progress|review|update|retrospective|annual)\b/i,
    voice: "Factual and structured. Numbers first, then what changed and why, then what is next.",
  },
};

export function isTemplateId(value: unknown): value is TemplateId {
  return typeof value === "string" && (TEMPLATE_IDS as readonly string[]).includes(value);
}

/**
 * The template for a request. An explicit choice wins; otherwise the words in the topic and audience decide, and
 * the goal breaks ties, so "Q3 results for the board" reads as a report and "investor update" as a pitch.
 */
export function chooseTemplate(brief: Pick<PresentationBrief, "topic" | "audience" | "goal" | "details" | "template">): DeckTemplate {
  if (isTemplateId(brief.template)) return TEMPLATES[brief.template];
  // What the deck is about counts double: "a launch for customers" is a launch, not a sales pitch.
  const count = (text: string, source: string) => (text.match(new RegExp(source, "gi")) ?? []).length;
  let best: { template: DeckTemplate; score: number } | null = null;
  for (const template of Object.values(TEMPLATES)) {
    const hits = count(brief.topic, template.keywords.source) * 2 + count(brief.audience ?? "", template.keywords.source) + count((brief.details ?? "").slice(0, 400), template.keywords.source) * 0.5;
    const goalBonus = brief.goal && template.goals.includes(brief.goal) ? 0.5 : 0;
    if (hits > 0 && (!best || hits + goalBonus > best.score)) best = { template, score: hits + goalBonus };
  }
  if (best) return best.template;
  const byGoal = Object.values(TEMPLATES).find((template) => brief.goal && template.goals.includes(brief.goal));
  return byGoal ?? TEMPLATES.boardroom;
}

export function templateCatalog(): string {
  return Object.values(TEMPLATES)
    .map((template) => `${template.id} (${template.bestFor})`)
    .join("; ");
}
