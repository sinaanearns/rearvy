import { isMissingFirestoreIndexError } from "@/lib/assistant-alerts-resilience";
import { createHash, randomUUID } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { normalizeChatAttachments, type ChatAttachment } from "@/lib/chat/attachments";
import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import type { WorkMissionCycle } from "../mission-runtime-contracts";
import { workDisplayReads } from "../display-read-cache";

const MAX_REPLY_LENGTH = 4_000;
const REPLY_LEASE_MS = 5 * 60_000;
const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type AgentStoredMessage = {
  id: string;
  user_id: string;
  tenant_id: string;
  role: "user" | "agent";
  client_id: string | null;
  text: string;
  mission_id: string | null;
  contract_version: number | null;
  reply_to: string | null;
  /** The roster worker this message was said to; null for messages that predate the roster. */
  coworker_id: string | null;
  /** Files the owner attached to this message, uploaded to their own agent folder. */
  attachments: ChatAttachment[];
  created_at: string;
};

export type AgentTimelineItem = {
  id: string;
  role: "user" | "agent";
  client_id: string | null;
  kind: "message" | "work_update";
  text: string;
  mission_id: string | null;
  reply_to: string | null;
  cycle_id: string | null;
  cycle_status: WorkMissionCycle["status"] | null;
  coworker_id: string | null;
  attachments: ChatAttachment[];
  created_at: string;
};

export class AgentConversationError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
    this.name = "AgentConversationError";
  }
}

function asMessage(id: string, value: unknown): AgentStoredMessage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (
    typeof data.user_id !== "string" ||
    typeof data.tenant_id !== "string" ||
    (data.role !== "user" && data.role !== "agent") ||
    typeof data.text !== "string" ||
    typeof data.created_at !== "string" ||
    !Number.isFinite(Date.parse(data.created_at))
  ) return null;
  return {
    id,
    user_id: data.user_id,
    tenant_id: data.tenant_id,
    role: data.role,
    client_id: typeof data.client_id === "string" && CLIENT_ID.test(data.client_id)
      ? data.client_id : null,
    text: data.text,
    mission_id: typeof data.mission_id === "string" ? data.mission_id : null,
    contract_version:
      typeof data.contract_version === "number" && Number.isInteger(data.contract_version)
        ? data.contract_version
        : null,
    reply_to: typeof data.reply_to === "string" ? data.reply_to : null,
    coworker_id: typeof data.coworker_id === "string" ? data.coworker_id : null,
    attachments: normalizeChatAttachments(data.attachments),
    created_at: data.created_at,
  };
}

function document(message: AgentStoredMessage) {
  const { id: _id, ...fields } = message;
  return fields;
}

function messageId(userId: string, clientId: string) {
  return `agent-user_${createHash("sha256")
    .update(userId).update("\0").update(clientId).digest("hex")}`;
}

function replyId(userMessageId: string) {
  return `agent-reply_${userMessageId.slice("agent-user_".length)}`;
}

