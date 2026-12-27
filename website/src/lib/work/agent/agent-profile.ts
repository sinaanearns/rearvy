import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";

export const DEFAULT_AGENT_NAME = "Rearvy";

export type AgentProfile = {
  user_id: string;
  tenant_id: string;
  name: string;
  version: number;
  created_at: string;
  updated_at: string;
};

export class AgentProfileValidationError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
    this.name = "AgentProfileValidationError";
  }
}

function normalizeAgentName(value: unknown) {
  if (typeof value !== "string") {
    throw new AgentProfileValidationError("Agent name must be text.");
  }
  const name = value.trim().replace(/\s+/g, " ");
  if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new AgentProfileValidationError("Agent name must be 1 to 60 characters.");
  }
  return name;
}

function isoNow(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) {
    throw new RangeError("Agent profile timestamp is invalid.");
  }
  return date.toISOString();
}

/**
 * One agent per user is structural, not policed: the profile document id IS the
 * owner's uid, so a second agent for the same account cannot exist. Creation is
 * a create-if-absent transaction, so concurrent first requests converge on one
 * record.
 */
export async function ensureAgentProfile(
  db: Firestore,
  userId: string,
  options: { tenantId?: string | null; now?: string } = {}
): Promise<AgentProfile> {
  const reference = db.collection(COLLECTIONS.WORK_AGENTS).doc(userId);
  const now = isoNow(options.now);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const existing = snapshot.data();
    if (
      snapshot.exists &&
      existing &&
      existing.user_id === userId &&
      typeof existing.tenant_id === "string" &&
      typeof existing.name === "string"
    ) {
      return {
        user_id: userId,
        tenant_id: existing.tenant_id,
        name: existing.name,
        version: typeof existing.version === "number" ? existing.version : 1,
        created_at:
          typeof existing.created_at === "string" ? existing.created_at : now,
        updated_at:
          typeof existing.updated_at === "string" ? existing.updated_at : now,
      } satisfies AgentProfile;
    }

    if (snapshot.exists) {
      throw new AgentProfileValidationError("Agent profile is invalid.", 500);
    }

    const profile: AgentProfile = {
      user_id: userId,
      tenant_id: options.tenantId || userId,
      name: DEFAULT_AGENT_NAME,
      version: 1,
      created_at: now,
      updated_at: now,
    };
    transaction.set(reference, profile);
    return profile;
  });
}

export async function getAgentProfile(
  db: Firestore,
  userId: string
): Promise<AgentProfile | null> {
  const snapshot = await db.collection(COLLECTIONS.WORK_AGENTS).doc(userId).get();
  const data = snapshot.data();
  if (
    !snapshot.exists ||
    !data ||
    data.user_id !== userId ||
    typeof data.tenant_id !== "string" ||
    typeof data.name !== "string"
  ) {
    return null;
  }
  return {
    user_id: userId,
    tenant_id: data.tenant_id,
    name: data.name,
    version: typeof data.version === "number" ? data.version : 1,
    created_at: typeof data.created_at === "string" ? data.created_at : "",
    updated_at: typeof data.updated_at === "string" ? data.updated_at : "",
  };
}

/** Owner-only, optimistic edit. A stale tab cannot overwrite a newer identity. */
export async function renameAgentProfile(
  db: Firestore,
  userId: string,
  input: { name: unknown; expectedVersion: unknown; now?: string }
): Promise<AgentProfile> {
  const name = normalizeAgentName(input.name);
  const expectedVersion = input.expectedVersion;
  if (!Number.isInteger(expectedVersion) || (expectedVersion as number) < 1) {
    throw new AgentProfileValidationError("A valid agent version is required.");
  }
  const now = isoNow(input.now);
  const reference = db.collection(COLLECTIONS.WORK_AGENTS).doc(userId);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.data();
    if (!snapshot.exists || !data || data.user_id !== userId) {
      throw new AgentProfileValidationError("Agent not found.", 404);
    }
    const version = data.version;
    if (!Number.isInteger(version) || version !== expectedVersion) {
      throw new AgentProfileValidationError(
        "Agent changed in another window. Refresh and try again.",
        409
      );
    }
    if (typeof data.tenant_id !== "string" || !data.tenant_id) {
      throw new AgentProfileValidationError("Agent profile is invalid.", 500);
    }
    const profile: AgentProfile = {
      user_id: userId,
      tenant_id: data.tenant_id,
      name,
      version: version + 1,
      created_at: typeof data.created_at === "string" ? data.created_at : now,
      updated_at: now,
    };
    transaction.set(reference, profile);
    return profile;
  });
}
