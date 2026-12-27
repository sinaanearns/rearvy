import { type IncomingMessage, isRecord } from "./types";

const GIF_PREFIX = "data:image/gif;base64,";
const MAX_GIF_BASE64_LENGTH = Math.ceil((700 * 1024) / 3) * 4;

async function renderFirstFrame(url: string): Promise<string | null> {
  const payload = url.slice(GIF_PREFIX.length);
  if (!payload || payload.length > MAX_GIF_BASE64_LENGTH) return null;

  try {
    const { default: sharp } = await import("sharp");
    const frame = await sharp(Buffer.from(payload, "base64"), { limitInputPixels: 2048 * 2048 })
      .resize(768, 768, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 78 })
      .toBuffer();
    return `data:image/jpeg;base64,${frame.toString("base64")}`;
  } catch {
    return null;
  }
}

/** Model providers receive a still preview. The stored conversation keeps the original GIF. */
export async function prepareInlineGifPreviews(messages: IncomingMessage[], latestUserMessage: IncomingMessage | null) {
  return Promise.all(messages.map(async (message) => {
    if (message.role !== "user" || !Array.isArray(message.parts)) return message;

    const inlineGifUrls = message.parts.flatMap((part): string[] => (
      isRecord(part) && part.type === "file" && part.mediaType === "image/gif" &&
      typeof part.url === "string" && part.url.startsWith(GIF_PREFIX) ? [part.url] : []
    ));
    if (!inlineGifUrls.length) return message;

    const frame = message === latestUserMessage ? await renderFirstFrame(inlineGifUrls[0]) : null;
    const parts = message.parts.filter((part) => !isRecord(part) || typeof part.url !== "string" || !inlineGifUrls.includes(part.url));
    parts.push({ type: "text", text: frame ? "[The user sent a GIF. The attached image is its first frame.]" : "[The user sent a GIF.]" });
    if (frame) parts.push({ type: "file", mediaType: "image/jpeg", url: frame });
    return { ...message, parts, content: parts };
  }));
}
