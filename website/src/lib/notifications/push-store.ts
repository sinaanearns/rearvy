import { getMessaging } from "firebase-admin/messaging";

import type { AssistantAlertRecord } from "@/lib/assistant-alerts";
import { buildAssistantAlertHref } from "@/lib/assistant-alerts";
import { adminDb } from "@/lib/firebase/admin";
import { safeDocId } from "@/lib/firebase/doc-utils";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import {
  buildPushMessage,
  buildPushDeliveryMessages,
  DEFAULT_NOTIFICATION_PREFERENCES,
  normalizeNotificationPreferences,
  normalizePushToken,
  shouldSendPush,
  tokensToPrune,
  withAgentNotifications,
  type NotificationPreferences,
  type PushToken,
} from "./push";

/**
 * Storage and delivery for push notifications.
 *
 * Delivery is deliberately best-effort: a notification that fails to send must
 * never break the work that produced it, and the alert is already durable in
 * the notification center regardless of whether the push arrives.
 */
const log = createServerLogger("Notifications:Push");

const MAX_TOKENS_PER_USER = 20;

function tokenDocumentId(userId: string, token: string) {
  return safeDocId(userId, token.slice(-24)).slice(0, 240);
}

export async function registerPushToken(
  userId: string,
  input: unknown
): Promise<PushToken | null> {
  const now = new Date().toISOString();
  const token = normalizePushToken(input, now);
  if (!token) return null;

  const reference = adminDb
    .collection(COLLECTIONS.PUSH_TOKENS)
    .doc(tokenDocumentId(userId, token.token));
  const existing = await reference.get();
  const created =
    (existing.exists && typeof existing.data()?.created_at === "string"
      ? (existing.data()?.created_at as string)
      : null) ?? now;

  await reference.set({ user_id: userId, ...token, created_at: created });
  return { ...token, created_at: created };
}

export async function removePushToken(userId: string, token: string) {
  if (typeof token !== "string" || !token.trim()) return false;
  const reference = adminDb
    .collection(COLLECTIONS.PUSH_TOKENS)
    .doc(tokenDocumentId(userId, token.trim()));
  const snapshot = await reference.get();
  if (!snapshot.exists || snapshot.data()?.user_id !== userId) return false;
  await reference.delete();
  return true;
}

export async function listPushTokens(userId: string): Promise<PushToken[]> {
  const snapshot = await adminDb
    .collection(COLLECTIONS.PUSH_TOKENS)
    .where("user_id", "==", userId)
    .limit(MAX_TOKENS_PER_USER)
    .get();
  const now = new Date().toISOString();
  return snapshot.docs
    .map((doc) => normalizePushToken(doc.data(), now))
    .filter((token): token is PushToken => token !== null);
}

export async function getNotificationPreferences(
  userId: string
): Promise<NotificationPreferences> {
  try {
    const snapshot = await adminDb
      .collection(COLLECTIONS.NOTIFICATION_PREFERENCES)
      .doc(userId)
      .get();
    return snapshot.exists
      ? normalizeNotificationPreferences(snapshot.data())
      : DEFAULT_NOTIFICATION_PREFERENCES;
  } catch (error) {
    log.error("Failed to read notification preferences", error);
    // Failing closed here means a storage fault silences notifications rather
    // than sending ones the user may have muted.
    return DEFAULT_NOTIFICATION_PREFERENCES;
  }
}

export async function saveNotificationPreferences(
  userId: string,
  input: unknown
): Promise<NotificationPreferences> {
  const preferences = normalizeNotificationPreferences(input);
  await adminDb
    .collection(COLLECTIONS.NOTIFICATION_PREFERENCES)
    .doc(userId)
    .set({ ...preferences, user_id: userId, updated_at: new Date().toISOString() });
  return preferences;
}

/** Changes only agent delivery, preserving concurrent changes to quiet hours. */
export async function updateAgentNotificationPreference(userId: string, enabled: boolean) {
  const reference = adminDb.collection(COLLECTIONS.NOTIFICATION_PREFERENCES).doc(userId);
  return adminDb.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const preferences = withAgentNotifications(
      normalizeNotificationPreferences(snapshot.data()), enabled
    );
    transaction.set(reference, {
      ...preferences, user_id: userId, updated_at: new Date().toISOString(),
    });
    return preferences;
  });
}

export type PushDeliveryResult = {
  attempted: boolean;
  reason: string;
  delivered: number;
  failed: number;
  pruned: number;
};

/**
 * Sends one alert to a user's registered devices, if policy allows it.
 *
 * Returns what actually happened rather than throwing, so callers can record a
 * truthful outcome without wrapping every call in a try block.
 */
export async function sendAlertPush(
  alert: AssistantAlertRecord,
  options: { expiresAt?: number } = {}
): Promise<PushDeliveryResult> {
  try {
    const [preferences, tokens] = await Promise.all([
      getNotificationPreferences(alert.user_id),
      listPushTokens(alert.user_id),
    ]);
    const decision = shouldSendPush(alert, preferences, {
      hasTokens: tokens.length > 0,
    });
    if (!decision.send) {
      return {
        attempted: false,
        reason: decision.reason,
        delivered: 0,
        failed: 0,
        pruned: 0,
      };
    }

    const message = buildPushMessage(alert, {
      href: buildAssistantAlertHref(alert),
    });
    const deliveries = buildPushDeliveryMessages(message, tokens, options);
    if (deliveries.length === 0) {
      return { attempted: false, reason: "The notification has expired.", delivered: 0, failed: 0, pruned: 0 };
    }
    const response = await getMessaging().sendEach(deliveries);

    const stale = tokensToPrune(
      deliveries.map((delivery) => delivery.token),
      response.responses.map((entry) => ({
        success: entry.success,
        error: entry.error ? { code: entry.error.code } : null,
      }))
    );
    await Promise.all(
      stale.map((token) => removePushToken(alert.user_id, token).catch(() => false))
    );

    return {
      attempted: true,
      reason: decision.reason,
      delivered: response.successCount,
      failed: response.failureCount,
      pruned: stale.length,
    };
  } catch (error) {
    log.error("Push delivery failed", error);
    return {
      attempted: true,
      reason: "Push delivery failed.",
      delivered: 0,
      failed: 0,
      pruned: 0,
    };
  }
}
