import "server-only";

import type { Firestore } from "firebase-admin/firestore";

import type { WorkMission } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import type { Coworker } from "../coworkers/coworker-model";
import { listRecentMissionCycles } from "../mission-cycle-store";
import { listWorkMissions } from "../mission-store";
import { readAgentAttachmentTexts } from "./agent-attachment-storage";
import { describeAgentAttachments } from "./agent-attachments";
import {
  AgentConversationError,
  claimAgentReply,
  listAgentStoredMessages,
  releaseAgentReplyClaim,
  saveAgentReply,
  type AgentStoredMessage,
} from "./agent-conversation";
import { generateDirectAgentReply, type DirectAccessLevel } from "./agent-direct-reply";
import { generateAgentReply } from "./agent-reply";

const log = createServerLogger("AgentReplyService");

export type AgentReplyOutcome =
  | { state: "complete"; reply: AgentStoredMessage }
  | { state: "pending" };

async function ownedContext(db: Firestore, userId: string) {
  const [messages, missions, cycles] = await Promise.all([
    listAgentStoredMessages(db, userId),
    listWorkMissions(db, userId, 100),
    listRecentMissionCycles(db, userId, 100),
  ]);
  return { messages, missions, cycles };
}

/**
 * Produces and saves the agent's reply to one saved user message, exactly once.
 *
 * The same pipeline serves the in-app conversation and every channel that
 * steers it (Slack and others), so a message means the same thing wherever it
 * arrives. A claim lease makes a retried delivery safe: it never calls the
 * model twice for one message, and a failed attempt releases its claim.
 */
export async function answerAgentMessage(input: {
  db: Firestore;
  userId: string;
  userMessage: AgentStoredMessage;
  coworker: Pick<
    Coworker,
    "id" | "name" | "title" | "role" | "ability_ids" | "ai_providers" | "is_default"
  >;
  mission?: WorkMission | null;
  /** Answer in this reply like a normal assistant instead of describing task state. */
  respondDirectly?: boolean;
  accessLevel?: DirectAccessLevel;
  /** Aborted when the owner stops the reply. A stopped reply is never saved and its claim is released. */
  signal?: AbortSignal;
}): Promise<AgentReplyOutcome> {
  const { db, userId, userMessage, coworker } = input;
  const claim = await claimAgentReply(db, userId, userMessage.id);
  if (claim.state === "complete") return { state: "complete", reply: claim.reply };
  if (claim.state === "pending") return { state: "pending" };

  try {
    // Already stopped: do no work at all.
    input.signal?.throwIfAborted();
    const context = await ownedContext(db, userId);
    const attachmentContext = describeAgentAttachments(
      userMessage.attachments,
      await readAgentAttachmentTexts(userId, userMessage.attachments)
    );
    const replyText =
      input.respondDirectly === true && !input.mission
        ? await generateDirectAgentReply({
            adminDb: db,
            userId,
            current: userMessage,
            messages: context.messages,
            coworker,
            attachmentContext,
            accessLevel: input.accessLevel ?? "ask",
            signal: input.signal,
          })
        : await generateAgentReply({
            userId,
            current: userMessage,
            messages: context.messages,
            missions: context.missions,
            cycles: context.cycles,
            coworker,
            attachmentContext,
          });
    // Stop wins even if the model finished a moment before the request closed.
    input.signal?.throwIfAborted();
    if (!replyText) {
      throw new AgentConversationError(
        "Your message was saved, but Rearvy cannot reply right now. Retry shortly.",
        503
      );
    }
    const reply = await saveAgentReply(db, userId, userMessage, claim.token, replyText);
    return reply ? { state: "complete", reply } : { state: "pending" };
  } catch (error) {
    await releaseAgentReplyClaim(db, userMessage.id, claim.token).catch((releaseError) =>
      log.warn("Could not release reply claim:", releaseError)
    );
    throw error;
  }
}
