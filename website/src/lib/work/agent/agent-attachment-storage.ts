import "server-only";

import { rm, readFile } from "node:fs/promises";
import path from "node:path";

import { uploadChatAttachment } from "@/lib/chat/attachment-storage";
import type { ChatAttachment } from "@/lib/chat/attachments";
import { adminStorage } from "@/lib/firebase/admin";
import { resolveFirebaseStorageBucketName } from "@/lib/firebase/storage-bucket";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import {
  AGENT_ATTACHMENT_TEXT_CHARS,
  agentAttachmentChatId,
  agentAttachmentPrefix,
  checkAgentAttachmentUpload,
  isReadableTextAttachment,
} from "./agent-attachments";

/** Validates and stores one file in the owner's own agent folder. */
export async function uploadAgentAttachment(
  userId: string,
  file: { name: string; contentType: string; buffer: Buffer }
): Promise<ChatAttachment> {
  const contentType = checkAgentAttachmentUpload({
    contentType: file.contentType,
    size: file.buffer.byteLength,
    buffer: file.buffer,
  });
  return uploadChatAttachment({
    chatId: agentAttachmentChatId(userId),
    uploaderId: userId,
    fileName: file.name,
    contentType,
    size: file.buffer.byteLength,
    buffer: file.buffer,
  });
}

async function readStoredBuffer(attachment: ChatAttachment): Promise<Buffer | null> {
  const bucketName = resolveFirebaseStorageBucketName();
  if (bucketName && !attachment.url.startsWith("/")) {
    try {
      const [contents] = await adminStorage.bucket(bucketName).file(attachment.storagePath).download();
      return contents;
    } catch {
      return null;
    }
  }
  const publicRoot = path.resolve(/*turbopackIgnore: true*/ process.cwd(), "public");
  const absolute = path.resolve(publicRoot, attachment.storagePath);
  const relative = path.relative(publicRoot, absolute);
  if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
  return readFile(absolute).catch(() => null);
}

/**
 * The readable text of the owner's text-like attachments, keyed by attachment
 * id and capped. Anything unreadable is simply left out, so a missing file
 * never fails the reply. Ownership was checked when the message was saved.
 */
export async function readAgentAttachmentTexts(
  userId: string,
  attachments: readonly ChatAttachment[]
): Promise<Map<string, string>> {
  const prefix = agentAttachmentPrefix(userId);
  const texts = new Map<string, string>();
  await Promise.all(
    attachments.map(async (attachment) => {
      if (!attachment.storagePath.startsWith(prefix) || !isReadableTextAttachment(attachment)) return;
      const buffer = await readStoredBuffer(attachment);
      if (!buffer) return;
      const text = redactSensitiveMemoryText(
        buffer.toString("utf8").slice(0, AGENT_ATTACHMENT_TEXT_CHARS)
      ).replace(/<\/?file_content[^>]*>/gi, "");
      if (text.trim()) texts.set(attachment.id, text);
    })
  );
  return texts;
}

/** Part of the owner's Reset: removes every file they attached to their agent. */
export async function deleteAgentAttachments(userId: string): Promise<void> {
  const prefix = agentAttachmentPrefix(userId);
  const bucketName = resolveFirebaseStorageBucketName();
  if (bucketName) {
    await adminStorage.bucket(bucketName).deleteFiles({ prefix, force: true }).catch(() => undefined);
  }
  const publicRoot = path.resolve(/*turbopackIgnore: true*/ process.cwd(), "public");
  const folder = path.resolve(publicRoot, prefix);
  const relative = path.relative(publicRoot, folder);
  if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
    await rm(folder, { recursive: true, force: true });
  }
}
