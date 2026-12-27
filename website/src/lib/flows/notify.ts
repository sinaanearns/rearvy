import type { Firestore } from "firebase-admin/firestore";

import { createAssistantAlertRecord } from "@/lib/assistant-alerts-store";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { nowIso, shortHash } from "./store";
import type { NotifyGateway, NotifyMessage } from "./services-types";

const log = createServerLogger("FlowNotify");

/**
 * Delivers an automation's message to its owner inside Rearvy chat: the chat
 * the automation was built in when it still exists, otherwise a single
 * "Automation updates" chat. The message id comes from the dedupe key, so a
 * retried node or run posts at most once.
 */
export function createNotifyGateway(db: Firestore, userId: string): NotifyGateway {
  async function resolveChat(requested: string | null): Promise<string> {
    if (requested) {
      const snapshot = await db.collection(COLLECTIONS.CHATS).doc(requested).get();
      const data = snapshot.data();
      if (
        snapshot.exists &&
        data &&
        (data.user_id === userId || (Array.isArray(data.participant_ids) && data.participant_ids.includes(userId)))
      ) {
        return requested;
      }
    }
    const fallback = `automation_updates_${userId}`;
    const ref = db.collection(COLLECTIONS.CHATS).doc(fallback);
    const existing = await ref.get();
    if (!existing.exists) {
      const now = nowIso();
      await ref.set({
        user_id: userId,
        participant_ids: [userId],
        project_id: null,
        agent_id: null,
        title: "Automation updates",
        is_archived: false,
        is_pinned: false,
        is_group: false,
        created_at: now,
        updated_at: now,
      });
    }
    return fallback;
  }

  return {
    async send(message: NotifyMessage) {
      const chatId = await resolveChat(message.chatId);
      const messageId = `flow_${shortHash(userId, message.dedupeKey)}`;
      const text = `**${message.title}**\n\n${message.message}`.slice(0, 6000);
      const now = nowIso();
      const messageRef = db.collection(COLLECTIONS.MESSAGES).doc(messageId);
      const created = await db.runTransaction(async (transaction) => {
        const snapshot = await transaction.get(messageRef);
        if (snapshot.exists) return false;
        transaction.set(messageRef, {
          chat_id: chatId,
          role: "assistant",
          content: text,
          parts: [{ type: "text", text }],
          tool_invocations: null,
          metadata: {
            proactiveAlert: true,
            proactiveAlertSeverity: message.severity,
            proactiveAlertSource: "automations",
            proactiveAlertSummary: message.title,
            automation: {
              flowId: message.flowId,
              flowName: message.flowName,
              runId: message.runId,
              node: message.nodeName,
            },
          },
          created_at: now,
        });
        return true;
      });
      if (!created) return { delivered: false, chatId, messageId };
      await db.collection(COLLECTIONS.CHATS).doc(chatId).set({ updated_at: now }, { merge: true });
      try {
        await createAssistantAlertRecord({
          db,
          userId,
          chatId,
          messageId,
          title: message.title.slice(0, 120),
          summary: message.message.slice(0, 220),
          messageText: message.message,
          severity: message.severity,
          source: "automations",
          idempotencyKey: message.dedupeKey,
        });
      } catch (error) {
        // The chat message is the delivery; a failed push or alert row must not fail the run.
        log.warn("Could not record the automation alert:", error);
      }
      return { delivered: true, chatId, messageId };
    },
  };
}
