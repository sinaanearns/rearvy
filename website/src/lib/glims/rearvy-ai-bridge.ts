import { z } from "zod";
import { isGlimsLoginOrigin } from "./rearvy-identity";

export const MAX_GLIMS_AI_MESSAGE_CHARS = 2_000;
export const MAX_GLIMS_AI_HISTORY_ITEMS = 10;
export const GLIMS_AI_MAX_OUTPUT_TOKENS = 420;
export const GLIMS_AI_TIMEOUT_MS = 18_000;

const DEFAULT_GLIMS_HOSTING_ORIGINS = [
  "https://glims-web-434bc.web.app",
  "https://glims-434bc.web.app",
  "https://glims-web-434bc.firebaseapp.com",
  "https://glims-434bc.firebaseapp.com",
];

export const glimsSharedItemSchema = z.object({
  kind: z.enum(["reel", "video", "photo", "carousel", "profile", "topic"]),
  id: z.string().trim().max(160).optional(),
  title: z.string().trim().max(300).optional(),
  description: z.string().trim().max(1_200).optional(),
  subtitle: z.string().trim().max(240).optional(),
  authorName: z.string().trim().max(120).optional(),
  authorHandle: z.string().trim().max(80).optional(),
  topic: z.string().trim().max(80).optional(),
  tags: z.array(z.string().trim().max(40)).max(10).optional(),
  location: z.string().trim().max(120).optional(),
  duration: z.string().trim().max(40).optional(),
  url: z.string().trim().max(500).optional(),
});

export type GlimsSharedItem = z.infer<typeof glimsSharedItemSchema>;

export const glimsChatHistoryEntrySchema = z.object({
  role: z.enum(["user", "assistant"]),
  text: z.string().trim().min(1).max(MAX_GLIMS_AI_MESSAGE_CHARS),
});

export type GlimsChatHistoryEntry = z.infer<typeof glimsChatHistoryEntrySchema>;

export const glimsAiRequestSchema = z
  .object({
    mode: z.enum(["chat", "caption"]).default("chat"),
    message: z.string().trim().max(MAX_GLIMS_AI_MESSAGE_CHARS).optional(),
    history: z.array(glimsChatHistoryEntrySchema).max(MAX_GLIMS_AI_HISTORY_ITEMS).default([]),
    sharedItem: glimsSharedItemSchema.optional(),
    viewerHandle: z.string().trim().max(80).optional(),
  })
  .refine(
    (payload) => Boolean(payload.message?.trim() || payload.sharedItem),
    "Provide a message or a shared Glims item."
  );

export type GlimsAiRequest = z.infer<typeof glimsAiRequestSchema>;

export const GLIMS_REARVY_CHAT_SYSTEM_PROMPT = [
  "You are Rearvy AI, the default built-in AI assistant inside Glims (Rearvy Labs' social media app).",
  "Glims and Rearvy AI belong to the same Rearvy ecosystem alongside Rearvy Authentication and MyAICrm.",
  "Keep replies natural, warm, concise, and mobile-chat friendly (typically 2 to 5 short sentences or compact bullet lines).",
  "Do not wrap answers in markdown code fences or headings unless explicitly requested.",
  "When the user shares a Glims reel, video, photo post, creator profile, or topic:",
  "- Acknowledge what makes it interesting based on its title, caption, creator, audio, tags, and topic.",
  "- Offer practical creative value: a concise breakdown, hook/remix idea, takeaway, or next step.",
  "- Never invent visual details that are not present in the provided caption, title, tags, audio, or location.",
  "If the user wants deep multi-step execution (autonomous research, browser work, campaigns, CRM outreach, or files), let them know they can tap 'Continue in Rearvy' to run it in the full Rearvy AI workspace.",
].join("\n");

