import "server-only";

import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { invalidateAssistantAlertCache } from "@/lib/assistant-alerts-cache";
import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  clampAssistantMessage,
  type AssistantAlertEvidence,
  type AssistantAlertInput,
  type AssistantAlertRecord,
  type AssistantAlertSuggestion,
  type AssistantAlertSeverity,
} from "@/lib/assistant-alerts";

export type {
  AssistantAlertEvidence,
  AssistantAlertInput,
  AssistantAlertRecord,
  AssistantAlertSuggestion,
  AssistantAlertSeverity,
};

type ChatRecord = {
  user_id?: string;
  participant_ids?: string[];
  project_id?: string | null;
  title?: string | null;
};

export class AssistantAlertStoreError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = "AssistantAlertStoreError";
    this.status = status;
  }
}

/** Only present when supplied, so alerts without suggestion metadata are stored exactly as before. */
function suggestionFields(source: { evidence?: AssistantAlertEvidence[]; suggestion?: AssistantAlertSuggestion }) {
  return {
    ...(source.evidence && source.evidence.length > 0 ? { evidence: source.evidence } : {}),
    ...(source.suggestion ? { suggestion: source.suggestion } : {}),
  };
}

function nowIso() {
  return new Date().toISOString();
}

function normalizeSeverity(value: unknown): AssistantAlertSeverity {
  return value === "warning" || value === "success" ? value : "info";
}

async function assertChatAccess(params: {
  db: Firestore;
  userId: string;
  chatId: string;
  projectId: string | null;
}) {
  const chatRef = params.db.collection(COLLECTIONS.CHATS).doc(params.chatId);
  const chatSnap = await chatRef.get();

  if (!chatSnap.exists) {
    return { chatRef, exists: false, chat: null as ChatRecord | null };
  }

  const chat = chatSnap.data() as ChatRecord | undefined;
  const isOwner = chat?.user_id === params.userId;
  const isParticipant =
    Array.isArray(chat?.participant_ids) &&
    chat.participant_ids.includes(params.userId);

  if (!isOwner && !isParticipant) {
    throw new AssistantAlertStoreError("Unauthorized chat", 403);
  }

  if (params.projectId && chat?.project_id !== params.projectId) {
    throw new AssistantAlertStoreError("Chat/project mismatch", 400);
  }

  return { chatRef, exists: true, chat: chat ?? null };
}

/**
 * Sends the alert to the user's registered devices. Delivery is best-effort and
 * loaded lazily: the alert is already stored, and a messaging fault must never
 * fail the work that raised it.
 */
async function deliverAlertPush(alert: AssistantAlertRecord) {
  if (process.env.NODE_ENV === "test") return;
  try {
    const { sendAlertPush } = await import("@/lib/notifications/push-store");
    await sendAlertPush(alert);
  } catch {
    // The notification center still shows the alert without a push.
  }
}

export async function createAssistantAlertRecord(params: {
  db: Firestore;
  userId: string;
  projectId?: string | null;
  chatId?: string | null;
  messageId?: string | null;
  title: string;
  summary: string;
  messageText: string;
  severity?: AssistantAlertSeverity;
  source?: string;
  evidence?: AssistantAlertEvidence[];
  suggestion?: AssistantAlertSuggestion;
  /** A durable event key keeps worker retries from sending the same alert twice. */
  idempotencyKey?: string;
  deliverPush?: (alert: AssistantAlertRecord) => Promise<void>;
}) {
  const createdAt = nowIso();
  const alertRef = params.idempotencyKey
    ? params.db.collection(COLLECTIONS.ASSISTANT_ALERTS).doc(
        `alert_${createHash("sha256")
          .update(params.userId).update("\0")
          .update(params.source ?? "proactive-assistant").update("\0")
          .update(params.idempotencyKey)
          .digest("hex")}`
      )
    : params.db.collection(COLLECTIONS.ASSISTANT_ALERTS).doc();
  const messageText = clampAssistantMessage(params.messageText, 220);
  const alert = {
    user_id: params.userId,
    chat_id: params.chatId ?? null,
    project_id: params.projectId ?? null,
    message_id: params.messageId ?? null,
    title: params.title,
    summary: params.summary,
    message_text: messageText,
    severity: normalizeSeverity(params.severity),
    source: params.source ?? "proactive-assistant",
    is_read: false,
    read_at: null,
    created_at: createdAt,
    updated_at: createdAt,
    ...suggestionFields(params),
  };

  if (params.idempotencyKey) {
    const created = await params.db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(alertRef);
      if (snapshot.exists) {
        if (snapshot.data()?.user_id !== params.userId) {
          throw new AssistantAlertStoreError("Alert id conflict.", 409);
        }
        return false;
      }
      transaction.set(alertRef, alert);
      return true;
    });
    if (!created) return null;
  } else {
    await alertRef.set(alert);
  }
  const record = { id: alertRef.id, ...alert };
  invalidateAssistantAlertCache(params.userId);
  await (params.deliverPush ?? deliverAlertPush)(record);
  return record;
}

export async function createAssistantAlertWithMessage(params: {
  db: Firestore;
  userId: string;
  input: AssistantAlertInput;
}) {
  const createdAt = nowIso();
  const projectId = params.input.projectId ?? null;
  const chatId = params.input.chatId ?? crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const assistantText = clampAssistantMessage(params.input.messageText, 220);
  const { chatRef, exists } = await assertChatAccess({
    db: params.db,
    userId: params.userId,
    chatId,
    projectId,
  });

  const batch = params.db.batch();

  if (!exists) {
    batch.set(chatRef, {
      user_id: params.userId,
      participant_ids: [params.userId],
      project_id: projectId,
      agent_id: null,
      title: params.input.title,
      is_archived: false,
      is_pinned: false,
      is_group: false,
      created_at: createdAt,
      updated_at: createdAt,
    });
  } else {
    batch.update(chatRef, {
      title: params.input.title,
      updated_at: createdAt,
    });
  }

  const messageRef = params.db.collection(COLLECTIONS.MESSAGES).doc(messageId);
  batch.set(messageRef, {
    chat_id: chatId,
    role: "assistant",
    content: assistantText,
    parts: [{ type: "text", text: assistantText }],
    tool_invocations: null,
    metadata: {
      proactiveAlert: true,
      proactiveAlertSeverity: normalizeSeverity(params.input.severity),
      proactiveAlertSource: params.input.source ?? "proactive-assistant",
      proactiveAlertSummary: params.input.summary,
    },
    created_at: createdAt,
  });

  const alertRef = params.db.collection(COLLECTIONS.ASSISTANT_ALERTS).doc();
  const alert = {
    user_id: params.userId,
    chat_id: chatId,
    project_id: projectId,
    message_id: messageId,
    title: params.input.title,
    summary: params.input.summary,
    message_text: assistantText,
    severity: normalizeSeverity(params.input.severity),
    source: params.input.source ?? "proactive-assistant",
    is_read: false,
    read_at: null,
    created_at: createdAt,
    updated_at: createdAt,
    ...suggestionFields(params.input),
  };
  batch.set(alertRef, alert);

  await batch.commit();
  invalidateAssistantAlertCache(params.userId);
  await deliverAlertPush({ id: alertRef.id, ...alert });

  return {
    chatId,
    messageId,
    alertId: alertRef.id,
    assistantText,
  };
}
