import { retrieveRearvyKnowledge, type RearvyMatch } from "@/lib/rearvy-knowledge";

/**
 * The three layers an answer is built from, in order of authority:
 *
 *   1. The company:      its current facts (already in the prompt) and its own documents, labelled [B1], [B2]...
 *   2. Rearvy:           the shared product knowledge, labelled [R1], [R2]...
 *   3. The model:        general knowledge, used for everything the first two do not cover.
 *
 * The company is the authority on the company; Rearvy is the authority on how Rearvy itself works. Both beat the
 * model's general knowledge. The assembled block is bounded so a long document cannot crowd out the conversation
 * or push a small model past its request limit.
 */

export type BusinessPassage = { id: string; documentId: string; text: string };

export type AssembledKnowledge = {
  /** The text to put in the prompt. Empty when there is nothing to add. */
  block: string;
  business: Array<BusinessPassage & { label: string }>;
  rearvy: Array<{ id: string; title: string; label: string }>;
};

export const KNOWLEDGE_BUDGET = {
  /** Characters kept from one passage. */
  perPassage: 600,
  /** The whole block, labels included. Roughly 1,100 tokens. */
  total: 3_800,
  /** Always kept free for Rearvy knowledge when it is relevant, so long company documents cannot push it out. */
  rearvyReserve: 900,
  maxBusiness: 5,
  maxRearvy: 3,
} as const;

export const SOURCE_RULES =
  "HOW TO USE THESE SOURCES: Company facts and [B] passages are the authority on this company. [R] passages are the authority on how Rearvy itself works, what it can do and its terms. If a company source and a [R] source disagree about the company, trust the company source; if they disagree about Rearvy, trust the [R] source. Both beat your general knowledge. When you use a passage, cite its label, for example [B1] or [R2]. If none of them covers the question, say so rather than guessing.";

/** Cuts at a word boundary so a passage never ends mid-word. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export function assembleKnowledge(input: {
  query: string | null | undefined;
  business?: readonly BusinessPassage[];
  /** Tests inject the Rearvy matches. */
  rearvyMatches?: readonly RearvyMatch[];
  budget?: Partial<typeof KNOWLEDGE_BUDGET>;
}): AssembledKnowledge {
  const budget = { ...KNOWLEDGE_BUDGET, ...input.budget };
  const rearvyMatches = (input.rearvyMatches ?? (input.query ? retrieveRearvyKnowledge(input.query, budget.maxRearvy) : [])).slice(0, budget.maxRearvy);

  const lines: string[] = [];
  const business: AssembledKnowledge["business"] = [];
  const rearvy: AssembledKnowledge["rearvy"] = [];
  const header = SOURCE_RULES.length + 40;
  let used = header;
  // The company first, but never at the cost of the room reserved for Rearvy's own answer.
  const businessRoom = rearvyMatches.length > 0 ? budget.total - budget.rearvyReserve : budget.total;

  for (const passage of (input.business ?? []).slice(0, budget.maxBusiness)) {
    const label = `B${business.length + 1}`;
    const line = `[${label}] ${clip(passage.text, budget.perPassage)}`;
    if (used + line.length + 1 > businessRoom) break;
    lines.push(line);
    used += line.length + 1;
    business.push({ ...passage, label });
  }
  for (const match of rearvyMatches) {
    const label = `R${rearvy.length + 1}`;
    const line = `[${label}] (${match.title}) ${clip(match.text, budget.perPassage)}`;
    if (used + line.length + 1 > budget.total) break;
    lines.push(line);
    used += line.length + 1;
    rearvy.push({ id: match.id, title: match.title, label });
  }
  if (lines.length === 0) return { block: "", business, rearvy };

  const sections = [
    business.length ? "COMPANY PASSAGES (from this company's own documents):" : "",
    ...lines.filter((line) => line.startsWith("[B")),
    rearvy.length ? "REARVY PRODUCT KNOWLEDGE (shared, the same for every company):" : "",
    ...lines.filter((line) => line.startsWith("[R")),
    SOURCE_RULES,
  ].filter(Boolean);
  return { block: sections.join("\n"), business, rearvy };
}