/** A stable client id makes a resend safe after a lost HTTP response. */
export async function saveAgentUserMessage(
  db: Firestore,
  userId: string,
  input: {
    clientId: unknown;
    text: unknown;
    mission?: WorkMission | null;
    /** The roster worker being spoken to. The caller has verified ownership. */
    coworkerId?: string | null;
    /** Already checked to belong to this owner (see `normalizeAgentAttachments`). */
    attachments?: ChatAttachment[];
    now?: string;
  }
): Promise<AgentStoredMessage> {
  if (typeof input.clientId !== "string" || !CLIENT_ID.test(input.clientId)) {
    throw new AgentConversationError("A valid message id is required.");
  }
  if (typeof input.text !== "string") {
    throw new AgentConversationError("Message must be text.");
  }
  const attachments = input.attachments ?? [];
  const text = input.text.trim();
  if (!text && attachments.length === 0) {
    throw new AgentConversationError("Message must contain text.");
  }
  const now = input.now ? new Date(input.now) : new Date();
  if (!Number.isFinite(now.getTime())) {
    throw new AgentConversationError("Message timestamp is invalid.");
  }
  const mission = input.mission ?? null;
  if (mission && (mission.user_id !== userId || mission.tenant_id !== userId)) {
    throw new AgentConversationError("Task not found.", 404);
  }
  const coworkerId = input.coworkerId ?? mission?.coworker_id ?? null;
  const id = messageId(userId, input.clientId);
  const reference = db.collection(COLLECTIONS.WORK_AGENT_MESSAGES).doc(id);
  const savedMessage = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (snapshot.exists) {
      const existing = asMessage(id, snapshot.data());
      if (!existing || existing.user_id !== userId || existing.tenant_id !== userId) {
        throw new AgentConversationError("Message conflict.", 409);
      }
      if (
        existing.text !== text ||
        existing.mission_id !== (mission?.id ?? null) ||
        existing.coworker_id !== coworkerId ||
        existing.attachments.map((file) => file.id).join() !== attachments.map((file) => file.id).join()
      ) {
        throw new AgentConversationError("Message id was already used for different content.", 409);
      }
      return existing;
    }
    if (mission) {
      const missionSnapshot = await transaction.get(
        db.collection(COLLECTIONS.WORK_MISSIONS).doc(mission.id)
      );
      const current = missionSnapshot.data();
      if (!missionSnapshot.exists || current?.user_id !== userId ||
          current?.tenant_id !== userId || current?.deletion_pending === true) {
        throw new AgentConversationError("Task not found.", 404);
      }
      if (current.version !== mission.version) {
        throw new AgentConversationError(
          "Task changed in another window. Refresh and send your note again.", 409
        );
      }
    }
    const saved: AgentStoredMessage = {
      id,
      user_id: userId,
      tenant_id: userId,
      role: "user",
      client_id: input.clientId as string,
      text,
      mission_id: mission?.id ?? null,
      contract_version: mission?.version ?? null,
      reply_to: null,
      coworker_id: coworkerId,
      attachments,
      created_at: now.toISOString(),
    };
    transaction.set(reference, document(saved));
    return saved;
  });
  workDisplayReads.invalidate(db, userId);
  return savedMessage;
}

export type ReplyClaim =
  | { state: "claimed"; token: string }
  | { state: "pending" }
  | { state: "complete"; reply: AgentStoredMessage };

/** One model call per live lease; expired calls can be retried. */
export async function claimAgentReply(
  db: Firestore,
  userId: string,
  userMessageId: string,
  nowMs = Date.now()
): Promise<ReplyClaim> {
  const userRef = db.collection(COLLECTIONS.WORK_AGENT_MESSAGES).doc(userMessageId);
  const agentRef = db.collection(COLLECTIONS.WORK_AGENT_MESSAGES).doc(replyId(userMessageId));
  const token = randomUUID();
  return db.runTransaction(async (transaction) => {
    const [userSnapshot, replySnapshot] = await Promise.all([
      transaction.get(userRef),
      transaction.get(agentRef),
    ]);
    const userMessage = asMessage(userSnapshot.id, userSnapshot.data());
    if (
      !userMessage || userMessage.role !== "user" ||
      userMessage.user_id !== userId || userMessage.tenant_id !== userId
    ) throw new AgentConversationError("Message not found.", 404);
    const reply = asMessage(replySnapshot.id, replySnapshot.data());
    if (replySnapshot.exists) {
      if (!reply || reply.role !== "agent" || reply.reply_to !== userMessageId ||
          reply.user_id !== userId || reply.tenant_id !== userId) {
        throw new AgentConversationError("Reply conflict.", 409);
      }
      return { state: "complete", reply };
    }
    const raw = userSnapshot.data();
    const leaseUntil = Date.parse(String(raw?.reply_lease_until ?? ""));
    if (Number.isFinite(leaseUntil) && leaseUntil > nowMs) {
      return { state: "pending" };
    }
    transaction.set(userRef, {
      reply_lease_token: token,
      reply_lease_until: new Date(nowMs + REPLY_LEASE_MS).toISOString(),
    }, { merge: true });
    return { state: "claimed", token };
  });
}

