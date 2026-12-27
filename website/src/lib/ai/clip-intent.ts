const VIDEO_URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const TRAILING_URL_PUNCTUATION = /[.,!?;:)\]}]+$/g;
const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
  "youtu.be",
]);

const EXPLICIT_CLIP_INTENT_PATTERN =
  /\b(?:clips?|cut(?:\s+this)?\s+(?:into|up)|shorts?|reels?|tiktoks?|highlights?|viral\s+moments?|vertical\s+(?:videos?|clips?)|snippets?)\b/i;

const NEUTRAL_LINK_CONTEXT_PATTERN =
  /^(?:(?:here(?:'s| is)|this(?: is)?)(?: the)?(?: a)?(?: youtube)?(?: video| link)|check this out|take a look(?: at this)?|watch this|look at this|(?:(?:the|my) )?(?:youtube )?(?:video|link)|youtube link)$/i;

export type UnspecifiedYoutubeLinkIntent = {
  sourceUrl: string;
};

export type ClipApprovalDecision = "approved" | "rejected";

export type ClipApprovalState = {
  decision: ClipApprovalDecision | null;
  sourceUrl: string | null;
  messageIndex: number;
  toolCallId: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return null;
}

function cleanYoutubeUrlCandidate(value: string) {
  return value.replace(TRAILING_URL_PUNCTUATION, "");
}

function isYoutubeVideoUrl(value: string) {
  let url: URL;

  try {
    url = new URL(value);
  } catch {
    return false;
  }

  if (url.protocol !== "https:" || !YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) {
    return false;
  }

  if (url.hostname.toLowerCase() === "youtu.be") {
    return url.pathname.split("/").filter(Boolean).length === 1;
  }

  if (url.pathname === "/watch") {
    return Boolean(url.searchParams.get("v")?.trim());
  }

  return /^\/(?:shorts|live|embed)\/[^/\s]+/i.test(url.pathname);
}

export function extractYoutubeVideoUrl(value: string) {
  const candidates = value.match(VIDEO_URL_PATTERN) ?? [];
  const validUrls = candidates
    .map(cleanYoutubeUrlCandidate)
    .filter((candidate) => isYoutubeVideoUrl(candidate));

  return validUrls.length === 1 ? validUrls[0] : null;
}

function getTextWithoutVideoUrl(value: string, sourceUrl: string) {
  const match = (value.match(VIDEO_URL_PATTERN) ?? []).find(
    (candidate) => cleanYoutubeUrlCandidate(candidate) === sourceUrl
  );

  return (match ? value.replace(match, "") : value)
    .trim()
    .replace(/[,:;.!?]+$/g, "")
    .trim()
    .replace(/\s+/g, " ");
}

export function detectUnspecifiedYoutubeLinkIntent(value: string | null | undefined) {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  const sourceUrl = extractYoutubeVideoUrl(value);
  if (!sourceUrl) {
    return null;
  }

  const surroundingText = getTextWithoutVideoUrl(value, sourceUrl);
  if (
    EXPLICIT_CLIP_INTENT_PATTERN.test(surroundingText) ||
    (surroundingText && !NEUTRAL_LINK_CONTEXT_PATTERN.test(surroundingText))
  ) {
    return null;
  }

  return { sourceUrl } satisfies UnspecifiedYoutubeLinkIntent;
}

function getToolName(part: Record<string, unknown>) {
  const toolName = firstString(part.toolName);
  if (toolName) {
    return toolName;
  }

  const type = firstString(part.type);
  return type?.startsWith("tool-") ? type.replace(/^tool-/, "") : "";
}

function resolveApprovalDecision(output: Record<string, unknown> | null) {
  if (!output) {
    return null;
  }

  const status = firstString(output.status)?.toLowerCase();
  if (status === "rejected" || status === "skipped") {
    return "rejected" as const;
  }

  if (status !== "answered") {
    return null;
  }

  const response = firstString(output.choice, output.answer)?.toLowerCase();
  if (!response) {
    return null;
  }

  if (/\b(?:clip|approve|approved|yes|start|render|go\s+ahead|proceed)\b/i.test(response)) {
    return "approved" as const;
  }

  if (
    /\b(?:not[_\s-]*now|no|reject|rejected|cancel|cancelled|later|skip|don't|do not)\b/i.test(
      response
    )
  ) {
    return "rejected" as const;
  }

  return null;
}

export function findLatestClipApprovalState(messages: unknown[]): ClipApprovalState | null {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = asRecord(messages[messageIndex]);
    if (!message || (message.role !== "assistant" && message.role !== "tool")) {
      continue;
    }

    const parts = Array.isArray(message.parts)
      ? message.parts
      : Array.isArray(message.content)
        ? message.content
        : [];

    for (let partIndex = parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = asRecord(parts[partIndex]);
      if (!part || getToolName(part) !== "askUser") {
        continue;
      }

      const input = asRecord(part.input) ?? asRecord(part.args);
      if (input?.purpose !== "clip_video_approval") {
        continue;
      }

      const requestedAction = firstString(
        input.requestedAction,
        input.sourceUrl,
        input.url
      );
      const sourceUrl = requestedAction
        ? extractYoutubeVideoUrl(requestedAction)
        : null;
      if (!sourceUrl) {
        continue;
      }

      const output = asRecord(part.output) ?? asRecord(part.result);
      return {
        decision: resolveApprovalDecision(output),
        sourceUrl,
        messageIndex,
        toolCallId: firstString(part.toolCallId),
      };
    }
  }

  return null;
}
