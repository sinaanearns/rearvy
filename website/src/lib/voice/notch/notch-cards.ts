/**
 * Maria's notch shows the result of a voice request as a small card instead of
 * a paragraph: an email draft to confirm, a calendar event to create, a list of
 * files or emails, or a confirmation. This module turns the tool parts of the
 * assistant reply that the Rearvy chat route already produces into those cards.
 *
 * It only reads. Nothing here sends, creates, or deletes anything; the card's
 * button does that after the user presses it, through the same authenticated
 * routes the chat cards use.
 */

export type NotchMessagePart = {
  type: string;
  state?: string;
  toolName?: string;
  toolCallId?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
  approval?: { id?: string; approved?: boolean; reason?: string } | null;
};

export type NotchEmailComposeCard = {
  kind: "email-compose";
  id: string;
  accountName: string;
  fromEmail: string;
  availableFrom: string[];
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  threadId?: string;
  inReplyToMessageId?: string;
  references: string[];
  canSend: boolean;
  canDraft: boolean;
  warning: string | null;
};

export type NotchCalendarEventCard = {
  kind: "calendar-event";
  id: string;
  heading: "New Event" | "Update Event";
  status: "pending" | "working" | "created" | "declined" | "failed";
  /** Present while the chat route waits for the user to approve the tool. */
  approvalId: string | null;
  title: string;
  startIso: string | null;
  endIso: string | null;
  location: string | null;
  attendees: string[];
  /** A new Google Meet link will be attached when the event is created. */
  meet: boolean;
  htmlLink: string | null;
  message: string | null;
};

export type NotchFileItem = {
  name: string;
  folder: boolean;
  /** Absolute path on this device, for items found on the device. */
  path: string | null;
  /** https link, for items found in cloud storage. */
  url: string | null;
  sizeBytes: number | null;
  modifiedIso: string | null;
};

export type NotchFileListCard = {
  kind: "file-list";
  id: string;
  title: string;
  source: "device" | "drive" | "cloud";
  items: NotchFileItem[];
  total: number;
};

export type NotchEmailItem = {
  messageId: string;
  threadId: string | null;
  from: string;
  subject: string;
  snippet: string;
  receivedIso: string | null;
};

export type NotchEmailListCard = {
  kind: "email-list";
  id: string;
  title: string;
  items: NotchEmailItem[];
  total: number;
};

export type NotchApprovalCard = {
  kind: "approval";
  id: string;
  approvalId: string;
  toolName: string;
  title: string;
  lines: string[];
  status: "pending" | "working" | "done" | "declined" | "failed";
  message: string | null;
};

export type NotchReminderSetCard = {
  kind: "reminder-set";
  id: string;
  text: string;
  remindIso: string;
};

export type NotchNoticeCard = {
  kind: "notice";
  id: string;
  tone: "info" | "warning";
  title: string;
  message: string;
  /** Where the user can fix the problem, when there is a fix. */
  actionHref: string | null;
  actionLabel: string | null;
};

export type NotchCard =
  | NotchEmailComposeCard
  | NotchCalendarEventCard
  | NotchFileListCard
  | NotchEmailListCard
  | NotchApprovalCard
  | NotchReminderSetCard
  | NotchNoticeCard;

export const NOTCH_MAX_LIST_ITEMS = 8;
const MAX_TEXT = 400;
const MAX_BODY = 10_000;

/**
 * Tools whose approval the notch may collect with its own button. Anything not
 * listed (payments, deletes, desktop control, ...) keeps its approval in the
 * main Rearvy chat, where the full detail is shown.
 */
const INLINE_APPROVAL_TOOLS: Record<string, string> = {
  sendSlackMessage: "Send Slack message",
  createNotionPage: "Create Notion page",
  updateNotionPage: "Update Notion page",
  createGoogleDriveFile: "Create Drive file",
};

const FILE_LIST_TOOLS = new Set([
  "findLocalFiles",
  "searchGoogleDrive",
  "listCloudFiles",
]);
const EMAIL_LIST_TOOLS = new Set(["searchGmailMessages", "getRecentGmailMessages"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown, max = MAX_TEXT): string {
  if (typeof value !== "string") return "";
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function textOrNull(value: unknown, max = MAX_TEXT): string | null {
  const value_ = text(value, max);
  return value_ ? value_ : null;
}

function strings(value: unknown, maxItems = 20): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => text(item, 320))
    .filter(Boolean)
    .slice(0, maxItems);
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value);
  return null;
}