export async function saveAgentReply(
  db: Firestore,
  userId: string,
  userMessage: AgentStoredMessage,
  token: string,
  textValue: string,
  now = new Date().toISOString()
): Promise<AgentStoredMessage | null> {
  const text = redactSensitiveMemoryText(textValue.trim()).slice(0, MAX_REPLY_LENGTH);
  if (!text) throw new AgentConversationError("Agent returned an empty reply.", 503);
  const userRef = db.collection(COLLECTIONS.WORK_AGENT_MESSAGES).doc(userMessage.id);
  const agentRef = db.collection(COLLECTIONS.WORK_AGENT_MESSAGES).doc(replyId(userMessage.id));
  const savedReply = await db.runTransaction(async (transaction) => {
    const [userSnapshot, replySnapshot] = await Promise.all([
      transaction.get(userRef),
      transaction.get(agentRef),
    ]);
    const existing = asMessage(agentRef.id, replySnapshot.data());
    if (existing) {
      return existing.role === "agent" && existing.reply_to === userMessage.id &&
        existing.user_id === userId && existing.tenant_id === userId ? existing : null;
    }
    const current = asMessage(userRef.id, userSnapshot.data());
    if (!current || current.user_id !== userId || current.tenant_id !== userId ||
        current.role !== "user" ||
        userSnapshot.data()?.reply_lease_token !== token) return null;
    if (current.mission_id) {
      const missionSnapshot = await transaction.get(
        db.collection(COLLECTIONS.WORK_MISSIONS).doc(current.mission_id)
      );
      const mission = missionSnapshot.data();
      if (!missionSnapshot.exists || mission?.user_id !== userId ||
          mission.tenant_id !== userId || mission.deletion_pending === true) return null;
    }
    const reply: AgentStoredMessage = {
      id: agentRef.id,
      user_id: userId,
      tenant_id: userId,
      role: "agent",
      client_id: null,
      text,
      mission_id: current.mission_id,
      contract_version: current.contract_version,
      reply_to: userMessage.id,
      coworker_id: current.coworker_id,
      attachments: [],
      created_at: now,
    };
    transaction.set(agentRef, document(reply));
    transaction.set(userRef, { reply_lease_token: null, reply_lease_until: null }, { merge: true });
    return reply;
  });
  workDisplayReads.invalidate(db, userId);
  return savedReply;
}

export async function releaseAgentReplyClaim(
  db: Firestore,
  userMessageId: string,
  token: string
) {
  const reference = db.collection(COLLECTIONS.WORK_AGENT_MESSAGES).doc(userMessageId);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (snapshot.data()?.reply_lease_token === token) {
      transaction.set(reference, { reply_lease_token: null, reply_lease_until: null }, { merge: true });
    }
  });
}

export async function listAgentStoredMessages(
  db: Firestore,
  userId: string,
  limit = 60,
  coworkerId?: string
): Promise<AgentStoredMessage[]> {
  const base = db.collection(COLLECTIONS.WORK_AGENT_MESSAGES).where("user_id", "==", userId);
  let query = base;
  if (coworkerId) query = query.where("coworker_id", "==", coworkerId);
  const safeLimit = Math.min(Math.max(Math.floor(limit), 1), 100);
  let snapshot;
  try {
    snapshot = await query.orderBy("created_at", "desc").limit(safeLimit).get();
  } catch (error) {
    if (!coworkerId || !isMissingFirestoreIndexError(error)) throw error;
    // Preserve the prior bounded history while the narrower index is deploying.
    snapshot = await base.orderBy("created_at", "desc").limit(safeLimit).get();
  }
  return snapshot.docs.flatMap((entry) => {
    const message = asMessage(entry.id, entry.data());
    return message && message.user_id === userId && message.tenant_id === userId && (!coworkerId || message.coworker_id === coworkerId)
      ? [message]
      : [];
  });
}

