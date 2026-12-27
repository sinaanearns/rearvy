import "server-only";

import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { checkChatRateLimit } from "@/lib/chat/rate-limit";
import { COLLECTIONS, type WorkChannelProvider } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import {
  findLinkedConnectionForSender,
  getChannelConnection,
  sendOwnerChannelMessage,
  type NormalizedInboundMessage,
} from "../channels";
import { ensureDefaultCoworker } from "../coworkers/coworker-store";
import { listPendingMissionActionRequests } from "../mission-action-store";
import { getWorkMission } from "../mission-store";
import { WorkMissionValidationError } from "../missions";
import { reviewAndResumeMissionAction } from "./agent-approval-flow";
import { completeChannelLink } from "./agent-channel-link";
import { handleOwnerChannelText, type ChannelBridgeDeps } from "./agent-channel-bridge";
import { saveAgentUserMessage } from "./agent-conversation";
import { ensureAgentProfile } from "./agent-profile";
import { answerAgentMessage } from "./agent-reply-service";

const log = createServerLogger("AgentChannelService");

const LINKED_WELCOME =
  "You are linked. Message me here any time and I will answer like I do in the app. When I need your OK I will ask here, and you can reply with the code I give you.";
const RATE_LIMITED = "You are sending messages faster than I can keep up with. Please wait a moment.";

/** The real stores and services behind the bridge's rules. */
export function createChannelBridgeDeps(db: Firestore): ChannelBridgeDeps {
  return {
    async listPending(userId) {
      const now = Date.now();
      const requests = await listPendingMissionActionRequests(db, userId);
      return requests.filter((request) => {
        const expires = Date.parse(request.expires_at);
        return request.status === "pending" && (!Number.isFinite(expires) || expires > now);
      });
    },
    async missionTitle(userId, missionId) {
      return (await getWorkMission(db, userId, missionId))?.title ?? null;
    },
    async review(userId, input) {
      try {
        const result = await reviewAndResumeMissionAction(db, userId, input);
        return result ? { ok: true } : null;
      } catch (error) {
        if (error instanceof WorkMissionValidationError) return { ok: false, reason: error.message };
        throw error;
      }
    },
    async converse(userId, input) {
      await ensureAgentProfile(db, userId);
      const coworker = await ensureDefaultCoworker(db, userId, { tenantId: userId });
      const userMessage = await saveAgentUserMessage(db, userId, {
        clientId: input.clientId,
        text: input.text,
        coworkerId: coworker.id,
      });
      // A chat channel never gets Full access: that choice is made in the app, on screen.
      const outcome = await answerAgentMessage({
        db,
        userId,
        userMessage,
        coworker,
        respondDirectly: true,
        accessLevel: "ask",
      });
      return outcome.state === "complete" ? outcome.reply.text : null;
    },
  };
}

/**
 * Spends link codes found in inbound messages. A message that carried a valid
 * code links its sender to the connection it was issued for, and is consumed
 * here so the code is never stored or acted on as an instruction.
 */
export async function consumeLinkCodes(
  db: Firestore,
  provider: WorkChannelProvider,
  messages: NormalizedInboundMessage[]
) {
  const remaining: NormalizedInboundMessage[] = [];
  const linked: Array<{ userId: string; connectionId: string }> = [];
  for (const message of messages) {
    const result = await completeChannelLink(db, provider, message).catch((error) => {
      log.warn("Could not complete a channel link:", error);
      return null;
    });
    if (result) linked.push(result);
    else remaining.push(message);
  }
  return { remaining, linked };
}

export async function announceLinkedChannels(
  db: Firestore,
  linked: Array<{ userId: string; connectionId: string }>
) {
  for (const { userId, connectionId } of linked) {
    const connection = await getChannelConnection(db, userId, connectionId);
    if (connection) await sendOwnerChannelMessage(db, connection, LINKED_WELCOME);
  }
}

/** One marker per provider message, so a redelivered webhook is answered once. */
async function claimInboundMessage(db: Firestore, provider: WorkChannelProvider, message: NormalizedInboundMessage) {
  if (!message.externalMessageId) return true;
  const id = `bridge_${createHash("sha256").update(`${provider}\0${message.externalChannelId}\0${message.externalMessageId}`).digest("hex")}`;
  const ref = db.collection(COLLECTIONS.WORK_CHANNEL_MESSAGES).doc(id);
  const now = new Date().toISOString();
  return db.runTransaction(async (transaction) => {
    if ((await transaction.get(ref)).exists) return false;
    transaction.set(ref, {
      id,
      user_id: "bridge",
      connection_id: null,
      provider,
      direction: "inbound",
      external_message_id: message.externalMessageId,
      external_channel_id: message.externalChannelId,
      sender_id: message.senderId,
      text: "",
      payload: { bridge: true },
      status: "received",
      error: null,
      agent_event_id: null,
      created_at: now,
      updated_at: now,
    });
    return true;
  });
}

/**
 * Answers messages from linked owners. Messages from anyone else, including
 * other people in the same channel, are left alone.
 */
export async function processLinkedChannelMessages(
  db: Firestore,
  provider: WorkChannelProvider,
  messages: NormalizedInboundMessage[],
  deps: ChannelBridgeDeps = createChannelBridgeDeps(db)
) {
  for (const message of messages) {
    const text = message.text?.trim();
    if (!text) continue;
    try {
      const connection = await findLinkedConnectionForSender(db, provider, message);
      if (!connection) continue;
      if (!(await claimInboundMessage(db, provider, message))) continue;
      const rate = await checkChatRateLimit(`channel:${connection.user_id}`);
      const reply = rate.allowed
        ? await handleOwnerChannelText(deps, connection.user_id, {
            id: `${provider}:${message.externalChannelId}:${message.externalMessageId ?? createHash("sha256").update(text).digest("hex")}`,
            text,
          })
        : RATE_LIMITED;
      await sendOwnerChannelMessage(db, connection, reply);
    } catch (error) {
      log.error("Could not answer a linked channel message:", error);
    }
  }
}
