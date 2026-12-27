import { glimsSharedItemSchema, buildGlimsRearvyHandoffPrompt, type GlimsSharedItem } from "./rearvy-ai-bridge";

export const GLIMS_SHARE_TO_REARVY_MESSAGE = "glims:share-to-rearvy";
export const GLIMS_OPEN_REARVY_CHAT_MESSAGE = "glims:open-rearvy-chat";
export const OPEN_GLIMS_PANE_EVENT = "rearvy:open-glims-pane";
export const GLIMS_SHARE_RECEIVED_EVENT = "rearvy:glims-share-received";

export type GlimsEcosystemMessage =
  | {
      type: typeof GLIMS_SHARE_TO_REARVY_MESSAGE;
      prompt: string;
      sharedItem?: GlimsSharedItem;
      openChat?: boolean;
    }
  | {
      type: typeof GLIMS_OPEN_REARVY_CHAT_MESSAGE;
      prompt?: string;
    };

export type OpenGlimsPaneDetail = {
  path?: string;
  open?: boolean;
};

const TRUSTED_GLIMS_EMBED_ORIGINS = new Set([
  "https://rearvy.com",
  "https://www.rearvy.com",
  "https://glims-web-434bc.web.app",
  "https://glims-434bc.web.app",
  "https://glims-web.vercel.app",
]);

export function isTrustedGlimsEmbedOrigin(origin: string, currentOrigin: string): boolean {
  if (!origin) return false;
  if (origin === currentOrigin) return true;
  if (TRUSTED_GLIMS_EMBED_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    const current = new URL(currentOrigin);
    if (
      ["localhost", "127.0.0.1"].includes(parsed.hostname) &&
      ["localhost", "127.0.0.1"].includes(current.hostname)
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function parseGlimsEcosystemMessage(data: unknown): GlimsEcosystemMessage | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;

  if (record.type === GLIMS_SHARE_TO_REARVY_MESSAGE) {
    const parsedItem = record.sharedItem ? glimsSharedItemSchema.safeParse(record.sharedItem) : null;
    const sharedItem = parsedItem?.success ? parsedItem.data : undefined;
    const rawPrompt = typeof record.prompt === "string" ? record.prompt.trim().slice(0, 2_400) : "";
    const prompt =
      rawPrompt ||
      (sharedItem ? buildGlimsRearvyHandoffPrompt({ sharedItem }) : "");
    if (!prompt) return null;
    return {
      type: GLIMS_SHARE_TO_REARVY_MESSAGE,
      prompt,
      sharedItem,
      openChat: record.openChat !== false,
    };
  }

  if (record.type === GLIMS_OPEN_REARVY_CHAT_MESSAGE) {
    const prompt = typeof record.prompt === "string" ? record.prompt.trim().slice(0, 2_400) : undefined;
    return {
      type: GLIMS_OPEN_REARVY_CHAT_MESSAGE,
      ...(prompt ? { prompt } : {}),
    };
  }

  return null;
}

export function buildGlimsEmbedSrc(subPath = "", isDesktop = false): string {
  const clean = subPath.replace(/^\/+/, "").replace(/^glims\/?/, "");
  if (isDesktop) {
    const params = new URLSearchParams({ embed: "rearvy" });
    if (clean) params.set("screen", clean);
    return `/glims/index.html?${params.toString()}`;
  }
  const base = clean ? `/glims/${clean}` : "/glims";
  const joiner = base.includes("?") ? "&" : "?";
  return `${base}${joiner}embed=rearvy`;
}
