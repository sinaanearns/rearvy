/**
 * Splits plain text into text and web links, so a message can show its links
 * as clickable. Only http and https are ever turned into links; anything else
 * (javascript:, data:, file:) stays inert text.
 */

export type TextPart = { type: "text"; value: string } | { type: "link"; value: string };

const URL_CANDIDATE = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_PUNCTUATION = ".,;:!?'\")]}>";
const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/** Takes sentence punctuation off the end of a link, keeping a bracket the link itself opened. */
function trimTrailing(candidate: string): { url: string; rest: string } {
  let url = candidate;
  for (;;) {
    const last = url.slice(-1);
    if (!last || !TRAILING_PUNCTUATION.includes(last)) break;
    const opener = CLOSERS[last];
    if (opener && url.split(last).length - 1 <= url.split(opener).length - 1) break;
    url = url.slice(0, -1);
  }
  return { url, rest: candidate.slice(url.length) };
}

function isWebUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let cursor = 0;
  const push = (type: TextPart["type"], value: string) => {
    if (!value) return;
    const last = parts[parts.length - 1];
    if (last && last.type === type && type === "text") last.value += value;
    else parts.push({ type, value } as TextPart);
  };

  for (const match of text.matchAll(URL_CANDIDATE)) {
    const start = match.index ?? 0;
    const { url, rest } = trimTrailing(match[0]);
    push("text", text.slice(cursor, start));
    if (isWebUrl(url)) {
      push("link", url);
      push("text", rest);
    } else {
      push("text", match[0]);
    }
    cursor = start + match[0].length;
  }
  push("text", text.slice(cursor));
  return parts;
}
