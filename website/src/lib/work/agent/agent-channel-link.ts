import { createHash, randomInt } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS, type WorkChannelProvider } from "@/lib/firebase/schema";

/**
 * Linking a chat channel to the owner's agent.
 *
 * A channel id alone proves nothing: anyone can type any channel id into a
 * connection. So steering needs proof that the owner controls a real account in
 * that channel. The owner asks Rearvy for a one-time code, then posts it in the
 * channel from the account they want to steer with. The signed webhook tells us
 * who posted it, and only then is that sender bound to the connection. Nothing
 * a client sends can set the binding.
 */
export const LINK_CODE_TTL_MS = 15 * 60_000;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_PATTERN = /\bRV-([A-HJ-NP-Z2-9]{8})\b/i;

export class AgentChannelLinkError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
    this.name = "AgentChannelLinkError";
  }
}

export function generateLinkCode() {
  let code = "";
  for (let index = 0; index < 8; index += 1) {
    code += ALPHABET[randomInt(ALPHABET.length)];
  }
  return `RV-${code}`;
}

export function hashLinkCode(code: string) {
  return createHash("sha256").update(code.trim().toUpperCase()).digest("hex");
}

/** The link code in a message, if any. */
export function findLinkCode(text: string | null | undefined) {
  const match = CODE_PATTERN.exec(text ?? "");
  return match ? `RV-${match[1].toUpperCase()}` : null;
}

/** Starts a link: stores only the code's hash and returns the code once. */
export async function createChannelLinkCode(
  db: Firestore,
  userId: string,
  connectionId: string,
  now = new Date()
) {
  const reference = db.collection(COLLECTIONS.WORK_CHANNEL_CONNECTIONS).doc(connectionId);
  const code = generateLinkCode();
  const expiresAt = new Date(now.getTime() + LINK_CODE_TTL_MS).toISOString();
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.data();
    if (!snapshot.exists || !data || data.user_id !== userId) {
      throw new AgentChannelLinkError("Channel connection not found.", 404);
    }
    transaction.set(
      reference,
      {
        agent_link: null,
        agent_link_code_hash: hashLinkCode(code),
        agent_link_code_expires_at: expiresAt,
        updated_at: now.toISOString(),
      },
      { merge: true }
    );
  });
  return { code, expiresAt };
}

export async function unlinkChannel(db: Firestore, userId: string, connectionId: string) {
  const reference = db.collection(COLLECTIONS.WORK_CHANNEL_CONNECTIONS).doc(connectionId);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.data();
    if (!snapshot.exists || !data || data.user_id !== userId) {
      throw new AgentChannelLinkError("Channel connection not found.", 404);
    }
    transaction.set(
      reference,
      {
        agent_link: null,
        agent_link_code_hash: null,
        agent_link_code_expires_at: null,
        updated_at: new Date().toISOString(),
      },
      { merge: true }
    );
  });
}

export type ChannelLinkResult = { userId: string; connectionId: string };

/**
 * Completes a pending link from an inbound message that carries a valid code.
 * The code is single use: it is cleared in the same transaction that binds the
 * sender, so a replayed webhook cannot bind a second account.
 */
export async function completeChannelLink(
  db: Firestore,
  provider: WorkChannelProvider,
  message: { text: string | null; senderId: string | null; externalChannelId: string | null },
  now = new Date()
): Promise<ChannelLinkResult | null> {
  const code = findLinkCode(message.text);
  if (!code || !message.senderId || !message.externalChannelId) return null;
  const hash = hashLinkCode(code);
  const matches = await db
    .collection(COLLECTIONS.WORK_CHANNEL_CONNECTIONS)
    .where("agent_link_code_hash", "==", hash)
    .limit(2)
    .get();
  if (matches.size !== 1) return null;
  const reference = matches.docs[0].ref;
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.data();
    if (
      !snapshot.exists ||
      !data ||
      data.provider !== provider ||
      typeof data.user_id !== "string" ||
      data.agent_link_code_hash !== hash
    ) return null;
    const expires = Date.parse(String(data.agent_link_code_expires_at ?? ""));
    if (!Number.isFinite(expires) || expires <= now.getTime()) return null;
    const stamp = now.toISOString();
    transaction.set(
      reference,
      {
        external_channel_id: message.externalChannelId,
        agent_link: {
          sender_id: message.senderId,
          channel_id: message.externalChannelId,
          linked_at: stamp,
        },
        agent_link_code_hash: null,
        agent_link_code_expires_at: null,
        updated_at: stamp,
      },
      { merge: true }
    );
    return { userId: data.user_id, connectionId: snapshot.id };
  });
}

/** A connection steers the agent only for the account that proved control of it. */
export function isLinkedSender(
  connection: {
    status?: string;
    external_channel_id?: string | null;
    agent_link?: { sender_id?: string; channel_id?: string } | null;
  },
  message: { senderId: string | null; externalChannelId: string | null }
) {
  const link = connection.agent_link;
  return Boolean(
    link &&
      connection.status !== "error" &&
      message.senderId &&
      link.sender_id === message.senderId &&
      link.channel_id === message.externalChannelId
  );
}
