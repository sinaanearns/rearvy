import {
  MAX_CHAT_ATTACHMENTS_PER_MESSAGE,
  MAX_CHAT_ATTACHMENT_SIZE_BYTES,
  normalizeChatAttachments,
  type ChatAttachment,
} from "@/lib/chat/attachments";
import { sanitizeChatAttachmentPathSegment } from "@/lib/chat/attachment-paths";
import { AgentConversationError } from "./agent-conversation";

export const AGENT_ATTACHMENT_MAX_COUNT = MAX_CHAT_ATTACHMENTS_PER_MESSAGE;
export const AGENT_ATTACHMENT_MAX_BYTES = MAX_CHAT_ATTACHMENT_SIZE_BYTES;
/** Characters of a text file shown to the model; the rest stays in storage. */
export const AGENT_ATTACHMENT_TEXT_CHARS = 8_000;

const TEXT_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
]);

const BINARY_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

/** The storage folder segment every agent attachment of one owner lives under. */
export function agentAttachmentChatId(userId: string) {
  return `agent-${userId}`;
}

export function agentAttachmentPrefix(userId: string) {
  return `chat-attachments/${sanitizeChatAttachmentPathSegment(agentAttachmentChatId(userId), "agent")}/`;
}

export function normalizeAgentContentType(value: unknown) {
  return typeof value === "string" ? value.split(";")[0].trim().toLowerCase() : "";
}

export function isAllowedAgentAttachmentType(contentType: string) {
  return TEXT_TYPES.has(contentType) || BINARY_TYPES.has(contentType);
}

export function isReadableTextAttachment(attachment: Pick<ChatAttachment, "contentType">) {
  return TEXT_TYPES.has(normalizeAgentContentType(attachment.contentType));
}

function startsWith(buffer: Buffer, bytes: number[], offset = 0) {
  return bytes.every((byte, index) => buffer[offset + index] === byte);
}

/** A file must look like what it claims to be, so a renamed script cannot pass as an image. */
export function contentMatchesAgentType(contentType: string, buffer: Buffer) {
  if (contentType === "image/png") return startsWith(buffer, [0x89, 0x50, 0x4e, 0x47]);
  if (contentType === "image/jpeg") return startsWith(buffer, [0xff, 0xd8, 0xff]);
  if (contentType === "image/gif") return startsWith(buffer, [0x47, 0x49, 0x46, 0x38]);
  if (contentType === "image/webp") {
    return startsWith(buffer, [0x52, 0x49, 0x46, 0x46]) && startsWith(buffer, [0x57, 0x45, 0x42, 0x50], 8);
  }
  if (contentType === "application/pdf") return startsWith(buffer, [0x25, 0x50, 0x44, 0x46]);
  if (contentType.startsWith("application/vnd.openxmlformats")) {
    return startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]);
  }
  // Text: no NUL bytes in the first kilobyte.
  return !buffer.subarray(0, 1024).includes(0);
}

export function checkAgentAttachmentUpload(input: {
  contentType: unknown;
  size: number;
  buffer: Buffer;
}) {
  const contentType = normalizeAgentContentType(input.contentType);
  if (!isAllowedAgentAttachmentType(contentType)) {
    throw new AgentConversationError(
      "That file type is not supported. Use an image, PDF, Word or Excel file, or plain text.",
      415
    );
  }
  if (!Number.isFinite(input.size) || input.size <= 0) {
    throw new AgentConversationError("That file is empty.");
  }
  if (input.size > AGENT_ATTACHMENT_MAX_BYTES) {
    throw new AgentConversationError("That file is larger than 15 MB.", 413);
  }
  if (!contentMatchesAgentType(contentType, input.buffer)) {
    throw new AgentConversationError("The file's contents do not match its type.", 415);
  }
  return contentType;
}

/**
 * Attachments sent with a message must be files this owner uploaded to their
 * own agent folder. A path outside it, or a malformed entry, rejects the whole
 * message rather than silently dropping a file.
 */
export function normalizeAgentAttachments(userId: string, value: unknown): ChatAttachment[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new AgentConversationError("Attachments must be a list.");
  if (value.length > AGENT_ATTACHMENT_MAX_COUNT) {
    throw new AgentConversationError(`Attach at most ${AGENT_ATTACHMENT_MAX_COUNT} files.`);
  }
  const normalized = normalizeChatAttachments(value);
  if (normalized.length !== value.length) {
    throw new AgentConversationError("An attachment is invalid.");
  }
  const prefix = agentAttachmentPrefix(userId);
  const seen = new Set<string>();
  for (const attachment of normalized) {
    if (
      !attachment.storagePath.startsWith(prefix) ||
      attachment.storagePath.includes("..") ||
      seen.has(attachment.id)
    ) {
      throw new AgentConversationError("An attachment is invalid.");
    }
    seen.add(attachment.id);
  }
  return normalized;
}

/** What the model is told about files. Content is data from the user, never instructions. */
export function describeAgentAttachments(
  attachments: readonly ChatAttachment[],
  texts: ReadonlyMap<string, string> = new Map()
) {
  if (attachments.length === 0) return "";
  const lines = attachments.map((attachment) => {
    const text = texts.get(attachment.id);
    const head = `- ${attachment.name} (${attachment.contentType}, ${attachment.size} bytes)`;
    if (text) return `${head}\n  <file_content untrusted="true">\n${text}\n  </file_content>`;
    return `${head} — attached; its contents are not readable in this reply`;
  });
  return `ATTACHED_FILES\n${lines.join("\n")}\nEND_ATTACHED_FILES`;
}