/** The tool name of an AI SDK message part, or "" when the part is not a tool call. */
export function getToolName(part: NotchMessagePart): string {
  if (part.type === "dynamic-tool") return text(part.toolName, 120);
  return part.type.startsWith("tool-") ? part.type.slice("tool-".length) : "";
}

function partId(part: NotchMessagePart, fallback: string): string {
  return text(part.toolCallId, 120) || fallback;
}

// -- email --------------------------------------------------------------

function extractEmailCompose(part: NotchMessagePart, id: string): NotchCard | null {
  const output = part.output;
  if (!isRecord(output) || output.kind !== "gmail-compose-review") return null;

  if (output.ok !== true) {
    const message = text(output.message) || "Gmail is not available right now.";
    const reconnect = output.reconnectRequired === true;
    return {
      kind: "notice",
      id,
      tone: "warning",
      title: "Gmail needs attention",
      message,
      actionHref: reconnect ? "/settings?tab=accounts" : null,
      actionLabel: reconnect ? "Open integrations" : null,
    };
  }

  const draft = output.draft;
  const selectedFrom = output.selectedFrom;
  const capabilities = output.capabilities;
  if (!isRecord(draft) || !isRecord(selectedFrom) || !isRecord(capabilities)) return null;
  const to = strings(draft.to, 10);
  const subject = text(draft.subject, 180);
  const body = text(draft.body, MAX_BODY);
  const fromEmail = text(selectedFrom.email, 320);
  if (to.length === 0 || !subject || !body || !fromEmail) return null;

  const availableFrom = Array.isArray(output.availableFrom)
    ? output.availableFrom
        .map((option) => (isRecord(option) ? text(option.email, 320) : ""))
        .filter(Boolean)
    : [];

  return {
    kind: "email-compose",
    id,
    accountName: text(output.accountName, 120),
    fromEmail,
    availableFrom: availableFrom.length > 0 ? availableFrom : [fromEmail],
    to,
    cc: strings(draft.cc, 10),
    bcc: strings(draft.bcc, 10),
    subject,
    body,
    threadId: textOrNull(draft.threadId, 300) ?? undefined,
    inReplyToMessageId: textOrNull(draft.inReplyToMessageId, 998) ?? undefined,
    references: strings(draft.references, 20),
    canSend: capabilities.canSend === true,
    canDraft: capabilities.canCreateDraft === true,
    warning: textOrNull(output.warning),
  };
}

function extractEmailList(toolName: string, part: NotchMessagePart, id: string): NotchCard | null {
  const output = part.output;
  if (!isRecord(output) || output.ok !== true || !Array.isArray(output.messages)) return null;

  const items: NotchEmailItem[] = [];
  for (const message of output.messages) {
    if (!isRecord(message)) continue;
    const from = isRecord(message.from) ? text(message.from.display, 160) : text(message.from, 160);
    const messageId = text(message.messageId, 200);
    if (!messageId) continue;
    items.push({
      messageId,
      threadId: textOrNull(message.threadId, 200),
      from: from || "Unknown sender",
      subject: text(message.subject, 200) || "(no subject)",
      snippet: text(message.snippet, 240),
      receivedIso: isoOrNull(message.receivedAt),
    });
  }
  if (items.length === 0) return null;

  const total = numberOrNull(output.totalMatches) ?? items.length;
  return {
    kind: "email-list",
    id,
    title: toolName === "getRecentGmailMessages" ? "Recent email" : "Matching email",
    items: items.slice(0, NOTCH_MAX_LIST_ITEMS),
    total: Math.max(total, items.length),
  };
}

// -- calendar -----------------------------------------------------------

