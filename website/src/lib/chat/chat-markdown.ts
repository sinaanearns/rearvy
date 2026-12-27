/**
 * Turns one chat into a Markdown document for copy or download.
 *
 * Only what the user could read in the chat is exported: message text and file
 * names. Tool calls, reasoning and internal metadata never leave the app.
 */

export interface ExportableChatMessage {
  role?: unknown;
  content?: unknown;
  parts?: unknown;
  created_at?: unknown;
}

const ROLE_LABELS: Record<string, string> = {
  user: "You",
  assistant: "Rearvy",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function messageText(message: ExportableChatMessage): string {
  if (Array.isArray(message.parts)) {
    const chunks: string[] = [];
    for (const part of message.parts) {
      if (!isRecord(part)) continue;
      if (part.type === "text" && typeof part.text === "string" && part.text.trim()) {
        chunks.push(part.text.trim());
      } else if (part.type === "file" && typeof part.filename === "string" && part.filename.trim()) {
        chunks.push(`_Attachment: ${part.filename.trim()}_`);
      }
    }
    if (chunks.length > 0) return chunks.join("\n\n");
  }
  return typeof message.content === "string" ? message.content.trim() : "";
}

function formatTimestamp(value: unknown): string | null {
  const date =
    typeof value === "string" || typeof value === "number"
      ? new Date(value)
      : isRecord(value) && typeof value.seconds === "number"
        ? new Date(value.seconds * 1000)
        : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 16).replace("T", " ") + " UTC" : null;
}

export function chatToMarkdown(title: string | null | undefined, messages: ExportableChatMessage[]): string {
  const heading = (title ?? "").replace(/\s+/g, " ").trim() || "Chat";
  const sections: string[] = [`# ${heading}`];

  for (const message of messages) {
    const label = typeof message.role === "string" ? ROLE_LABELS[message.role] : undefined;
    if (!label) continue; // system and tool messages are not part of the conversation
    const text = messageText(message);
    if (!text) continue;
    const stamp = formatTimestamp(message.created_at);
    sections.push(`## ${label}${stamp ? ` · ${stamp}` : ""}\n\n${text}`);
  }

  return `${sections.join("\n\n")}\n`;
}

/** A filesystem-safe `.md` name derived from the chat title. */
export function chatMarkdownFilename(title: string | null | undefined): string {
  const slug = (title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "chat"}.md`;
}
