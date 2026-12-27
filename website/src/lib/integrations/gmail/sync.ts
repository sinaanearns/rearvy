import { Firestore } from "firebase-admin/firestore";
import {
  GmailConfig,
  ensureValidToken,
  fetchThreads,
  fetchThreadDetails,
  extractTextBody,
  getHeader,
} from "./client";
import { COLLECTIONS, GmailMessage, GmailThread } from "@/lib/firebase/schema";
import { safeDocId } from "@/lib/firebase/doc-utils";
import { createServerLogger } from "@/lib/server-logger";
import { createAssistantAlertRecord } from "@/lib/assistant-alerts-store";
import {
  generateGmailRealEstateSuggestions,
  type GmailInquiryMessage,
  type GenerateGmailInquirySuggestionsResult,
} from "@/lib/real-estate/gmail-inquiry";

const log = createServerLogger("GmailSync");

const MAX_THREADS_PER_SYNC = 50; // Keep it small to avoid hitting API limits or timeouts
const MAX_INQUIRY_MESSAGES_PER_THREAD = 10;
const MAX_INQUIRY_BODY_CHARS = 12_000;

export async function runFullSync(
  adminDb: Firestore,
  userId: string,
  integrationId: string,
  config: GmailConfig
) {
  // 1. Ensure token is valid
  const accessToken = await ensureValidToken(adminDb, integrationId, config);
  const activeConfig = { ...config, accessToken };

  // 2. Fetch integration cursor
  const integrationRef = adminDb.collection(COLLECTIONS.INTEGRATIONS).doc(integrationId);

  // We use historyId for incremental sync if available, but for now we'll just do a basic pageToken/time-based sync
  // Actually, Gmail API requires historyId for efficient syncs, but threads.list is easier for initial MVP.
  // We'll just fetch the latest N threads.
  
  const { threads: rawThreads } = await fetchThreads(activeConfig, MAX_THREADS_PER_SYNC);

  let syncedThreadsCount = 0;
  let syncedMessagesCount = 0;
  const incomingMessages: GmailInquiryMessage[] = [];

  let batch = adminDb.batch();
  let batchSize = 0;

  const flushBatch = async () => {
    if (batchSize > 0) {
      await batch.commit();
      batch = adminDb.batch();
      batchSize = 0;
    }
  };

  for (const rawThread of rawThreads) {
    try {
      const threadDetails = await fetchThreadDetails(activeConfig, rawThread.id);
      if (!threadDetails || !threadDetails.messages) continue;

      const messages = threadDetails.messages;
      if (messages.length === 0) continue;

      // Extract thread level info
      const lastMessage = messages[messages.length - 1];
      const internalDate = parseInt(lastMessage.internalDate, 10);
      const lastMessageAt = new Date(internalDate).toISOString();

      const threadDocRef = adminDb
        .collection(COLLECTIONS.GMAIL_THREADS)
        .doc(safeDocId(integrationId, rawThread.id));

      const threadData: GmailThread = {
        id: safeDocId(integrationId, rawThread.id),
        user_id: userId,
        integration_id: integrationId,
        external_id: rawThread.id,
        last_message_at: lastMessageAt,
        message_count: messages.length,
        snippet: threadDetails.snippet || rawThread.snippet,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      batch.set(threadDocRef, threadData, { merge: true });
      batchSize++;
      syncedThreadsCount++;

      // Process messages
      const threadIncomingMessages: GmailInquiryMessage[] = [];
      for (const msg of messages) {
        const msgDate = new Date(parseInt(msg.internalDate, 10)).toISOString();
        const headers = msg.payload?.headers || [];
        
        const subject = getHeader(headers, "Subject");
        const from = getHeader(headers, "From");
        const toStr = getHeader(headers, "To");
        const to = toStr ? toStr.split(",").map((s) => s.trim()) : [];
        const messageIdHeader = getHeader(headers, "Message-ID") || null;
        const referencesHeader = getHeader(headers, "References") || null;

        const bodyText = extractTextBody(msg.payload);

        const msgDocRef = adminDb
          .collection(COLLECTIONS.GMAIL_MESSAGES)
          .doc(safeDocId(integrationId, msg.id));

        // Only create if it doesn't exist to preserve classification data
        const msgSnap = await msgDocRef.get();
        if (!msgSnap.exists) {
          const messageData: GmailMessage = {
            id: safeDocId(integrationId, msg.id),
            user_id: userId,
            integration_id: integrationId,
            external_id: msg.id,
            thread_id: rawThread.id,
            from,
            to,
            subject,
            snippet: msg.snippet,
            body_text: bodyText,
            message_id_header: messageIdHeader,
            references_header: referencesHeader,
            received_at: msgDate,

            // Classification fields (to be filled by AI pipeline)
            category: null,
            intent_signals: [],
            sentiment: null,

            // Attribution fields
            order_id: null,
            customer_id: null,

            processed_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };

          batch.set(msgDocRef, messageData);
          batchSize++;
          syncedMessagesCount++;
        } else if (messageIdHeader || referencesHeader) {
          // Backfill reply-threading metadata without replacing AI
          // classification or real-estate attribution added after sync.
          batch.set(
            msgDocRef,
            {
              message_id_header: messageIdHeader,
              references_header: referencesHeader,
              updated_at: new Date().toISOString(),
            },
            { merge: true }
          );
          batchSize++;
        }
        if (msg.labelIds.includes("INBOX")) {
          threadIncomingMessages.push({
            integrationId,
            externalThreadId: rawThread.id,
            externalMessageId: msg.id,
            from,
            subject,
            bodyText: bodyText.slice(0, MAX_INQUIRY_BODY_CHARS),
            receivedAt: msgDate,
          });
        }
      }
      incomingMessages.push(
        ...threadIncomingMessages
          .sort(
            (a, b) =>
              new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime()
          )
          .slice(-MAX_INQUIRY_MESSAGES_PER_THREAD)
      );

      if (batchSize >= 400) {
        await flushBatch();
      }

    } catch (error) {
      log.error("Failed to process Gmail thread:", { threadId: rawThread.id, error });
    }
  }

  await flushBatch();

  let inquirySuggestions: GenerateGmailInquirySuggestionsResult = {
    analyzed: incomingMessages.length,
    detected: 0,
    created: 0,
    updated: 0,
    reopened: 0,
    workspaceId: null,
    skippedReason: null,
  };
  try {
    inquirySuggestions = await generateGmailRealEstateSuggestions({
      db: adminDb,
      userId,
      messages: incomingMessages,
    });
    const actionableCount =
      inquirySuggestions.created +
      inquirySuggestions.updated +
      inquirySuggestions.reopened;
    if (actionableCount > 0) {
      try {
        await createAssistantAlertRecord({
          db: adminDb,
          userId,
          title: "Real estate inquiries need review",
          summary: `${actionableCount} Gmail conversation${actionableCount === 1 ? "" : "s"} matched real estate activity.`,
          messageText:
            "Rearvy found Gmail inquiry and entity-link suggestions. Ask to review real estate inbox suggestions before accepting or dismissing them.",
          severity: "info",
          source: "real-estate-gmail-inquiry",
        });
      } catch (alertError) {
        log.warn("Failed to create Gmail inquiry alert:", alertError);
      }
    }
  } catch (inquiryError) {
    log.warn("Gmail real-estate inquiry detection failed after sync:", inquiryError);
    inquirySuggestions = {
      ...inquirySuggestions,
      skippedReason:
        inquiryError instanceof Error
          ? inquiryError.message
          : "Inquiry detection failed.",
    };
  }

  // Update integration sync status
  await integrationRef.update({
    last_synced_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });

  return {
    threads: syncedThreadsCount,
    messages: syncedMessagesCount,
    inquirySuggestions,
  };
}
