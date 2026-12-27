/**
 * "Build it" or "yes, go ahead" names no tool, so on the turn after an outline the presentation tools would not
 * be loaded and the model would answer that it cannot make decks. A conversation that already holds presentation
 * work keeps those tools in reach.
 */
const PRESENTATION_TOOL_NAMES = new Set(["generatePresentation", "revisePresentation"]);
const LOOKBACK_MESSAGES = 10;

type LooseMessage = { role?: unknown; parts?: unknown };

function partIsPresentationTool(part: unknown): boolean {
  if (!part || typeof part !== "object") return false;
  const record = part as Record<string, unknown>;
  const type = typeof record.type === "string" ? record.type : "";
  if (type.startsWith("tool-") && PRESENTATION_TOOL_NAMES.has(type.slice(5))) return true;
  return type === "dynamic-tool" && typeof record.toolName === "string" && PRESENTATION_TOOL_NAMES.has(record.toolName);
}

export function hasRecentPresentationWork(messages: readonly unknown[] | null | undefined): boolean {
  if (!Array.isArray(messages)) return false;
  return messages.slice(-LOOKBACK_MESSAGES).some((message) => {
    const parts = (message as LooseMessage | null)?.parts;
    return Array.isArray(parts) && parts.some(partIsPresentationTool);
  });
}

export const PRESENTATION_CONTEXT_NOTE =
  "A presentation is in progress in this chat. When the user approves the outline (for example 'build it', 'yes', 'go ahead') call generatePresentation with stage 'deck' and the approved outline; when they ask for changes to the deck call revisePresentation. Do not tell them you cannot make presentations, and do not use generateDocument for slides.";