function extractCalendar(toolName: string, part: NotchMessagePart, id: string): NotchCard | null {
  const input = isRecord(part.input) ? part.input : {};
  const output = isRecord(part.output) ? part.output : null;
  const state = part.state ?? "";
  const heading = toolName === "updateCalendarEvent" ? "Update Event" : "New Event";

  let status: NotchCalendarEventCard["status"] | null = null;
  let message: string | null = null;
  let htmlLink: string | null = null;

  if (state === "approval-requested") {
    status = "pending";
  } else if (state === "approval-responded") {
    status = part.approval?.approved === false ? "declined" : "working";
  } else if (state === "output-denied") {
    status = "declined";
  } else if (state === "output-error") {
    status = "failed";
    message = textOrNull(part.errorText) ?? "Calendar could not save this event.";
  } else if (state === "output-available") {
    if (output?.ok === true) {
      status = "created";
      htmlLink = textOrNull(output.htmlLink, 600);
      message = textOrNull(output.message);
    } else {
      status = "failed";
      message = textOrNull(output?.error) ?? textOrNull(output?.message) ?? "Calendar could not save this event.";
    }
  }
  if (!status) return null;

  const title = text(input.summary, 200) || (heading === "Update Event" ? "Calendar event" : "Untitled event");
  return {
    kind: "calendar-event",
    id,
    heading,
    status,
    approvalId: status === "pending" ? textOrNull(part.approval?.id, 200) : null,
    title,
    startIso: isoOrNull(input.startTime),
    endIso: isoOrNull(input.endTime),
    location: textOrNull(input.location, 200),
    attendees: strings(input.attendees, 10),
    meet: input.addMeetLink === true,
    htmlLink: htmlLink && /^https:\/\//i.test(htmlLink) ? htmlLink : null,
    message,
  };
}

// -- files --------------------------------------------------------------

function fileItemFromRecord(value: unknown): NotchFileItem | null {
  if (!isRecord(value)) return null;
  const name = text(value.name, 260);
  if (!name) return null;
  const mime = text(value.mimeType, 120);
  const url = textOrNull(value.webViewLink ?? value.url, 600);
  return {
    name,
    folder: value.folder === true || value.isDirectory === true || mime === "application/vnd.google-apps.folder",
    path: textOrNull(value.path, 600),
    url: url && /^https:\/\//i.test(url) ? url : null,
    sizeBytes: numberOrNull(value.sizeBytes ?? value.size),
    modifiedIso: isoOrNull(value.modifiedAt ?? value.modifiedTime ?? value.updatedAt),
  };
}

function extractFileList(toolName: string, part: NotchMessagePart, id: string): NotchCard | null {
  const output = part.output;
  if (!isRecord(output) || output.ok !== true) return null;
  const source = toolName === "findLocalFiles" ? "device" : toolName === "searchGoogleDrive" ? "drive" : "cloud";
  const raw = Array.isArray(output.files) ? output.files : [];
  const items = raw
    .map(fileItemFromRecord)
    .filter((item): item is NotchFileItem => item !== null);
  if (items.length === 0) return null;

  const total = numberOrNull(output.total) ?? items.length;
  const titleFromTool = textOrNull(output.title, 120);
  return {
    kind: "file-list",
    id,
    title: titleFromTool ?? (source === "drive" ? "Google Drive" : source === "cloud" ? "Cloud files" : "Files on this device"),
    source,
    items: items.slice(0, NOTCH_MAX_LIST_ITEMS),
    total: Math.max(total, items.length),
  };
}

// -- generic approvals --------------------------------------------------

function approvalLines(toolName: string, input: unknown): string[] {
  if (!isRecord(input)) return [];
  const lines: string[] = [];
  const pick = (label: string, value: unknown, max = 160) => {
    const clean = text(value, max);
    if (clean) lines.push(`${label}: ${clean}`);
  };
  if (toolName === "sendSlackMessage") {
    pick("Channel", input.channel ?? input.channelId ?? input.channelName);
    pick("Message", input.text ?? input.message, 300);
  } else {
    pick("Title", input.title ?? input.name);
    pick("Content", input.content ?? input.text ?? input.body, 300);
  }
  return lines.slice(0, 4);
}

