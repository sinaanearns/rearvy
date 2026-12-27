/**
 * "Has the AI's answer come yet?": Maria looks at the screen for another AI's chat (ChatGPT, Claude, Gemini and so
 * on), says whether it has finished, and if it is still working she keeps an eye on it and shows "finished" in the
 * notch bar when the answer arrives. The check reads one screenshot at a time and never types or clicks.
 */

const AI_NAMES = String.raw`(?:ai|a\.i\.|chat ?gpt|claude|gemini|grok|copilot|perplexity|deepseek|the (?:bot|assistant|model)|that (?:one|chat))`;
const DONE_WORDS = String.raw`(?:done|finish(?:es|ed|ing)?|ready|come|came|coming|complet(?:e|es|ed)|arriv(?:e|es|ed)|respond(?:s|ed)?|repl(?:y|ies|ied)|answer(?:s|ed)?|output(?:s|ted)?|generat(?:es|ed|ing))`;

const ASK_PATTERNS = [
  // "has the AI answered yet", "is the AI answer ready", "did chatgpt finish"
  new RegExp(String.raw`\b(?:has|have|is|did|does|was)\b.{0,40}\b${AI_NAMES}\b.{0,40}\b${DONE_WORDS}\b`, "i"),
  // "tell me when chatgpt is done", "let me know if the AI answer has come", "notify me when claude finishes"
  new RegExp(String.raw`\b(?:tell|let|notify|alert|ping|show|watch|wait|check|keep an eye)\b.{0,50}\b(?:when|if|whether|until|for)\b.{0,50}\b${AI_NAMES}\b.{0,40}\b${DONE_WORDS}\b`, "i"),
  new RegExp(String.raw`\b${AI_NAMES}\b.{0,40}\b(?:answer|response|output|reply)\b.{0,30}\b(?:come|came|ready|done|finished|arrived)\b`, "i"),
];

export function isAiAnswerWatchRequest(spoken: string): boolean {
  const text = spoken.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!text || text.length > 200) return false;
  return ASK_PATTERNS.some((pattern) => pattern.test(text));
}

export const AI_WATCH_QUESTION = [
  "Look at the screen for an AI assistant chat (ChatGPT, Claude, Gemini, Grok, Copilot, Perplexity or similar).",
  "Is it still generating its answer (a stop button, a typing or thinking indicator, text still streaming in) or has it finished (the answer is complete and copy, regenerate or send controls are showing)?",
  "Start your reply with exactly one word: FINISHED, WORKING or NONE (no AI chat is visible).",
  "Then name the assistant and, if it finished, summarise its answer in one short sentence. Describe only what is visible.",
].join(" ");

export type AiWatchVerdict = { state: "finished" | "working" | "none"; agent: string; detail: string };

const KNOWN = ["ChatGPT", "Claude", "Gemini", "Grok", "Copilot", "Perplexity", "DeepSeek"];

/** Reads the one-word verdict and the assistant's name out of the vision reply. Unclear replies count as "none". */
export function parseAiWatchVerdict(reply: string): AiWatchVerdict {
  const text = reply.replace(/\s+/g, " ").trim();
  const head = text.match(/^\W*(FINISHED|WORKING|NONE)\b/i)?.[1]?.toLowerCase();
  const state = head === "finished" ? "finished" : head === "working" ? "working" : "none";
  const agent = KNOWN.find((name) => new RegExp(`\\b${name}\\b`, "i").test(text)) ?? "The AI";
  const detail = text.replace(/^\W*(FINISHED|WORKING|NONE)\b[\s:.,-]*/i, "").slice(0, 200);
  return { state, agent, detail };
}

export const AI_WATCH_INTERVAL_MS = 30_000;
export const AI_WATCH_MAX_CHECKS = 20;
