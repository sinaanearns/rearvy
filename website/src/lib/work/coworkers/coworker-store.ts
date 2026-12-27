import { SLAVE_AI_PROVIDER_LIMIT, SLAVE_AI_PROVIDERS, type SlaveAiProvider } from "./coworker-ai";
import type { Firestore, Transaction } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { ensureAgentProfile } from "../agent/agent-profile";
import {
  applyCoworkerPatch,
  COWORKER_LIMIT,
  COWORKER_HISTORY_LIMIT,
  CoworkerValidationError,
  newAvatarSeed,
  normalizeCoworkerFields,
  normalizeCoworkerName,
  type Coworker,
  type CoworkerFields,
} from "./coworker-model";

const OPEN_MISSION_SCAN_LIMIT = 200;
const TERMINAL_MISSION_STATUSES = new Set(["completed", "canceled", "failed"]);

function isoNow(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) {
    throw new RangeError("Coworker timestamp is invalid.");
  }
  return date.toISOString();
}

/** Marks that the owner deleted their main worker, so the roster does not quietly recreate it. Never listed: it has no user_id. */
function defaultTombstoneId(userId: string) {
  return `deleted-default-${userId}`;
}

async function defaultWasDeleted(db: Firestore, userId: string) {
  const snapshot = await db.collection(COLLECTIONS.WORK_COWORKERS).doc(defaultTombstoneId(userId)).get();
  return snapshot.exists;
}

/** The default worker's id is derived from the owner, so there is only ever one. */
export function defaultCoworkerId(userId: string) {
  return `${userId}__default`;
}

function persisted(coworker: Coworker) {
  const { id: _id, ...document } = coworker;
  return document;
}

/**
 * Reads a stored worker defensively. A document that does not belong to this
 * owner, or that is malformed, reads as absent rather than throwing, so one bad
 * record cannot take the roster down.
 */
export function readCoworker(
  id: string,
  data: Record<string, unknown> | undefined,
  userId: string
): Coworker | null {
  if (!data || data.user_id !== userId) return null;
  if (
    typeof data.tenant_id !== "string" ||
    typeof data.name !== "string" ||
    typeof data.version !== "number" ||
    !Number.isInteger(data.version)
  ) {
    return null;
  }
  const abilities = Array.isArray(data.ability_ids)
    ? data.ability_ids.filter((entry): entry is string => typeof entry === "string")
    : null;
  const computer =
    data.computer === "cloud" || data.computer === "pc" ? data.computer : "auto";
  return {
    id,
    user_id: userId,
    tenant_id: data.tenant_id,
    version: data.version,
    name: data.name,
    title: typeof data.title === "string" ? data.title : "",
    role: typeof data.role === "string" ? data.role : "",
    avatar_seed:
      typeof data.avatar_seed === "string" && data.avatar_seed
        ? data.avatar_seed
        : newAvatarSeed(id),
    ability_ids: abilities,
    computer,
    is_default: data.is_default === true,
    pinned_at: typeof data.pinned_at === "string" ? data.pinned_at : null,
    hidden_at: typeof data.hidden_at === "string" ? data.hidden_at : null,
    created_at: typeof data.created_at === "string" ? data.created_at : "",
    updated_at: typeof data.updated_at === "string" ? data.updated_at : "",
    retired_at: typeof data.retired_at === "string" ? data.retired_at : null,
    retirement_reason: typeof data.retirement_reason === "string" ? data.retirement_reason : null,
    parent_ids: Array.isArray(data.parent_ids) ? data.parent_ids.filter((id): id is string => typeof id === "string") : [],
    generation: Number.isInteger(data.generation) && (data.generation as number) > 0 ? data.generation as number : 1,
    quality_ids: Array.isArray(data.quality_ids) ? data.quality_ids.filter((id): id is string => typeof id === "string") : [],
    // Unknown or malformed providers read as automatic rather than failing the roster.
    ai_providers: Array.isArray(data.ai_providers)
      ? data.ai_providers.filter((id): id is SlaveAiProvider => SLAVE_AI_PROVIDERS.includes(id as SlaveAiProvider)).slice(0, SLAVE_AI_PROVIDER_LIMIT)
      : [],
  };
}

