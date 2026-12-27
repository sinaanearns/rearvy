import type { NotchMessagePart } from "./notch-cards";

/**
 * Helpers for reading the dock's chat session. The notch answers an approval
 * card by telling the chat to approve or decline the tool call; the chat then
 * continues on its own, so the outcome is found by watching the tool part.
 */

type MessageLike = { id?: string; role: string; parts: ReadonlyArray<{ type: string }> };

const FINAL_STATES = new Set(["output-available", "output-error", "output-denied"]);

function asPart(part: { type: string }): NotchMessagePart {
  return part as NotchMessagePart;
}

/** The parts of the last assistant message, or none. */
export function latestAssistantParts(messages: readonly MessageLike[]): NotchMessagePart[] {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === "assistant") return messages[index].parts.map(asPart);
  }
  return [];
}

/** The tool part that carries the given approval id, searching newest first. */
export function findToolPartByApprovalId(
  messages: readonly MessageLike[],
  approvalId: string
): NotchMessagePart | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role !== "assistant") continue;
    for (const part of messages[index].parts.map(asPart)) {
      if (part.approval?.id === approvalId) return part;
    }
  }
  return null;
}

export function isFinalToolState(state: string | undefined): boolean {
  return state !== undefined && FINAL_STATES.has(state);
}

export type ApprovalOutcome =
  | { status: "finished"; part: NotchMessagePart }
  | { status: "timeout"; part: NotchMessagePart | null };

/**
 * Waits for an approved (or declined) tool call to reach a final state. The
 * chat resumes asynchronously after the approval response, so there is no
 * single event to await; polling the tool part is the dependable signal.
 */
export async function waitForApprovalOutcome(
  getMessages: () => readonly MessageLike[],
  approvalId: string,
  options: {
    intervalMs?: number;
    timeoutMs?: number;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
  } = {}
): Promise<ApprovalOutcome> {
  const intervalMs = options.intervalMs ?? 300;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const deadline = now() + timeoutMs;

  let part: NotchMessagePart | null = null;
  for (;;) {
    part = findToolPartByApprovalId(getMessages(), approvalId);
    if (part && isFinalToolState(part.state)) return { status: "finished", part };
    if (now() >= deadline) return { status: "timeout", part };
    await sleep(intervalMs);
  }
}

/** Short on-screen answer: the first paragraph, trimmed to a readable length. */
export function toNotchAnswer(text: string, max = 260): string {
  const firstParagraph = text.replace(/\r/g, "").split(/\n{2,}/)[0]?.replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim() ?? "";
  if (firstParagraph.length <= max) return firstParagraph;
  const cut = firstParagraph.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > max * 0.6 ? lastSpace : max).trimEnd()}…`;
}
