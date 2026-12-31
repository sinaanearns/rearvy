/**
 * Per-request size limits of free provider tiers. Groq's free account allows
 * 8,000 tokens per minute and rejects any single request above it with a 413,
 * which wastes a round trip and, when the fallback also fails, an empty reply.
 * Knowing this before the call lets the router skip Groq for requests that
 * cannot fit.
 */

export const GROQ_FREE_REQUEST_TOKEN_LIMIT = 8_000;
/** Deferred tool schemas are about this big each (measured: 12 tools, ~9.5K tokens total). */
const TOKENS_PER_TOOL_SCHEMA = 300;
/** Conservative: JSON-heavy text tokenises closer to 3 characters per token than 4. */
const CHARS_PER_TOKEN = 3.2;
/** Keep a margin so a borderline estimate still goes elsewhere. */
const SAFETY_MARGIN = 0.9;

/** Inline images are decoded by the provider, not tokenized as base64 text. */
export function estimateMessageChars(messages: unknown[]) {
  let frames = 0;
  const serialized = JSON.stringify(messages, (_key, part) => {
    if (part?.type === "image" || (part?.type === "file" && typeof part.mediaType === "string" && part.mediaType.startsWith("image/"))) {
      frames++;
      return null;
    }
    return part;
  });
  // Reserve roughly 1,500 tokens per frame for the desktop capture sizes.
  return serialized.length + frames * 1500 * CHARS_PER_TOKEN;
}

export function estimateRequestTokens(parts: {
  systemChars: number;
  messageChars: number;
  toolCount: number;
  outputTokens?: number;
}): number {
  const text = Math.ceil((Math.max(0, parts.systemChars) + Math.max(0, parts.messageChars)) / CHARS_PER_TOKEN);
  return text + Math.max(0, parts.toolCount) * TOKENS_PER_TOOL_SCHEMA + Math.max(0, parts.outputTokens ?? 0);
}

/** False only when the provider is known to reject a request of this size. */
export function requestFitsProvider(providerId: string | null | undefined, estimatedTokens: number): boolean {
  if (providerId === "groq") return estimatedTokens <= GROQ_FREE_REQUEST_TOKEN_LIMIT * SAFETY_MARGIN;
  return true;
}