/**
 * Creates the owner's default worker on first use, named after their existing
 * personal agent so nobody's agent changes identity. Create-if-absent in a
 * transaction, so concurrent first requests converge on one record.
 */
export async function ensureDefaultCoworker(
  db: Firestore,
  userId: string,
  options: { tenantId?: string | null; now?: string } = {}
): Promise<Coworker> {
  // An explicit request for the default (its chat, an assignment) brings it back; the tombstone is cleared.
  await db.collection(COLLECTIONS.WORK_COWORKERS).doc(defaultTombstoneId(userId)).delete();
  const now = isoNow(options.now);
  const profile = await ensureAgentProfile(db, userId, {
    tenantId: options.tenantId,
    now,
  });
  const id = defaultCoworkerId(userId);
  const reference = db.collection(COLLECTIONS.WORK_COWORKERS).doc(id);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (snapshot.exists) {
      const existing = readCoworker(id, snapshot.data(), userId);
      if (!existing) {
        throw new CoworkerValidationError("The default worker is invalid.", 500);
      }
      return existing;
    }
    const created: Coworker = {
      id,
      user_id: userId,
      tenant_id: profile.tenant_id,
      version: 1,
      name: profile.name,
      title: "",
      role: "",
      avatar_seed: newAvatarSeed(id),
      ability_ids: null,
      computer: "auto",
      is_default: true,
      pinned_at: null,
      hidden_at: null,
      created_at: now,
      updated_at: now,
      retired_at: null,
      retirement_reason: null,
      parent_ids: [],
      generation: 1,
      quality_ids: [],
      ai_providers: [],
    };
    transaction.set(reference, persisted(created));
    return created;
  });
}

export async function listCoworkers(
  db: Firestore,
  userId: string,
  options: { tenantId?: string | null; now?: string } = {}
): Promise<Coworker[]> {
  if (!(await defaultWasDeleted(db, userId))) await ensureDefaultCoworker(db, userId, options);
  const snapshot = await db
    .collection(COLLECTIONS.WORK_COWORKERS)
    .where("user_id", "==", userId)
    .limit(COWORKER_HISTORY_LIMIT)
    .get();
  return snapshot.docs
    .flatMap((document) => {
      const coworker = readCoworker(document.id, document.data(), userId);
      return coworker ? [coworker] : [];
    })
    .sort(
      (left, right) =>
        Number(right.is_default) - Number(left.is_default) ||
        left.created_at.localeCompare(right.created_at) ||
        left.id.localeCompare(right.id)
    );
}

export async function getCoworker(
  db: Firestore,
  userId: string,
  id: string
): Promise<Coworker | null> {
  if (!id || id.includes("/")) return null;
  const snapshot = await db.collection(COLLECTIONS.WORK_COWORKERS).doc(id).get();
  return snapshot.exists ? readCoworker(id, snapshot.data(), userId) : null;
}

export async function createCoworker(
  db: Firestore,
  userId: string,
  input: Record<string, unknown>,
  options: { tenantId?: string | null; now?: string } = {}
): Promise<Coworker> {
  const fields = normalizeCoworkerFields(input);
  const now = isoNow(options.now);
  if (!(await defaultWasDeleted(db, userId))) await ensureDefaultCoworker(db, userId, options);
  return insertCoworker(db, userId, fields, {
    tenantId: options.tenantId ?? userId,
    now,
  });
}

