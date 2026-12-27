import { buildRearvyKnowledge, type RearvyKnowledge } from "./knowledge-source";

/**
 * Rearvy's own knowledge as a searchable index: what Rearvy is, how it works, its features, common questions and
 * documented changes. It is the SHARED layer: the same for every company, and by construction free of customer
 * data. It is built only from the public product documentation in this repository (no listings, no database),
 * so it costs no database reads, and updating it means editing that documentation and deploying.
 */

export type RearvyChunk = {
  /** Stable source id used in citations, for example rearvy://feature/apps-and-integrations. */
  id: string;
  title: string;
  text: string;
};

function chunksFrom(knowledge: RearvyKnowledge): RearvyChunk[] {
  const chunks: RearvyChunk[] = [];
  const bullets = (lines: readonly string[]) => lines.map((line) => `- ${line}`).join("\n");
  chunks.push({ id: "rearvy://about/what-it-is", title: "What Rearvy is", text: bullets(knowledge.whatItIs) });
  chunks.push({ id: "rearvy://about/plans-and-availability", title: "Rearvy plans and availability", text: bullets(knowledge.workspaceTerms) });
  chunks.push({
    id: "rearvy://guide/getting-started",
    title: "Getting started with Rearvy",
    text: knowledge.productGuide.gettingStarted.map((step, index) => `${index + 1}. ${step.title}: ${step.detail}`).join("\n"),
  });
  for (const feature of knowledge.productGuide.features) {
    chunks.push({
      id: `rearvy://feature/${feature.id}`,
      title: feature.title,
      text: [feature.summary, feature.steps.map((step, index) => `${index + 1}. ${step}`).join(" "), `Example: ${feature.example}`, `Availability: ${feature.availability}`].join(" "),
    });
  }
  knowledge.productGuide.questions.forEach((faq, index) => {
    chunks.push({ id: `rearvy://faq/${index + 1}`, title: faq.question, text: faq.answer });
  });
  for (const update of knowledge.updates) {
    chunks.push({ id: `rearvy://update/${update.id}`, title: `${update.date}: ${update.title}`, text: `${update.summary} ${update.changes.join(" ")}` });
  }
  chunks.push({
    id: "rearvy://about/how-a-request-flows",
    title: "How a request reaches a business",
    text: knowledge.howARequestFlows.map((step, index) => `${index + 1}. ${step.title}: ${step.detail}`).join("\n"),
  });
  chunks.push({ id: "rearvy://about/commercial-terms", title: "What a business can charge", text: bullets(knowledge.commercialTerms) });
  return chunks;
}

let cached: RearvyChunk[] | null = null;

/** The index, built once per process. No listings and no database: `businesses` is always empty here. */
export function rearvyIndex(): RearvyChunk[] {
  cached ??= chunksFrom(buildRearvyKnowledge("https://www.rearvy.com", [], "static"));
  return cached;
}

const STOPWORDS = new Set([
  "the", "and", "for", "are", "with", "that", "this", "from", "your", "you", "can", "how", "what", "does", "will", "have", "has",
  "not", "but", "any", "all", "our", "was", "were", "its", "into", "about", "when", "which", "who", "why", "where", "use", "using",
  "get", "make", "need", "want", "please", "tell", "show", "give", "help", "could", "would", "should", "than", "then", "them", "they",
  "rearvy", "business", "company", "things", "thing", "customers", "customer",
]);

/** Plain word forms, so "approvals" matches "approval" and "cost" matches "pricing". */
const SYNONYMS: Record<string, string> = {
  cost: "price", pricing: "price", pay: "price", paid: "price", fee: "price", charge: "price", subscription: "price", free: "price",
  plan: "price", tier: "price", inbox: "email", mail: "email", sign: "login", signin: "login", password: "login", account: "login",
  agent: "worker", assistant: "worker", employee: "worker", remember: "memory", recall: "memory", forget: "memory",
};

export function stem(word: string): string {
  let out = word.toLowerCase();
  if (out.length > 4 && out.endsWith("ies")) out = `${out.slice(0, -3)}y`;
  else if (out.length > 5 && out.endsWith("ing")) out = out.slice(0, -3);
  else if (out.length > 5 && out.endsWith("ed")) out = out.slice(0, -2);
  else if (out.length > 3 && out.endsWith("s") && !out.endsWith("ss")) out = out.slice(0, -1);
  return SYNONYMS[out] ?? out;
}

export function significantWords(text: string): string[] {
  return [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((word) => !STOPWORDS.has(word)).map(stem))];
}

export type RearvyMatch = RearvyChunk & { score: number };

/**
 * The chunks that answer a question about Rearvy. A question that is not about Rearvy returns nothing, so it
 * costs no tokens: a chunk needs two meaningful words in common, or one that appears in its title.
 */
export function retrieveRearvyKnowledge(query: string, limit = 3, index: readonly RearvyChunk[] = rearvyIndex()): RearvyMatch[] {
  const words = significantWords(query);
  if (words.length === 0) return [];
  const matches: RearvyMatch[] = [];
  for (const chunk of index) {
    const title = new Set(significantWords(chunk.title));
    const body = new Set(significantWords(chunk.text));
    let shared = 0;
    let inTitle = 0;
    for (const word of words) {
      if (title.has(word)) inTitle += 1;
      if (body.has(word) || title.has(word)) shared += 1;
    }
    if (shared >= 2 || inTitle >= 1) matches.push({ ...chunk, score: shared + inTitle * 2 });
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, Math.min(Math.max(limit, 1), 5));
}