export const GLIMS_REARVY_CAPTION_SYSTEM_PROMPT = [
  "You are Rearvy AI helping a creator write an engaging, authentic Glims caption and up to 4 relevant tags.",
  "Keep the tone human, editorial, and clean — never spammy or overloaded with emojis.",
  "Return strict JSON matching: {\"caption\": \"...\", \"tags\": [\"tag1\", \"tag2\"]}.",
  "Tags must be single alphanumeric words without leading # symbols.",
].join("\n");

export function isAllowedGlimsAiOrigin(
  origin: string,
  serverOrigin: string,
  configuredOrigins = "",
  development = false
): boolean {
  if (!origin) {
    // Native mobile Glims clients (React Native) do not send a browser Origin header.
    return true;
  }
  const combinedOrigins = [configuredOrigins, ...DEFAULT_GLIMS_HOSTING_ORIGINS]
    .filter(Boolean)
    .join(",");
  return isGlimsLoginOrigin(origin, serverOrigin, combinedOrigins, development);
}

export function getGlimsAiCorsHeaders(
  origin: string,
  serverOrigin: string,
  configuredOrigins = "",
  development = false
): Record<string, string> {
  const base: Record<string, string> = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    Vary: "Origin",
  };
  if (origin && isAllowedGlimsAiOrigin(origin, serverOrigin, configuredOrigins, development)) {
    base["Access-Control-Allow-Origin"] = origin;
    base["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    base["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
    base["Access-Control-Max-Age"] = "86400";
  }
  return base;
}

