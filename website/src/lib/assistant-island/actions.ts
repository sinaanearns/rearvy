import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createWorkTask } from "@/lib/work/tasks";
import { safeHref } from "@/lib/voice/notch/island/island-wire";
import { clipText } from "@/lib/voice/notch/island/island-activity";
import { recordDismissal } from "./dismissals";
import { alertCandidates, insightCandidates, type Candidate } from "./snapshot";

/**
 * What the user can do with a cloud suggestion. Every action re-reads the
 * source record on the server and checks it belongs to the signed-in user, so
 * a stale island (or one that outlived a permission change) cannot act on, or
 * open, anything the account may no longer see.
 */
export type IslandActionRequest = {
  action: "dismiss" | "later" | "start" | "open-evidence";
  activityId: string;
  evidenceId?: string;
};

export type IslandActionResult =
  | { ok: true; href?: string; taskId?: string }
  | { ok: false; status: 400 | 403 | 404; reason: "invalid" | "gone" | "revoked"; message: string };

const GONE: IslandActionResult = { ok: false, status: 404, reason: "gone", message: "That suggestion is no longer available." };

async function loadCandidate(db: Firestore, userId: string, activityId: string, now: number): Promise<Candidate | null> {
  const [kind, ...rest] = activityId.split(":");
  const id = rest.join(":");
  if (!id || id.includes("/")) return null;
  if (kind === "alert") {
    const snap = await db.collection(COLLECTIONS.ASSISTANT_ALERTS).doc(id).get();
    const data = snap.data();
    if (!snap.exists || !data || data.user_id !== userId) return null;
    return alertCandidates([{ id, data }], userId, now)[0] ?? null;
  }
  if (kind === "insight") {
    const snap = await db.collection(COLLECTIONS.INSIGHTS).doc(id).get();
    const data = snap.data();
    if (!snap.exists || !data || data.user_id !== userId) return null;
    return insightCandidates([{ id, data }], userId, now)[0] ?? null;
  }
  return null;
}

const CHAT_PATH = /^\/(?:projects\/[^/?#]+\/)?chat\/([^/?#]+)/;

/** In-app conversation links are only opened while the account can still read that chat. */
async function canOpenHref(db: Firestore, userId: string, href: string): Promise<boolean> {
  const match = CHAT_PATH.exec(href);
  if (!match) return true;
  const chatId = decodeURIComponent(match[1]);
  if (chatId === "new") return true;
  const snap = await db.collection(COLLECTIONS.CHATS).doc(chatId).get();
  const chat = snap.data() as { user_id?: string; participant_ids?: string[] } | undefined;
  if (!snap.exists || !chat) return false;
  return chat.user_id === userId || (Array.isArray(chat.participant_ids) && chat.participant_ids.includes(userId));
}

function taskDescription(candidate: Candidate): string {
  const s = candidate.activity.suggestion!;
  const lines = [s.why];
  if (s.observed.length > 0) lines.push("", "Observed:", ...s.observed.map((item) => `- ${item}`));
  if (s.hypotheses.length > 0) lines.push("", "Possible explanations (not confirmed):", ...s.hypotheses.map((item) => `- ${item}`));
  if (s.checked.length > 0) lines.push("", "Records checked:", ...s.checked.map((item) => `- ${item}`));
  lines.push("", `Suggested next step: ${s.nextStep}`);
  return lines.join("\n").slice(0, 1000);
}

export async function runIslandAction(
  db: Firestore,
  userId: string,
  request: IslandActionRequest,
  now: number
): Promise<IslandActionResult> {
  const candidate = await loadCandidate(db, userId, request.activityId, now);
  if (!candidate) return GONE;
  const { key, fingerprint } = candidate;

  switch (request.action) {
    case "dismiss":
      await recordDismissal(db, userId, { key, fingerprint, mode: "dismiss", now });
      return { ok: true };
    case "later":
      await recordDismissal(db, userId, { key, fingerprint, mode: "later", now });
      return { ok: true };
    case "start": {
      // Work enters the existing task list, where approvals still apply to anything sensitive.
      const task = await createWorkTask(db, userId, {
        title: clipText(candidate.activity.title, 120),
        description: taskDescription(candidate),
        status: "pending",
        priority: "normal",
        tags: ["maria-suggestion"],
      });
      await recordDismissal(db, userId, { key, fingerprint, mode: "handoff", now, taskId: task.id });
      return { ok: true, taskId: task.id, href: "/work/tasks" };
    }
    case "open-evidence": {
      const evidence = candidate.activity.evidence.find((item) => item.id === request.evidenceId);
      const href = safeHref(evidence?.href);
      if (!evidence || !href) return { ok: false, status: 404, reason: "gone", message: "That record is no longer available." };
      if (!(await canOpenHref(db, userId, href))) {
        return { ok: false, status: 403, reason: "revoked", message: "You no longer have access to that record." };
      }
      return { ok: true, href };
    }
  }
}
