import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";

/**
 * A plain-language record of what Rearvy's AI did for a user: the email it
 * drafted, the event it created, the screen it read. It is the history shown in
 * the activity panel, so every entry reads as something a person would say.
 * Nothing here stores message bodies, tool output or credentials.
 */

export type AiActivityKind =
  | "email"
  | "calendar"
  | "reminder"
  | "file"
  | "screen"
  | "web"
  | "memory"
  | "meeting"
  | "chat"
  | "task";

export type AiActivityStatus = "done" | "failed";

export type AiActivity = {
  id: string;
  kind: AiActivityKind;
  title: string;
  detail: string | null;
  status: AiActivityStatus;
  /** Where it happened: a chat, Maria's voice, the notetaker. */
  source: string;
  created_at: string;
};

export type AiActivityDraft = Pick<AiActivity, "kind" | "title" | "detail" | "status" | "source"> & {
  /** Makes recording the same action twice a no-op, such as a retried request. */
  dedupeKey?: string;
};

export const MAX_TITLE = 120;
export const MAX_DETAIL = 180;

// Calls that happen on almost every turn and say nothing about what was done.
const QUIET_TOOLS = new Set([
  "getCurrentDate",
  "askUser",
  "searchMemories",
  "getIntegrationStatus",
  "getOperatingProfile",
  "getSlaveWorkspace",
]);

const VERBS: Array<[RegExp, string]> = [
  [/^(?:get|fetch|load)/, "Checked"],
  [/^(?:search|find)/, "Searched"],
  [/^(?:list)/, "Listed"],
  [/^(?:read)/, "Read"],
  [/^(?:create|build|make)/, "Created"],
  [/^(?:save|store)/, "Saved"],
  [/^(?:send)/, "Sent"],
  [/^(?:update|edit)/, "Updated"],
  [/^(?:generate)/, "Generated"],
  [/^(?:prepare|draft)/, "Prepared"],
  [/^(?:schedule)/, "Scheduled"],
  [/^(?:analy[sz]e|audit|scan|compare|calculate)/, "Analysed"],
  [/^(?:upload)/, "Uploaded"],
  [/^(?:download)/, "Downloaded"],
  [/^(?:run|execute)/, "Ran"],
  [/^(?:assign|propose)/, "Arranged"],
  [/^(?:confirm|accept)/, "Confirmed"],
  [/^(?:dismiss|forget)/, "Dismissed"],
  [/^(?:request)/, "Requested"],
];

/** "getTopProducts" -> ["get", "top", "products"] */
function splitName(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((word) => word.toLowerCase())
    .filter(Boolean);
}

export function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > max * 0.6 ? space : max - 1).trimEnd()}…`;
}

function safeText(value: unknown, max: number): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const redacted = redactSensitiveMemoryText(value).trim();
  return redacted ? clip(redacted, max) : null;
}

function firstText(record: Record<string, unknown>, keys: string[], max = MAX_DETAIL): string | null {
  for (const key of keys) {
    const text = safeText(record[key], max);
    if (text) return text;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toolFailed(result: unknown): boolean {
  if (!isRecord(result)) return false;
  if (result.success === false || result.ok === false) return true;
  if (typeof result.error === "string" && result.error.trim()) return true;
  return result.status === "error" || result.status === "failed";
}

function kindOf(parts: string[]): AiActivityKind {
  const joined = parts.join(" ");
  if (/\b(?:gmail|email|mail|inbox|slack)\b/.test(joined)) return "email";
  if (/\b(?:calendar|event|free time)\b/.test(joined)) return "calendar";
  if (/\b(?:reminder)\b/.test(joined)) return "reminder";
  if (/\b(?:file|files|drive|cloud|document|notion|clip|library|subtitles|media)\b/.test(joined)) return "file";
  if (/\b(?:screen)\b/.test(joined)) return "screen";
  if (/\b(?:browser|web|firecrawl|crawl|seo|map|geocode)\b/.test(joined)) return "web";
  if (/\b(?:memory|memories)\b/.test(joined)) return "memory";
  return "task";
}

/**
 * Turns one finished tool call into an activity, or null when it is not worth
 * showing. Only a few named arguments (a subject, a title) are read, and they are
 * redacted: tool output is never copied.
 */
export function describeToolActivity(call: {
  name: string;
  args?: unknown;
  result?: unknown;
}): Omit<AiActivityDraft, "source" | "dedupeKey"> | null {
  const name = call.name;
  if (!name || QUIET_TOOLS.has(name)) return null;
  const parts = splitName(name);
  if (parts.length === 0) return null;
  const args = isRecord(call.args) ? call.args : {};
  const failed = toolFailed(call.result);
  const kind = kindOf(parts);

  const verbEntry = VERBS.find(([pattern]) => pattern.test(parts[0]));
  const verb = verbEntry ? verbEntry[1] : "Used";
  const rest = (verbEntry ? parts.slice(1) : parts).join(" ").trim();
  const subject = firstText(args, ["subject", "title", "summary", "name", "query", "q", "channel", "filename", "text"], 70);

  let title: string;
  if (kind === "email" && /^(?:prepare|draft)/.test(parts[0])) {
    title = subject ? `Prepared an email: ${subject}` : "Prepared an email";
  } else if (kind === "email" && /^send/.test(parts[0])) {
    title = subject ? `Sent a message: ${subject}` : "Sent a message";
  } else if (kind === "calendar" && /^create/.test(parts[0])) {
    title = subject ? `Created an event: ${subject}` : "Created a calendar event";
  } else if (kind === "calendar" && /^update/.test(parts[0])) {
    title = subject ? `Updated an event: ${subject}` : "Updated a calendar event";
  } else if (name === "saveMemory") {
    title = "Saved a memory";
  } else if (name === "forgetMemories") {
    title = "Removed memories";
  } else if (name === "generateImage") {
    title = subject ? `Generated an image: ${subject}` : "Generated an image";
  } else {
    title = `${verb} ${rest || "something"}`;
    title = title.charAt(0).toUpperCase() + title.slice(1);
    if (subject && /^(?:search|create|update|generate|prepare|send|read)/.test(parts[0])) title += `: ${subject}`;
  }

  return {
    kind,
    title: clip(failed ? `${title} (didn't finish)` : title, MAX_TITLE),
    detail: firstText(args, ["to", "recipient", "channel", "path", "url"], MAX_DETAIL),
    status: failed ? "failed" : "done",
  };
}

export function toActivityRecord(id: string, data: Record<string, unknown>): AiActivity | null {
  const kind = data.kind;
  const title = data.title;
  const createdAt = data.created_at;
  if (typeof kind !== "string" || typeof title !== "string" || typeof createdAt !== "string") return null;
  return {
    id,
    kind: kind as AiActivityKind,
    title,
    detail: typeof data.detail === "string" ? data.detail : null,
    status: data.status === "failed" ? "failed" : "done",
    source: typeof data.source === "string" ? data.source : "chat",
    created_at: createdAt,
  };
}
