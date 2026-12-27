/** Marker returned by the `lookAtScreen` tool; every chat surface reacts to it. */
export const SCREEN_REQUEST_TYPE = "screen-request" as const;

type LooseMessage = { role?: string; parts?: readonly unknown[] };

/** True when a message's tool parts contain a finished look-at-screen request. */
export function replyRequestsScreen(parts: readonly unknown[] | undefined): boolean {
  return (parts ?? []).some((part) => {
    if (!part || typeof part !== "object" || !("output" in part)) return false;
    const output = (part as { output?: unknown }).output;
    return Boolean(output && typeof output === "object" && (output as { type?: unknown }).type === SCREEN_REQUEST_TYPE);
  });
}

function messageText(message: LooseMessage): string {
  return (message.parts ?? [])
    .map((part) => (part && typeof part === "object" && (part as { type?: unknown }).type === "text" ? String((part as { text?: unknown }).text ?? "") : ""))
    .join(" ")
    .trim();
}

function hasImage(message: LooseMessage): boolean {
  return (message.parts ?? []).some(
    (part) =>
      Boolean(part) && typeof part === "object" &&
      (part as { type?: unknown }).type === "file" &&
      typeof (part as { mediaType?: unknown }).mediaType === "string" &&
      (part as { mediaType: string }).mediaType.startsWith("image/"),
  );
}

/**
 * After a reply finishes: the request to repeat with a screenshot, or null.
 * Null when the model did not ask to look, or when the request already carried
 * a picture (so a model that keeps asking can never loop).
 */
export function planScreenFollowUp(messages: readonly LooseMessage[]): string | null {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant" || !replyRequestsScreen(last.parts)) return null;
  const lastUserIndex = messages.findLastIndex((message) => message.role === "user");
  if (lastUserIndex < 0) return null;
  const user = messages[lastUserIndex];
  if (hasImage(user)) return null;
  const text = messageText(user);
  return text ? text : null;
}

/** The follow-up sent once the screenshot is attached. */
export function screenFollowUpText(originalRequest: string): string {
  return `Here is a screenshot of my screen for my last request. Please answer it using the screenshot: ${originalRequest}`;
}
