import { createHash } from "node:crypto";

import type { WorkActionRequest, WorkMissionRiskClass } from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";

/**
 * Talking to your agent from a chat app.
 *
 * Both Muse and Instinct are reached by messaging, because that is where people
 * already are. Here the owner links an account in WhatsApp, Telegram, Slack,
 * Discord or another connected channel (see `agent-channel-link.ts`), and from
 * then on a message from that account is a message to their agent, answered by
 * the same pipeline as the in-app conversation, always under "Ask first".
 *
 * Approvals can be given in the same chat, but only for the exact action named
 * in the message. Every waiting action has a short code, the prompt quotes what
 * it will do, and a decision names the code. Anything involving money,
 * deletion, credentials or administration is never approved from a chat: the
 * owner is sent to the app, where the full detail is on screen.
 */

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 4;

/** Risk classes a chat reply may approve. Everything else is reviewed in the app. */
const CHAT_APPROVABLE_RISKS: ReadonlySet<WorkMissionRiskClass> = new Set(["read", "draft", "write", "publish"]);

export function isApprovableFromChat(risk: WorkMissionRiskClass) {
  return CHAT_APPROVABLE_RISKS.has(risk);
}

/** A stable id in the shape the conversation store requires, derived from the provider's message id. */
export function deterministicClientId(seed: string) {
  const hex = createHash("sha256").update(seed).digest("hex");
  const variant = "89ab"[parseInt(hex[16], 16) % 4];
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The short code the owner types back to name one waiting action. */
export function approvalCode(requestId: string) {
  const digest = createHash("sha256").update("approval-code\0").update(requestId).digest();
  let code = "";
  for (let index = 0; index < CODE_LENGTH; index += 1) {
    code += CODE_ALPHABET[digest[index] % CODE_ALPHABET.length];
  }
  return code;
}

export type OwnerCommand =
  | { kind: "approve" | "reject"; code: string | null; explicit: boolean }
  | { kind: "message" };

// Formal verbs may name a code ("approve K7Q2"); casual ones ("yes", "no") never do, so a
// conversational "yes sure" cannot be mistaken for a code.
const FORMAL_APPROVE = "approve|approved|allow|confirm";
const FORMAL_REJECT = "reject|rejected|deny|decline";
const CASUAL_APPROVE = "yes|y|yep|yeah|ok|okay|go ahead|do it";
const CASUAL_REJECT = "no|n|nope";
const THUMBS_UP = /^(?:👍|✅|👌)[\u{1F3FB}-\u{1F3FF}️]*$/u;
const THUMBS_DOWN = /^(?:👎|❌|🚫)[\u{1F3FB}-\u{1F3FF}️]*$/u;
const FORMAL = new RegExp(
  `^(?:(${FORMAL_APPROVE})|(${FORMAL_REJECT}))(?:\\s+([A-Za-z0-9]{${CODE_LENGTH}}))?[.!]*$`,
  "i"
);
const CASUAL = new RegExp(`^(?:(${CASUAL_APPROVE})|(${CASUAL_REJECT}))[.!]*$`, "i");

/**
 * Reads an approve or reject reply. A bare "yes" or thumbs-up is only a decision
 * if something is waiting (the caller decides), so it is flagged as not explicit
 * and falls back to being an ordinary message when nothing is. A reply that
 * names a code is always a decision.
 */
export function parseOwnerCommand(text: string): OwnerCommand {
  const value = text.trim();
  if (!value || value.length > 40) return { kind: "message" };
  if (THUMBS_UP.test(value)) return { kind: "approve", code: null, explicit: false };
  if (THUMBS_DOWN.test(value)) return { kind: "reject", code: null, explicit: false };
  const formal = FORMAL.exec(value);
  if (formal) {
    const code = formal[3] ? formal[3].toUpperCase() : null;
    return { kind: formal[1] ? "approve" : "reject", code, explicit: code !== null };
  }
  const casual = CASUAL.exec(value);
  if (casual) return { kind: casual[1] ? "approve" : "reject", code: null, explicit: false };
  return { kind: "message" };
}

type ActionSummaryInput = Pick<
  WorkActionRequest,
  "tool_name" | "mcp_server_id" | "operation_name" | "risk" | "destination" | "action_payload" | "reason"
>;

const PREVIEW_KEYS = ["subject", "title", "text", "body", "message", "content", "task", "query", "summary"];

function preview(payload: Record<string, unknown>) {
  const args = payload && typeof payload === "object" && typeof payload.arguments === "object" && payload.arguments
    ? (payload.arguments as Record<string, unknown>)
    : payload;
  const parts: string[] = [];
  for (const key of PREVIEW_KEYS) {
    const value = args?.[key];
    if (typeof value === "string" && value.trim()) {
      parts.push(`${key}: ${value.trim().replace(/\s+/g, " ").slice(0, 240)}`);
    }
    if (parts.length >= 2) break;
  }
  return parts;
}

function humanizeTool(request: ActionSummaryInput) {
  const raw = request.tool_name ?? `${request.mcp_server_id ?? "connector"}/${request.operation_name ?? "action"}`;
  return raw.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_/]+/g, " ").toLowerCase();
}

