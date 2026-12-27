import { createHash } from "node:crypto";

import { createAssistantAlertRecord } from "@/lib/assistant-alerts-store";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS, type WorkChannelConnection } from "@/lib/firebase/schema";
import { listLinkedChannelConnections, sendOwnerChannelMessage } from "@/lib/work/channels";
import { createOwnerChannelNotifier } from "./owner-channels";

/** Notices to the owner on their linked chat channels, tracked with once-only markers in Firestore. */
const channelNotifier = createOwnerChannelNotifier<WorkChannelConnection>({
  listConnections: (userId) => listLinkedChannelConnections(adminDb, userId),
  connectionId: (connection) => connection.id,
  claim: async ({ userId, connection, key }) => {
    const id = `notice_${createHash("sha256").update(key).digest("hex")}`;
    const marker = adminDb.collection(COLLECTIONS.WORK_CHANNEL_MESSAGES).doc(id);
    return adminDb.runTransaction(async (transaction) => {
      if ((await transaction.get(marker)).exists) return false;
      const now = new Date().toISOString();
      transaction.set(marker, {
        id,
        user_id: userId,
        connection_id: connection.id,
        provider: connection.provider,
        direction: "outbound",
        external_message_id: null,
        external_channel_id: connection.agent_link?.channel_id ?? null,
        sender_id: userId,
        text: "",
        payload: { ownerNotice: key.split("\u0000")[0] },
        status: "queued",
        error: null,
        agent_event_id: null,
        created_at: now,
        updated_at: now,
      });
      return true;
    });
  },
  send: (connection, text) => sendOwnerChannelMessage(adminDb, connection, text),
});

export interface OwnerAlertInput {
  /** The owner's Firebase uid. */
  userId: string;
  title: string;
  summary: string;
  messageText: string;
  severity: "info" | "warning" | "success";
  source: string;
  idempotencyKey: string;
  /** Also send it to the owner's linked Telegram/WhatsApp. Off for routine notices. */
  toChannels?: boolean;
}

/**
 * Alerts the owner: always in the notification center (with push), and, for
 * things that need them, on their linked chat channels too. Each notice is sent
 * once. The channel message never throws and never changes the real outcome.
 */
export async function sendOwnerAlert(input: OwnerAlertInput): Promise<unknown> {
  const { toChannels, ...alert } = input;
  const record = await createAssistantAlertRecord({ db: adminDb, ...alert });
  // `record` is null when this alert already existed; the channels have their own once-only markers.
  if (toChannels) {
    await channelNotifier.notify({
      userId: input.userId,
      key: `${input.source}:${input.idempotencyKey}`,
      text: `${input.title}\n${input.messageText}`,
    });
  }
  return record ?? {};
}
