export const ASK_USER_TOOL_NAME = "askUser";

const MAX_ASK_USER_CHOICES = 6;

export type AskUserChoice = {
  id: string;
  label: string;
  description?: string;
};

export type AskUserResponseStatus = "answered" | "skipped" | "rejected";

export type AskUserAttachmentMetadata = {
  name: string;
  contentType: string;
  size: number;
  kind: "image" | "file";
};

export type AskUserResponse = {
  status: AskUserResponseStatus;
  answer?: string;
  choice?: string;
  attachments?: AskUserAttachmentMetadata[];
  respondedAt: string;
};

export type PendingAskUserQuestion = {
  toolCallId: string;
  choices: AskUserChoice[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function firstString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return "";
}

function getToolName(part: Record<string, unknown>) {
  if (typeof part.toolName === "string" && part.toolName.trim()) {
    return part.toolName.trim();
  }

  return typeof part.type === "string" && part.type.startsWith("tool-")
    ? part.type.slice("tool-".length)
    : "";
}

export function isAskUserToolPart(part: unknown): part is Record<string, unknown> {
  return (
    isRecord(part) &&
    typeof part.type === "string" &&
    (part.type === "dynamic-tool" || part.type.startsWith("tool-")) &&
    getToolName(part) === ASK_USER_TOOL_NAME
  );
}

export function readAskUserChoices(value: unknown): AskUserChoice[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item, index): AskUserChoice | null => {
      if (typeof item === "string" && item.trim()) {
        return { id: item.trim(), label: item.trim() };
      }

      if (!isRecord(item)) {
        return null;
      }

      const label = firstString(item.label, item.title, item.id);
      if (!label) {
        return null;
      }

      const description = firstString(item.description);
      return {
        id: firstString(item.id, label) || `choice-${index + 1}`,
        label,
        ...(description ? { description } : {}),
      };
    })
    .filter((choice): choice is AskUserChoice => choice !== null)
    .slice(0, MAX_ASK_USER_CHOICES);
}

/**
 * The question the user can answer right now: an askUser call in the newest
 * message whose question is fully written and has no reply yet.
 */
export function findPendingAskUserQuestion(
  messages: readonly unknown[]
): PendingAskUserQuestion | null {
  const message = messages[messages.length - 1];
  if (!isRecord(message) || message.role !== "assistant" || !Array.isArray(message.parts)) {
    return null;
  }

  for (const part of message.parts) {
    if (
      !isAskUserToolPart(part) ||
      part.state !== "input-available" ||
      part.output !== undefined
    ) {
      continue;
    }

    const toolCallId = firstString(part.toolCallId);
    if (!toolCallId) {
      continue;
    }

    const input = isRecord(part.input) ? part.input : {};
    return { toolCallId, choices: readAskUserChoices(input.choices) };
  }

  return null;
}

function normalizeForMatch(value: string) {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.!?)]+$/, "")
    .toLowerCase();
}

/**
 * A reply typed in the chat box picks an option when it is exactly that
 * option's number, id, or label; anything else is the user's own answer.
 */
export function matchAskUserChoice(
  text: string,
  choices: readonly AskUserChoice[]
): AskUserChoice | null {
  const reply = normalizeForMatch(text);
  if (!reply) {
    return null;
  }

  if (/^\d+$/.test(reply)) {
    return choices[Number(reply) - 1] ?? null;
  }

  return (
    choices.find(
      (choice) =>
        normalizeForMatch(choice.label) === reply ||
        normalizeForMatch(choice.id) === reply
    ) ?? null
  );
}

export function buildAskUserResponse(params: {
  status: AskUserResponseStatus;
  answer?: string;
  choice?: string;
  attachments?: AskUserAttachmentMetadata[];
  respondedAt?: Date;
}): AskUserResponse {
  const answer = params.answer?.trim();
  const choice = params.choice?.trim();

  return {
    status: params.status,
    ...(answer ? { answer } : {}),
    ...(choice ? { choice } : {}),
    ...(params.attachments && params.attachments.length > 0
      ? { attachments: params.attachments }
      : {}),
    respondedAt: (params.respondedAt ?? new Date()).toISOString(),
  };
}

/**
 * The reply sent when the user picks an option. `answer` carries the option
 * label, or the note the user typed alongside it, so the model reads words
 * rather than only an id.
 */
export function buildAskUserChoiceResponse(
  choice: AskUserChoice,
  options: {
    note?: string;
    attachments?: AskUserAttachmentMetadata[];
    respondedAt?: Date;
  } = {}
): AskUserResponse {
  return buildAskUserResponse({
    status: "answered",
    choice: choice.id,
    answer: options.note?.trim() || choice.label,
    attachments: options.attachments,
    respondedAt: options.respondedAt,
  });
}

/** The reply sent when the user answers from the chat box instead of the card. */
export function buildTypedAskUserResponse(
  text: string,
  choices: readonly AskUserChoice[],
  respondedAt?: Date
): AskUserResponse {
  const choice = matchAskUserChoice(text, choices);
  return choice
    ? buildAskUserChoiceResponse(choice, { respondedAt })
    : buildAskUserResponse({ status: "answered", answer: text, respondedAt });
}