async function insertCoworker(
  db: Firestore,
  userId: string,
  fields: CoworkerFields,
  options: { tenantId: string; now: string }
): Promise<Coworker> {
  const reference = db.collection(COLLECTIONS.WORK_COWORKERS).doc();
  return db.runTransaction(async (transaction) => {
    const existing = await transaction.get(
      db
        .collection(COLLECTIONS.WORK_COWORKERS)
        .where("user_id", "==", userId)
        .limit(COWORKER_HISTORY_LIMIT)
    );
    assertCoworkerRosterCapacity(existing.docs.map((doc) => doc.data()));
    if (existing.docs.filter((doc) => !doc.data().retired_at).length >= COWORKER_LIMIT) {
      throw new CoworkerValidationError(
        `You can keep at most ${COWORKER_LIMIT} on your roster. Delete one to add another.`,
        409
      );
    }
    const created: Coworker = {
      id: reference.id,
      user_id: userId,
      tenant_id: options.tenantId,
      version: 1,
      ...fields,
      avatar_seed: newAvatarSeed(reference.id),
      is_default: false,
      pinned_at: null,
      hidden_at: null,
      created_at: options.now,
      updated_at: options.now,
      retired_at: null,
      retirement_reason: null,
      parent_ids: [],
      generation: 1,
      quality_ids: [],
    };
    transaction.set(reference, persisted(created));
    return created;
  });
}

/** Owner-only, optimistic edit. A stale window cannot overwrite a newer one. */
export async function updateCoworker(
  db: Firestore,
  userId: string,
  id: string,
  input: { expectedVersion: unknown; patch: Record<string, unknown>; now?: string }
): Promise<Coworker> {
  const expectedVersion = input.expectedVersion;
  if (!Number.isInteger(expectedVersion) || (expectedVersion as number) < 1) {
    throw new CoworkerValidationError("A valid version is required.");
  }
  const now = isoNow(input.now);
  const reference = db.collection(COLLECTIONS.WORK_COWORKERS).doc(id);
  const profileReference = db.collection(COLLECTIONS.WORK_AGENTS).doc(userId);

  return db.runTransaction(async (transaction) => {
    const [snapshot, profileSnapshot] = await Promise.all([
      transaction.get(reference),
      transaction.get(profileReference),
    ]);
    const current = snapshot.exists ? readCoworker(id, snapshot.data(), userId) : null;
    if (!current) throw new CoworkerValidationError("Not found.", 404);
    if (current.version !== expectedVersion) {
      throw new CoworkerValidationError(
        "This changed in another window. Refresh and try again.",
        409
      );
    }
    const fields = applyCoworkerPatch(current, input.patch);
    const updated: Coworker = {
      ...current,
      ...fields,
      version: current.version + 1,
      updated_at: now,
    };
    transaction.set(reference, persisted(updated));
    // The default worker is the owner's existing personal agent, so renaming it
    // renames that agent too and the two never disagree.
    const profile = profileSnapshot.data();
    if (
      current.is_default &&
      fields.name !== current.name &&
      profileSnapshot.exists &&
      profile?.user_id === userId &&
      Number.isInteger(profile.version)
    ) {
      transaction.set(profileReference, {
        ...profile,
        name: fields.name,
        version: (profile.version as number) + 1,
        updated_at: now,
      });
    }
    return updated;
  });
}

export type CoworkerFlag = "pin" | "unpin" | "hide" | "unhide";

/**
 * Pinning and hiding are personal, version-free toggles: each sets only its own
 * field, so pinning a hidden worker keeps it hidden. The default worker cannot
 * be hidden, because the roster must always have somewhere to start.
 */
export async function setCoworkerFlag(
  db: Firestore,
  userId: string,
  id: string,
  flag: CoworkerFlag,
  options: { now?: string } = {}
): Promise<Coworker> {
  const now = isoNow(options.now);
  const reference = db.collection(COLLECTIONS.WORK_COWORKERS).doc(id);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const current = snapshot.exists ? readCoworker(id, snapshot.data(), userId) : null;
    if (!current) throw new CoworkerValidationError("Not found.", 404);
    if (flag === "hide" && current.is_default) {
      throw new CoworkerValidationError("The default one cannot be hidden.", 409);
    }
    const updated: Coworker = {
      ...current,
      pinned_at:
        flag === "pin" ? (current.pinned_at ?? now) : flag === "unpin" ? null : current.pinned_at,
      hidden_at:
        flag === "hide" ? (current.hidden_at ?? now) : flag === "unhide" ? null : current.hidden_at,
      updated_at: now,
    };
    transaction.set(reference, persisted(updated));
    return updated;
  });
}