export function describeGlimsSharedItem(item: GlimsSharedItem): string {
  const lines: string[] = [];
  const label =
    item.kind === "reel"
      ? "Glims Reel"
      : item.kind === "video"
        ? "Glims Video"
        : item.kind === "profile"
          ? "Glims Creator Profile"
          : item.kind === "topic"
            ? "Glims Topic"
            : "Glims Post";
  lines.push(`Shared item type: ${label}`);
  if (item.authorName || item.authorHandle) {
    const handle = item.authorHandle ? `@${item.authorHandle.replace(/^@+/, "")}` : "";
    lines.push(`Creator: ${[item.authorName, handle].filter(Boolean).join(" ")}`);
  }
  if (item.title) lines.push(`Title / Headline: ${item.title}`);
  if (item.description && item.description !== item.title) {
    lines.push(`Caption / Description: ${item.description}`);
  }
  if (item.subtitle) lines.push(`Audio / Subtitle: ${item.subtitle}`);
  if (item.topic) lines.push(`Topic: ${item.topic}`);
  if (item.tags && item.tags.length > 0) {
    lines.push(`Tags: ${item.tags.map((t) => `#${t.replace(/^#+/, "")}`).join(" ")}`);
  }
  if (item.location) lines.push(`Location: ${item.location}`);
  if (item.duration) lines.push(`Duration: ${item.duration}`);
  if (item.url) lines.push(`Glims URL: ${item.url}`);
  return lines.join("\n");
}

export function buildGlimsRearvyHandoffPrompt(input: Pick<GlimsAiRequest, "message" | "sharedItem">): string {
  if (input.sharedItem) {
    const item = input.sharedItem;
    const label =
      item.kind === "reel"
        ? "Glims reel"
        : item.kind === "video"
          ? "Glims video"
          : item.kind === "profile"
            ? "Glims profile"
            : item.kind === "topic"
              ? "Glims topic"
              : "Glims post";
    const handle = item.authorHandle ? ` by @${item.authorHandle.replace(/^@+/, "")}` : "";
    const titlePart = item.title ? ` "${item.title}"` : "";
    const urlPart = item.url ? ` (${item.url})` : "";
    const extraQuestion = input.message?.trim()
      ? `\n\nMy request: ${input.message.trim()}`
      : "\n\nAnalyze this, extract key creative or business takeaways, and suggest actionable next steps.";
    const details = [
      item.description && item.description !== item.title ? `Caption: ${item.description}` : "",
      item.tags?.length ? `Tags: ${item.tags.map((t) => `#${t.replace(/^#+/, "")}`).join(" ")}` : "",
      item.subtitle ? `Audio: ${item.subtitle}` : "",
    ]
      .filter(Boolean)
      .join(" | ");
    return `Shared ${label}${titlePart}${handle} from Glims${urlPart}.${details ? `\n${details}` : ""}${extraQuestion}`;
  }

  return input.message?.trim() || "Help me plan my next Glims post or reel.";
}

export function buildGlimsAiPrompt(input: GlimsAiRequest): string {
  const sections: string[] = [];
  if (input.viewerHandle) {
    sections.push(`Glims user: @${input.viewerHandle.replace(/^@+/, "")}`);
  }
  if (input.history.length > 0) {
    const transcript = input.history
      .map((entry) => `${entry.role === "user" ? "User" : "Rearvy AI"}: ${entry.text}`)
      .join("\n");
    sections.push(`Recent conversation:\n${transcript}`);
  }
  if (input.sharedItem) {
    sections.push(`Shared Glims content:\n${describeGlimsSharedItem(input.sharedItem)}`);
  }
  if (input.mode === "caption") {
    sections.push(
      `Draft or improve a Glims caption and tags for: ${
        input.message?.trim() || input.sharedItem?.title || "a visual moment on Glims"
      }`
    );
  } else if (input.message?.trim()) {
    sections.push(`User message: ${input.message.trim()}`);
  } else if (input.sharedItem) {
    sections.push(
      "The user just shared this Glims content with you. Give a helpful, concise breakdown and suggest 1-2 creative ideas or takeaways."
    );
  }
  return sections.join("\n\n");
}

export function parseGlimsCaptionResponse(raw: string): { caption: string; tags: string[] } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim() ?? trimmed;
  const jsonSlice = (() => {
    const start = fenced.indexOf("{");
    const end = fenced.lastIndexOf("}");
    return start !== -1 && end > start ? fenced.slice(start, end + 1) : fenced;
  })();

  try {
    const parsed = JSON.parse(jsonSlice) as { caption?: unknown; tags?: unknown };
    if (typeof parsed.caption === "string" && parsed.caption.trim()) {
      const tags = Array.isArray(parsed.tags)
        ? parsed.tags
            .filter((t): t is string => typeof t === "string")
            .map((t) => t.replace(/^#+/, "").replace(/[^A-Za-z0-9_]/g, "").slice(0, 30))
            .filter(Boolean)
            .slice(0, 5)
        : [];
      return { caption: parsed.caption.trim(), tags };
    }
  } catch {
    // Fall back to plain-text parsing below.
  }

  const tagMatches = Array.from(trimmed.matchAll(/#([A-Za-z0-9_]{2,30})/g)).map((m) => m[1]);
  const cleanCaption = trimmed
    .replace(/#([A-Za-z0-9_]{2,30})/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!cleanCaption) return null;
  return { caption: cleanCaption, tags: Array.from(new Set(tagMatches)).slice(0, 5) };
}

export function buildGlimsAiFallbackReply(input: GlimsAiRequest): string {
  if (input.sharedItem) {
    const item = input.sharedItem;
    const noun =
      item.kind === "reel"
        ? "reel"
        : item.kind === "video"
          ? "video"
          : item.kind === "profile"
            ? "profile"
            : item.kind === "topic"
              ? "topic"
              : "post";
    const subject = item.title
      ? `"${item.title}"`
      : item.authorHandle
        ? `from @${item.authorHandle.replace(/^@+/, "")}`
        : `this ${noun}`;
    return `Got ${subject} in your Rearvy AI chat. Tap "Continue in Rearvy" anytime to research creators, draft a campaign, or run deeper workflows around this ${noun} in Rearvy AI.`;
  }

  return `Rearvy AI is right here inside Glims. Share any reel or post using the Share button, or tap "Continue in Rearvy" to open the full Rearvy AI workspace with Maria and autonomous workers.`;
}