export async function listMissionSteeringNotes(
  db: Firestore,
  mission: WorkMission,
  limit = 5
) {
  const max = Math.min(Math.max(Math.floor(limit), 1), 10);
  let docs: Array<{ id: string; data: () => Record<string, unknown> | undefined }>;
  try {
    const snapshot = await db.collection(COLLECTIONS.WORK_AGENT_MESSAGES)
      .where("user_id", "==", mission.user_id)
      .where("mission_id", "==", mission.id)
      .where("role", "==", "user")
      .orderBy("created_at", "desc")
      .limit(max)
      .get();
    docs = snapshot.docs;
  } catch (error) {
    // The composite index ships separately from the code. Until it is deployed
    // a missing index must not stop the whole mission from planning, so read
    // the same messages with plain equality filters and sort them here.
    if (!isMissingFirestoreIndexError(error)) throw error;
    const snapshot = await db.collection(COLLECTIONS.WORK_AGENT_MESSAGES)
      .where("user_id", "==", mission.user_id)
      .where("mission_id", "==", mission.id)
      .limit(100)
      .get();
    docs = snapshot.docs
      .filter((entry) => entry.data()?.role === "user")
      .sort((left, right) =>
        String(right.data()?.created_at ?? "").localeCompare(String(left.data()?.created_at ?? ""))
      )
      .slice(0, max);
  }
  return docs.flatMap((entry) => {
    const message = asMessage(entry.id, entry.data());
    return message && message.tenant_id === mission.tenant_id &&
      message.contract_version === mission.version
      ? [{ id: message.id, text: message.text.slice(0, 1_000), createdAt: message.created_at }]
      : [];
  }).reverse();
}

const CYCLE_FALLBACK: Record<WorkMissionCycle["status"], string> = {
  queued: "I queued a work cycle.",
  running: "I started a work cycle.",
  awaiting_action_approval: "I need your approval before this action can continue.",
  waiting_external: "I started external work and am waiting for its result.",
  completed: "I finished a work cycle.",
  failed: "The work cycle failed. You can review its details and retry after fixing the cause.",
  skipped: "The work cycle stopped before finishing.",
};

/** Work updates are projections of durable cycles, never invented by a model. */
export type AgentTimelineScope = {
  /** Show only this worker's conversation and tasks. */
  coworkerId: string;
  /** Also show what was said and run before workers existed (the default worker's). */
  includeUnassigned?: boolean;
};

function inScope(scope: AgentTimelineScope | undefined, coworkerId: string | null) {
  if (!scope) return true;
  if (coworkerId === null) return scope.includeUnassigned === true;
  return coworkerId === scope.coworkerId;
}

export function buildAgentTimeline(
  userId: string,
  messages: AgentStoredMessage[],
  missions: WorkMission[],
  cycles: WorkMissionCycle[],
  limit = 100,
  scope?: AgentTimelineScope
): AgentTimelineItem[] {
  const ownedMissions = new Map(
    missions
      .filter(
        (mission) =>
          mission.user_id === userId &&
          mission.tenant_id === userId &&
          inScope(scope, mission.coworker_id)
      )
      .map((mission) => [mission.id, mission])
  );
  const conversation = messages.flatMap((message) =>
    message.user_id === userId &&
    message.tenant_id === userId &&
    inScope(scope, message.coworker_id)
      ? [{
          id: message.id,
          role: message.role,
          client_id: message.client_id,
          kind: "message" as const,
          text: message.text,
          mission_id: message.mission_id,
          reply_to: message.reply_to,
          cycle_id: null,
          cycle_status: null,
          coworker_id: message.coworker_id,
          attachments: message.attachments,
          created_at: message.created_at,
        }]
      : []
  );
  const workUpdates = cycles.flatMap((cycle) => {
    const mission = ownedMissions.get(cycle.mission_id);
    if (!mission || cycle.user_id !== userId || cycle.tenant_id !== userId) return [];
    const detail = redactSensitiveMemoryText(
      (cycle.summary || cycle.error || CYCLE_FALLBACK[cycle.status]).trim()
    ).slice(0, 2_000);
    return [{
      id: `cycle:${cycle.id}`,
      role: "agent" as const,
      client_id: null,
      kind: "work_update" as const,
      text: redactSensitiveMemoryText(`${mission.title}: ${detail}`),
      mission_id: mission.id,
      reply_to: null,
      cycle_id: cycle.id,
      cycle_status: cycle.status,
      coworker_id: mission.coworker_id,
      attachments: [],
      created_at: cycle.updated_at || cycle.created_at,
    }];
  });
  return [...conversation, ...workUpdates]
    .sort((left, right) =>
      left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id)
    )
    .slice(-Math.min(Math.max(Math.floor(limit), 1), 150));
}