export async function duplicateCoworker(
  db: Firestore,
  userId: string,
  id: string,
  options: { now?: string } = {}
): Promise<Coworker> {
  const source = await getCoworker(db, userId, id);
  if (!source) throw new CoworkerValidationError("Not found.", 404);
  if (source.retired_at) throw new CoworkerValidationError("This worker is retired.", 409);
  const suffix = " (copy)";
  const name = `${source.name.slice(0, 60 - suffix.length)}${suffix}`;
  return insertCoworker(
    db,
    userId,
    {
      name: normalizeCoworkerName(name),
      title: source.title,
      role: source.role,
      ability_ids: source.ability_ids ? [...source.ability_ids] : null,
      computer: source.computer,
      ai_providers: source.ai_providers ?? [],
    },
    { tenantId: source.tenant_id, now: isoNow(options.now) }
  );
}

export function assertCoworkerRosterCapacity(documents: Record<string, unknown>[], adding = 1) {
  if (documents.length + adding > COWORKER_HISTORY_LIMIT) {
    throw new CoworkerValidationError("Your worker history is full. Remove an archived worker first.", 409);
  }
  if (documents.filter((doc) => !doc.retired_at).length + adding > COWORKER_LIMIT) {
    throw new CoworkerValidationError(`Your roster can have at most ${COWORKER_LIMIT} active workers.`, 409);
  }
}

/** Read in the authority transaction so retirement racing a start forces a retry. */
export async function assertCoworkerActiveInTransaction(
  db: Firestore, transaction: Transaction, userId: string, coworkerId: string | null | undefined
) {
  if (!coworkerId) return;
  if (coworkerId.includes("/")) throw new CoworkerValidationError("Invalid worker.");
  const snapshot = await transaction.get(db.collection(COLLECTIONS.WORK_COWORKERS).doc(coworkerId));
  const worker = readCoworker(coworkerId, snapshot.data(), userId);
  if (!worker) throw new CoworkerValidationError("Worker not found.", 404);
  if (worker.retired_at) throw new CoworkerValidationError("This worker is retired and cannot take work.", 409);
}

/**
 * Deletes any worker at any time. Its unfinished tasks are canceled first (the same way the user cancels one, which
 * also stops a running cycle), so no task is left answering to a worker that no longer exists. Deleting the default
 * worker leaves a tombstone so the roster stays without it; asking for it explicitly (its chat) recreates it blank.
 */
export async function deleteCoworker(
  db: Firestore,
  userId: string,
  id: string
): Promise<void> {
  const current = await getCoworker(db, userId, id);
  if (!current) throw new CoworkerValidationError("Not found.", 404);
  await cancelOpenMissions(db, userId, id);
  await db.collection(COLLECTIONS.WORK_COWORKERS).doc(id).delete();
  if (current.is_default) {
    await db.collection(COLLECTIONS.WORK_COWORKERS).doc(defaultTombstoneId(userId)).set({ deleted_at: new Date().toISOString() });
  }
}

async function cancelOpenMissions(db: Firestore, userId: string, coworkerId: string) {
  // Imported here because the mission store itself imports this module.
  const { controlWorkMission } = await import("../mission-store");
  const snapshot = await db
    .collection(COLLECTIONS.WORK_MISSIONS)
    .where("user_id", "==", userId)
    .limit(OPEN_MISSION_SCAN_LIMIT)
    .get();
  for (const document of snapshot.docs) {
    const data = document.data();
    if (
      data?.coworker_id !== coworkerId ||
      typeof data.status !== "string" ||
      TERMINAL_MISSION_STATUSES.has(data.status)
    ) {
      continue;
    }
    try {
      await controlWorkMission(db, userId, document.id, "cancel", {
        expectedVersion: typeof data.version === "number" ? data.version : 1,
      });
    } catch {
      // A task that cannot be canceled cleanly (a version race, an unreadable record) must not keep the worker alive.
      await document.ref.set({ status: "canceled" }, { merge: true });
    }
  }
}