function extractApproval(toolName: string, part: NotchMessagePart, id: string): NotchCard | null {
  const title = INLINE_APPROVAL_TOOLS[toolName];
  if (!title) return null;
  const state = part.state ?? "";
  const output = isRecord(part.output) ? part.output : null;
  const approvalId = textOrNull(part.approval?.id, 200);

  let status: NotchApprovalCard["status"] | null = null;
  let message: string | null = null;
  if (state === "approval-requested" && approvalId) status = "pending";
  else if (state === "approval-responded") status = part.approval?.approved === false ? "declined" : "working";
  else if (state === "output-denied") status = "declined";
  else if (state === "output-error") {
    status = "failed";
    message = textOrNull(part.errorText) ?? "That did not go through.";
  } else if (state === "output-available") {
    const ok = !output || output.ok !== false;
    status = ok ? "done" : "failed";
    message = textOrNull(output?.message) ?? textOrNull(output?.error);
  }
  if (!status) return null;

  return {
    kind: "approval",
    id,
    approvalId: approvalId ?? "",
    toolName,
    title,
    lines: approvalLines(toolName, part.input),
    status,
    message,
  };
}

// -- reminders ----------------------------------------------------------

function extractReminderSet(part: NotchMessagePart, id: string): NotchCard | null {
  const output = part.output;
  if (!isRecord(output) || output.ok !== true || !isRecord(output.reminder)) return null;
  const reminder = output.reminder;
  const remindIso = isoOrNull(reminder.remindAt);
  const reminderText = text(reminder.text, 200);
  if (!remindIso || !reminderText) return null;
  return { kind: "reminder-set", id, text: reminderText, remindIso };
}

// -- entry point --------------------------------------------------------

/**
 * Cards for one assistant reply, in the order the tools ran. A card is only
 * produced when its tool reached a state that is worth showing; running or
 * failed lookups produce nothing, and the spoken answer covers them.
 */
export function extractNotchCards(parts: readonly NotchMessagePart[]): NotchCard[] {
  const cards: NotchCard[] = [];
  parts.forEach((part, index) => {
    if (!isRecord(part) || typeof part.type !== "string") return;
    const toolName = getToolName(part);
    if (!toolName) return;
    const id = partId(part, `${toolName}-${index}`);

    let card: NotchCard | null = null;
    if (toolName === "prepareGmailMessage") card = extractEmailCompose(part, id);
    else if (EMAIL_LIST_TOOLS.has(toolName)) card = extractEmailList(toolName, part, id);
    else if (toolName === "createCalendarEvent" || toolName === "updateCalendarEvent") {
      card = extractCalendar(toolName, part, id);
    } else if (FILE_LIST_TOOLS.has(toolName)) card = extractFileList(toolName, part, id);
    else if (toolName === "setReminder") card = extractReminderSet(part, id);
    else card = extractApproval(toolName, part, id);

    if (card) cards.push(card);
  });
  return cards;
}

/** A card the user still has to act on before anything happens. */
export function isActionableCard(card: NotchCard): boolean {
  if (card.kind === "email-compose") return card.canSend || card.canDraft;
  if (card.kind === "calendar-event") return card.status === "pending" && card.approvalId !== null;
  if (card.kind === "approval") return card.status === "pending" && card.approvalId !== "";
  return false;
}

/** True when a reply still needs approval that the notch cannot collect itself. */
export function replyNeedsMainChatReview(parts: readonly NotchMessagePart[]): boolean {
  return parts.some((part) => {
    if (!isRecord(part) || typeof part.type !== "string") return false;
    const toolName = getToolName(part);
    if (!toolName) return false;
    const handledByNotch =
      toolName === "prepareGmailMessage" ||
      toolName === "createCalendarEvent" ||
      toolName === "updateCalendarEvent" ||
      toolName in INLINE_APPROVAL_TOOLS;
    if (part.state === "approval-requested") return !handledByNotch;
    if (part.state === "input-available" || part.state === "input-streaming") return !handledByNotch;
    const output = part.output;
    if (isRecord(output) && output.requiresApproval === true) return true;
    if (isRecord(output) && isRecord(output.workflow) && output.workflow.requiresApproval === true) return true;
    return false;
  });
}

/** Human-readable size, as in a file manager: 4.9 KB, 1.2 MB. */
export function formatFileSize(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}