/** The message that asks the owner to decide, quoting what the action will do. */
export function formatApprovalPrompt(request: WorkActionRequest, missionTitle: string | null) {
  const code = approvalCode(request.id);
  const lines = [
    `Rearvy needs your OK${missionTitle ? ` for "${missionTitle.slice(0, 80)}"` : ""}.`,
    `It wants to: ${humanizeTool(request)}${request.destination ? ` → ${request.destination.slice(0, 200)}` : ""}`,
    ...preview(request.action_payload),
  ];
  if (request.reason) lines.push(`Why you are being asked: ${request.reason.slice(0, 300)}`);
  if (isApprovableFromChat(request.risk)) {
    lines.push(`Reply "approve ${code}" to allow it, or "reject ${code}" to stop it.`);
  } else {
    lines.push(
      `This one involves ${request.risk} access, so it can only be approved in the Rearvy app. You can still reply "reject ${code}" to stop it.`
    );
  }
  return redactSensitiveMemoryText(lines.join("\n"));
}

export type ChannelBridgeDeps = {
  listPending(userId: string): Promise<WorkActionRequest[]>;
  missionTitle(userId: string, missionId: string): Promise<string | null>;
  review(
    userId: string,
    input: { missionId: string; requestId: string; action: "approve" | "reject" }
  ): Promise<{ ok: true } | { ok: false; reason: string } | null>;
  converse(userId: string, input: { clientId: string; text: string }): Promise<string | null>;
};

const BUSY = "I could not answer just now. Please try again in a moment.";

function listWaiting(requests: WorkActionRequest[]) {
  return requests
    .slice(0, 5)
    .map((request) => `• ${approvalCode(request.id)}: ${humanizeTool(request)}${request.destination ? ` → ${request.destination.slice(0, 80)}` : ""}`)
    .join("\n");
}

/**
 * Decides what to do with one message from a linked owner and returns the reply
 * to send back. Pure with respect to its dependencies, so the rules about who
 * and what a chat reply may approve are tested without any network.
 */
export async function handleOwnerChannelText(
  deps: ChannelBridgeDeps,
  userId: string,
  message: { id: string; text: string }
): Promise<string> {
  const command = parseOwnerCommand(message.text);
  if (command.kind !== "message") {
    const pending = await deps.listPending(userId);
    const decisionWord = command.kind === "approve" ? "approve" : "reject";

    if (pending.length === 0) {
      // "yes" with nothing waiting is just part of a conversation.
      if (!command.explicit) return converse(deps, userId, message);
      return "Nothing is waiting for your approval right now.";
    }

    let target: WorkActionRequest | undefined;
    if (command.code) {
      target = pending.find((request) => approvalCode(request.id) === command.code);
      if (!target) return `I could not find an approval with the code ${command.code}. It may have been handled already.`;
    } else if (pending.length === 1) {
      target = pending[0];
    } else {
      return `Several things are waiting. Reply "${decisionWord} CODE" for the one you mean:\n${listWaiting(pending)}`;
    }

    if (command.kind === "approve" && !isApprovableFromChat(target.risk)) {
      return `That one involves ${target.risk} access, so it can only be approved in the Rearvy app, where you can see everything it will do. You can reply "reject ${approvalCode(target.id)}" to stop it.`;
    }

    const outcome = await deps.review(userId, {
      missionId: target.mission_id,
      requestId: target.id,
      action: command.kind,
    });
    if (!outcome) return "I could not find that approval. It may have been handled already.";
    if (!outcome.ok) return `That approval is no longer valid: ${outcome.reason}`;
    return command.kind === "approve"
      ? "Approved. I am carrying on with it."
      : "Rejected. I will not do that, and I will carry on with the rest.";
  }
  return converse(deps, userId, message);
}

async function converse(deps: ChannelBridgeDeps, userId: string, message: { id: string; text: string }) {
  const text = message.text.trim().slice(0, 4_000);
  if (!text) return BUSY;
  const reply = await deps.converse(userId, { clientId: deterministicClientId(message.id), text });
  return reply?.trim() || BUSY;
}
