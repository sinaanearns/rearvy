import type { Firestore } from "firebase-admin/firestore";

import { safeDocId } from "@/lib/firebase/doc-utils";
import { COLLECTIONS } from "@/lib/firebase/schema";
import type { BrowserSessionLifecycleUpdate } from "@/lib/ai/types";

const SESSION_ID_PATTERN = /^[A-Za-z0-9._-]{1,180}$/;
const SENSITIVE_KEY =
  /(?:password|passwd|secret|token|cookie|authorization|api[_-]?key|private[_-]?key|credential|otp|pin)/i;

/**
 * A lifecycle update plus the owner it belongs to.
 *
 * The generic tool-layer update carries no user: it is emitted by whichever
 * browser worker is running. The mission layer cannot store it that way,
 * because both the write and the read assert ownership before touching the
 * document. Declaring `userId` here makes that requirement type-enforced
 * rather than a runtime throw a caller only discovers in production; a wiring
 * that forwards `onBrowserSessionUpdate` must supply the mission's user_id.
 */
export type MissionBrowserSessionState = BrowserSessionLifecycleUpdate & {
  userId: string;
};

type MissionBrowserBinding = {
  sessionId: string;
  userId: string;
  missionId: string;
  cycleId: string;
  receiptId: string;
  actionId: string;
  now?: string;
};

function nowIso(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) {
    throw new Error("Mission browser session timestamp is invalid.");
  }
  return date.toISOString();
}

function normalizeSessionId(value: string) {
  const sessionId = value.trim();
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    throw new Error("Mission browser session id is invalid.");
  }
  return sessionId;
}

function cleanText(value: unknown, maxLength: number) {
  if (typeof value !== "string") return null;
  const text = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
  return text || null;
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[truncated]";
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return cleanText(value, 2_000);
  if (Array.isArray(value)) {
    return value.slice(0, 40).map((entry) => sanitizeValue(entry, depth + 1));
  }
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, 60)
        .map(([key, entry]) => [
          key.slice(0, 120),
          SENSITIVE_KEY.test(key) ? "[redacted]" : sanitizeValue(entry, depth + 1),
        ])
    );
  }
  return cleanText(String(value), 500);
}

function normalizeStatus(value: unknown): MissionBrowserSessionState["status"] | null {
  switch (value) {
    case "starting":
    case "running":
    case "succeeded":
    case "failed":
    case "canceled":
      return value;
    default:
      return null;
  }
}

function isTerminal(status: MissionBrowserSessionState["status"]) {
  return status === "succeeded" || status === "failed" || status === "canceled";
}

export function missionBrowserSessionDocumentId(sessionId: string) {
  return safeDocId("mission-browser", normalizeSessionId(sessionId));
}

/**
 * Stores the browser's lifecycle in Firestore instead of relying on a local
 * session file. This is the bridge between a browser worker and a mission
 * lease, and it intentionally only moves forward into a terminal state.
 */
export async function recordMissionBrowserSessionUpdate(
  db: Firestore,
  input: MissionBrowserSessionState
) {
  const sessionId = normalizeSessionId(input.sessionId);
  const status = normalizeStatus(input.status);
  if (!status) {
    throw new Error("Mission browser session status is invalid.");
  }
  const userId = cleanText(input.userId, 180);
  if (!userId) {
    throw new Error("Mission browser session owner is required.");
  }
  const timestamp = nowIso();
  const reference = db
    .collection(COLLECTIONS.WORK_MISSION_BROWSER_SESSIONS)
    .doc(missionBrowserSessionDocumentId(sessionId));

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const existing = snapshot.data();
    if (existing?.user_id && existing.user_id !== userId) {
      throw new Error("Mission browser session belongs to another user.");
    }
    const existingStatus = normalizeStatus(existing?.status);
    // A terminal provider result is immutable. Late background callbacks can
    // never turn an already-recorded success into a different outcome.
    if (existingStatus && isTerminal(existingStatus)) return;

    const nextStatus =
      existingStatus === "running" && status === "starting" ? "running" : status;
    const terminal = isTerminal(nextStatus);
    transaction.set(
      reference,
      {
        user_id: userId,
        provider_session_id: sessionId,
        status: nextStatus,
        final_url: cleanText(input.finalUrl, 2_000),
        summary: cleanText(input.summary, 2_000),
        error: cleanText(input.error, 1_000),
        result:
          input.result === undefined ? existing?.result ?? null : sanitizeValue(input.result),
        created_at: existing?.created_at ?? timestamp,
        updated_at: timestamp,
        ...(terminal ? { finished_at: timestamp } : {}),
      },
      { merge: true }
    );
  });

  return missionBrowserSessionDocumentId(sessionId);
}

/** Binds a browser job to its exact mission action after the tool returns it. */
export async function bindMissionBrowserSession(
  db: Firestore,
  input: MissionBrowserBinding
) {
  const sessionId = normalizeSessionId(input.sessionId);
  const userId = cleanText(input.userId, 180);
  const missionId = cleanText(input.missionId, 240);
  const cycleId = cleanText(input.cycleId, 240);
  const receiptId = cleanText(input.receiptId, 240);
  const actionId = cleanText(input.actionId, 240);
  if (!userId || !missionId || !cycleId || !receiptId || !actionId) {
    throw new Error("Mission browser session binding is incomplete.");
  }
  const timestamp = nowIso(input.now);
  const reference = db
    .collection(COLLECTIONS.WORK_MISSION_BROWSER_SESSIONS)
    .doc(missionBrowserSessionDocumentId(sessionId));

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const existing = snapshot.data();
    if (existing?.user_id && existing.user_id !== userId) {
      throw new Error("Mission browser session belongs to another user.");
    }
    transaction.set(
      reference,
      {
        user_id: userId,
        provider_session_id: sessionId,
        mission_id: missionId,
        cycle_id: cycleId,
        receipt_id: receiptId,
        action_id: actionId,
        status: normalizeStatus(existing?.status) ?? "starting",
        created_at: existing?.created_at ?? timestamp,
        updated_at: timestamp,
      },
      { merge: true }
    );
  });

  return missionBrowserSessionDocumentId(sessionId);
}

/**
 * Reads a browser result by its mission job id. Ownership is asserted even
 * though this is server-side data, so an accidental cross-user reference fails
 * closed during reconciliation.
 */
export async function readMissionBrowserSession(
  db: Firestore,
  input: { userId: string; jobId: string }
): Promise<MissionBrowserSessionState | null> {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_MISSION_BROWSER_SESSIONS)
    .doc(cleanText(input.jobId, 240) || "invalid")
    .get();
  const data = snapshot.data();
  if (!snapshot.exists || !data) return null;
  if (data.user_id !== input.userId) {
    throw new Error("The referenced browser session belongs to another user.");
  }
  const sessionId = cleanText(data.provider_session_id, 180);
  const status = normalizeStatus(data.status);
  if (!sessionId || !status) return null;
  return {
    sessionId,
    userId: input.userId,
    status,
    finalUrl: cleanText(data.final_url, 2_000),
    summary: cleanText(data.summary, 2_000),
    error: cleanText(data.error, 1_000),
    result: sanitizeValue(data.result ?? null),
  };
}
