import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { decrypt, encrypt } from "@/lib/utils/encryption";
import { nowIso } from "./store";
import { FlowError } from "./types";
import type { SecretGateway } from "./services-types";

/**
 * Per-user secrets for authenticated API calls (`{{ $secrets.NAME }}`).
 * Values are encrypted at rest with the same key as integration tokens, can be
 * written or deleted but never read back through any tool, and are only
 * decrypted for the one request that uses them.
 */

export const SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const MAX_SECRETS_PER_USER = 25;
const MAX_SECRET_LENGTH = 4096;

function docId(userId: string, name: string) {
  return `${userId}__${name}`;
}

export function secretsAvailable(): boolean {
  return /^[a-f0-9]{64}$/i.test(process.env.INTEGRATION_ENCRYPTION_KEY?.trim() ?? "");
}

export type SecretStore = SecretGateway & {
  set(name: string, value: string): Promise<{ created: boolean }>;
  remove(name: string): Promise<boolean>;
  list(): Promise<Array<{ name: string; updatedAt: string; lastUsedAt: string | null }>>;
};

export function createSecretStore(db: Firestore, userId: string): SecretStore {
  const collection = db.collection(COLLECTIONS.FLOW_SECRETS);

  async function names() {
    const snapshot = await collection.where("user_id", "==", userId).limit(100).get();
    return snapshot.docs.map((doc: { data: () => Record<string, unknown> }) => String(doc.data().name));
  }

  return {
    names,

    async list() {
      const snapshot = await collection.where("user_id", "==", userId).limit(100).get();
      return snapshot.docs
        .map((doc: { data: () => Record<string, unknown> }) => {
          const data = doc.data();
          return {
            name: String(data.name),
            updatedAt: String(data.updated_at ?? ""),
            lastUsedAt: typeof data.last_used_at === "string" ? data.last_used_at : null,
          };
        })
        .sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
    },

    async resolve(wanted) {
      const out: Record<string, string> = {};
      for (const name of Array.from(new Set(wanted))) {
        if (!SECRET_NAME.test(name)) continue;
        const ref = collection.doc(docId(userId, name));
        const snapshot = await ref.get();
        const data = snapshot.data();
        if (!snapshot.exists || !data || data.user_id !== userId) continue;
        try {
          out[name] = decrypt(String(data.ciphertext), String(data.iv));
        } catch {
          throw new FlowError("validation", `Secret ${name} could not be decrypted. Set it again.`);
        }
        await ref.set({ last_used_at: nowIso() }, { merge: true });
      }
      return out;
    },

    async set(name, value) {
      if (!SECRET_NAME.test(name)) {
        throw new FlowError("validation", "A secret name must start with a letter or underscore and use only letters, numbers and underscores (max 64).");
      }
      if (!value || value.length > MAX_SECRET_LENGTH) {
        throw new FlowError("validation", `A secret value must be between 1 and ${MAX_SECRET_LENGTH} characters.`);
      }
      if (!secretsAvailable()) {
        throw new FlowError("validation", "Secrets are not configured on this deployment (INTEGRATION_ENCRYPTION_KEY is missing), so none can be stored.");
      }
      const ref = collection.doc(docId(userId, name));
      const existing = await ref.get();
      if (!existing.exists && (await names()).length >= MAX_SECRETS_PER_USER) {
        throw new FlowError("limit", `You can store at most ${MAX_SECRETS_PER_USER} secrets.`);
      }
      const { encrypted, iv } = encrypt(value);
      const now = nowIso();
      await ref.set({
        user_id: userId,
        name,
        ciphertext: encrypted,
        iv,
        created_at: existing.exists ? String(existing.data()?.created_at ?? now) : now,
        updated_at: now,
        last_used_at: null,
      });
      return { created: !existing.exists };
    },

    async remove(name) {
      const ref = collection.doc(docId(userId, name));
      const snapshot = await ref.get();
      if (!snapshot.exists || snapshot.data()?.user_id !== userId) return false;
      await ref.delete();
      return true;
    },
  };
}
