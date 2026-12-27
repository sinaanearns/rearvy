import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import { BUILT_IN_ABILITY_IDS } from "../abilities";
import { controlWorkMission } from "../mission-store";
import { normalizeWorkMissionDocument } from "../missions";
import {
  GROUP_LIMIT, QUALITY_LIMIT, REVIEW_LIMIT, groupFieldsSchema, groupSchema,
  inheritedAbilities, parseEcosystemInput, qualitySchema, relevantQualities,
  reviewSchema, usefulness, workerIdSchema,
  type CoworkerGroup, type CoworkerQuality, type CoworkerReview,
} from "./coworker-ecosystem";
import { CoworkerValidationError, COWORKER_HISTORY_LIMIT, newAvatarSeed, normalizeCoworkerFields, type Coworker } from "./coworker-model";
import { assertCoworkerRosterCapacity, ensureDefaultCoworker, getCoworker, listCoworkers, readCoworker } from "./coworker-store";

function persisted<T extends { id: string }>(record: T) {
  const { id: _id, ...data } = record;
  return data;
}
function nowIso(value?: string) {
  const date = new Date(value ?? Date.now());
  if (!Number.isFinite(date.getTime())) throw new CoworkerValidationError("Invalid timestamp.");
  return date.toISOString();
}
function activeWorker(id: string, data: Record<string, unknown> | undefined, userId: string) {
  const worker = readCoworker(id, data, userId);
  if (!worker || worker.tenant_id !== userId) throw new CoworkerValidationError("Worker not found.", 404);
  if (worker.retired_at) throw new CoworkerValidationError("A retired worker cannot participate.", 409);
  return worker;
}
function expectedVersion(current: { version: number }, version: unknown) {
  if (!Number.isInteger(version) || current.version !== version) {
    throw new CoworkerValidationError("This changed in another window. Refresh and try again.", 409);
  }
}

async function ownedRecords<T>(db: Firestore, collection: string, userId: string, schema: import("zod").z.ZodType<T>, limit: number) {
  const snapshot = await db.collection(collection).where("user_id", "==", userId).limit(limit).get();
  return snapshot.docs.flatMap((doc) => {
    const data = doc.data();
    const parsed = schema.safeParse({ ...data, id: doc.id });
    return data.tenant_id === userId && parsed.success ? [parsed.data] : [];
  });
}
export function listCoworkerGroups(db: Firestore, userId: string) {
  return ownedRecords(db, COLLECTIONS.WORK_COWORKER_GROUPS, userId, groupSchema, GROUP_LIMIT);
}
export function listCoworkerQualities(db: Firestore, userId: string) {
  return ownedRecords(db, COLLECTIONS.WORK_COWORKER_QUALITIES, userId, qualitySchema, QUALITY_LIMIT);
}
export function listCoworkerReviews(db: Firestore, userId: string) {
  return ownedRecords(db, COLLECTIONS.WORK_COWORKER_REVIEWS, userId, reviewSchema, REVIEW_LIMIT);
}
export async function getCoworkerEcosystem(db: Firestore, userId: string) {
  const [coworkers, groups, qualities, reviews] = await Promise.all([
    listCoworkers(db, userId), listCoworkerGroups(db, userId),
    listCoworkerQualities(db, userId), listCoworkerReviews(db, userId),
  ]);
  return { coworkers, groups, qualities, reviews, performance: Object.fromEntries(coworkers.map((w) => [w.id, usefulness(reviews, w.id)])) };
}

/** Membership changes and moves are atomic, owner scoped and optimistic. */
export async function saveCoworkerGroup(db: Firestore, userId: string, input: Record<string, unknown>) {
  const fields = parseEcosystemInput(groupFieldsSchema, { name: input.name, purpose: input.purpose, memberIds: input.memberIds });
  const id = input.id === undefined ? null : parseEcosystemInput(workerIdSchema, input.id);
  const collection = db.collection(COLLECTIONS.WORK_COWORKER_GROUPS);
  const reference = id ? collection.doc(id) : collection.doc();
  const now = nowIso();
  return db.runTransaction(async (tx) => {
    const [groups, members] = await Promise.all([
      tx.get(db.collection(COLLECTIONS.WORK_COWORKER_GROUPS).where("user_id", "==", userId).limit(GROUP_LIMIT)),
      Promise.all(fields.memberIds.map((memberId) => tx.get(db.collection(COLLECTIONS.WORK_COWORKERS).doc(memberId)))),
    ]);
    members.forEach((doc) => activeWorker(doc.id, doc.data(), userId));
    const currentDoc = groups.docs.find((doc) => doc.id === id);
    const current = currentDoc ? parseEcosystemInput(groupSchema, { ...currentDoc.data(), id }) : null;
    if (id && (!current || current.tenant_id !== userId)) throw new CoworkerValidationError("Group not found.", 404);
    if (current) expectedVersion(current, input.expectedVersion);
    else if (groups.docs.length >= GROUP_LIMIT) throw new CoworkerValidationError("Your groups are full. Remove an empty group first.", 409);
    const group: CoworkerGroup = {
      id: reference.id, user_id: userId, tenant_id: userId,
      name: fields.name, purpose: fields.purpose, member_ids: fields.memberIds,
      version: (current?.version ?? 0) + 1,
      created_at: current?.created_at ?? now, updated_at: now,
    };
    tx.set(reference, persisted(group));
    return group;
  });
}

export async function changeCoworkerMembership(db: Firestore, userId: string, input: {
  coworkerId: string; groupId: string; action: "join" | "leave"; expectedVersion: number; leaveGroupId?: string;
}) {
  const workerId = parseEcosystemInput(workerIdSchema, input.coworkerId);
  const groupId = parseEcosystemInput(workerIdSchema, input.groupId);
  const oldId = input.leaveGroupId ? parseEcosystemInput(workerIdSchema, input.leaveGroupId) : null;
  return db.runTransaction(async (tx) => {
    const workerRef = db.collection(COLLECTIONS.WORK_COWORKERS).doc(workerId);
    const groupRef = db.collection(COLLECTIONS.WORK_COWORKER_GROUPS).doc(groupId);
    const oldRef = oldId && oldId !== groupId ? db.collection(COLLECTIONS.WORK_COWORKER_GROUPS).doc(oldId) : null;
    const [workerDoc, groupDoc, oldDoc] = await Promise.all([tx.get(workerRef), tx.get(groupRef), oldRef ? tx.get(oldRef) : null]);
    activeWorker(workerId, workerDoc.data(), userId);
    const group = parseEcosystemInput(groupSchema, { ...groupDoc.data(), id: groupId });
    if (group.user_id !== userId || group.tenant_id !== userId) throw new CoworkerValidationError("Group not found.", 404);
    expectedVersion(group, input.expectedVersion);
    const old = oldDoc?.exists ? parseEcosystemInput(groupSchema, { ...oldDoc.data(), id: oldId }) : null;
    if (oldId && (!old || old.user_id !== userId || old.tenant_id !== userId)) throw new CoworkerValidationError("Previous group not found.", 404);
    const now = nowIso();
    const updated = { ...group, version: group.version + 1, updated_at: now,
      member_ids: input.action === "join" ? [...new Set([...group.member_ids, workerId])] : group.member_ids.filter((id) => id !== workerId) };
    if (updated.member_ids.length > 12) throw new CoworkerValidationError("A group can have at most 12 members.");
    tx.set(groupRef, persisted(updated));
    if (old && oldRef && input.action === "join") tx.set(oldRef, persisted({ ...old, member_ids: old.member_ids.filter((id) => id !== workerId), version: old.version + 1, updated_at: now }));
    return updated;
  });
}

export async function breedCoworkers(db: Firestore, userId: string, input: Record<string, unknown>) {
  const parentIds = parseEcosystemInput(workerIdSchema.array().length(2), input.parentIds);
  if (parentIds[0] === parentIds[1]) throw new CoworkerValidationError("Choose two different parents.");
  const name = normalizeCoworkerFields({ name: input.name }).name;
  await ensureDefaultCoworker(db, userId);
  const childRef = db.collection(COLLECTIONS.WORK_COWORKERS).doc();
  const now = nowIso();
  return db.runTransaction(async (tx) => {
    const [roster, parents, qualityDocs] = await Promise.all([
      tx.get(db.collection(COLLECTIONS.WORK_COWORKERS).where("user_id", "==", userId).limit(COWORKER_HISTORY_LIMIT)),
      Promise.all(parentIds.map((id) => tx.get(db.collection(COLLECTIONS.WORK_COWORKERS).doc(id)))),
      tx.get(db.collection(COLLECTIONS.WORK_COWORKER_QUALITIES).where("user_id", "==", userId).limit(QUALITY_LIMIT)),
    ]);
    assertCoworkerRosterCapacity(roster.docs.map((doc) => doc.data()));
    const [left, right] = parents.map((doc) => activeWorker(doc.id, doc.data(), userId));
    const role = [left, right].map((parent) => `${parent.name}${parent.title ? ` (${parent.title})` : ""}:\n${parent.role || "Use your available abilities to help with the assigned work."}`).join("\n\n");
    if (role.length > 2_000) throw new CoworkerValidationError("The parents' combined instructions exceed 2,000 characters. Shorten them before breeding.");
    const qualities = qualityDocs.docs.flatMap((doc) => {
      const q = qualitySchema.safeParse({ ...doc.data(), id: doc.id });
      return q.success && q.data.tenant_id === userId && (parentIds.includes(q.data.source_coworker_id) || left.quality_ids?.includes(doc.id) || right.quality_ids?.includes(doc.id)) ? [doc.id] : [];
    });
    const child: Coworker = {
      id: childRef.id, user_id: userId, tenant_id: userId, version: 1, name,
      title: "Bred specialist", role, ability_ids: inheritedAbilities(left, right),
      computer: left.computer === right.computer ? left.computer : "auto",
      avatar_seed: newAvatarSeed(childRef.id), is_default: false,
      pinned_at: null, hidden_at: null, retired_at: null, retirement_reason: null,
      parent_ids: parentIds, generation: Math.max(left.generation ?? 1, right.generation ?? 1) + 1,
      quality_ids: qualities, created_at: now, updated_at: now,
    };
    tx.set(childRef, persisted(child));
    return child;
  });
}

/** A lesson requires a completed cycle and successful receipts for that ability. */
export async function shareCoworkerQuality(db: Firestore, userId: string, input: Record<string, unknown>) {
  const workerId = parseEcosystemInput(workerIdSchema, input.coworkerId);
  const cycleId = parseEcosystemInput(workerIdSchema, input.cycleId);
  const abilityId = parseEcosystemInput(workerIdSchema, input.abilityId);
  if (!BUILT_IN_ABILITY_IDS.includes(abilityId)) throw new CoworkerValidationError("Unknown ability.");
  if (typeof input.lesson !== "string" || !input.lesson.trim() || input.lesson.length > 1_000) throw new CoworkerValidationError("A lesson must be 1 to 1,000 characters.");
  const lesson = redactSensitiveMemoryText(input.lesson).trim();
  const id = createHash("sha256").update(`${userId}:${cycleId}:${abilityId}:${lesson}`).digest("hex");
  const ref = db.collection(COLLECTIONS.WORK_COWORKER_QUALITIES).doc(id);
  return db.runTransaction(async (tx) => {
    const [workerDoc, cycleDoc, existing, history] = await Promise.all([
      tx.get(db.collection(COLLECTIONS.WORK_COWORKERS).doc(workerId)),
      tx.get(db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc(cycleId)), tx.get(ref),
      tx.get(db.collection(COLLECTIONS.WORK_COWORKER_QUALITIES).where("user_id", "==", userId).limit(QUALITY_LIMIT)),
    ]);
    activeWorker(workerId, workerDoc.data(), userId);
    const cycle = cycleDoc.data();
    if (!cycle || cycle.user_id !== userId || cycle.tenant_id !== userId || cycle.status !== "completed" || !cycle.finished_at || typeof cycle.mission_id !== "string") throw new CoworkerValidationError("Choose a completed cycle with recorded results.");
    const missionDoc = await tx.get(db.collection(COLLECTIONS.WORK_MISSIONS).doc(cycle.mission_id));
    const mission = missionDoc.data();
    if (!mission || mission.user_id !== userId || mission.tenant_id !== userId || mission.coworker_id !== workerId) throw new CoworkerValidationError("This cycle does not belong to that worker.", 404);
    const receiptIds = Array.isArray(cycle.receipt_ids) ? cycle.receipt_ids.slice(0, 10).filter((id): id is string => typeof id === "string" && !id.includes("/")) : [];
    const receipts = await Promise.all(receiptIds.map((id) => tx.get(db.collection(COLLECTIONS.WORK_ACTION_RECEIPTS).doc(id))));
    const evidenceIds = receipts.filter((doc) => {
      const r = doc.data();
      return r?.user_id === userId && r.tenant_id === userId && r.cycle_id === cycleId && r.mission_id === cycle.mission_id && r.capability_id === abilityId && r.status === "succeeded" && r.finished_at;
    }).map((doc) => doc.id);
    if (!evidenceIds.length) throw new CoworkerValidationError("This cycle has no successful receipt for that ability.");
    if (existing.exists) return parseEcosystemInput(qualitySchema, { ...existing.data(), id });
    if (history.docs.length >= QUALITY_LIMIT) throw new CoworkerValidationError("Your shared lessons are full.", 409);
    const quality = parseEcosystemInput(qualitySchema, {
      id, user_id: userId, tenant_id: userId, source_coworker_id: workerId,
      source_mission_id: cycle.mission_id, source_cycle_id: cycleId,
      evidence_receipt_ids: evidenceIds, ability_id: abilityId, lesson,
      shared: input.shared !== false, created_at: nowIso(),
    });
    tx.set(ref, persisted(quality));
    return quality;
  });
}

/** Stop new authority first, detach from groups, then cancel through the existing lease revoker. Retrying finishes an interrupted retirement. */
export async function retireCoworker(db: Firestore, userId: string, id: string, input: { expectedVersion: unknown; reason?: unknown }) {
  parseEcosystemInput(workerIdSchema, id);
  const now = nowIso();
  const ref = db.collection(COLLECTIONS.WORK_COWORKERS).doc(id);
  const worker = await db.runTransaction(async (tx) => {
    const [doc, groups] = await Promise.all([tx.get(ref), tx.get(db.collection(COLLECTIONS.WORK_COWORKER_GROUPS).where("user_id", "==", userId).limit(GROUP_LIMIT))]);
    const current = readCoworker(id, doc.data(), userId);
    if (!current || current.tenant_id !== userId) throw new CoworkerValidationError("Worker not found.", 404);
    if (current.is_default) throw new CoworkerValidationError("The default worker cannot be retired.", 409);
    if (current.retired_at) return current;
    expectedVersion(current, input.expectedVersion);
    const retired = { ...current, retired_at: now, retirement_reason: typeof input.reason === "string" ? redactSensitiveMemoryText(input.reason).slice(0, 1_000) : "Retired by owner", version: current.version + 1, updated_at: now };
    tx.set(ref, persisted(retired));
    for (const groupDoc of groups.docs) {
      const parsed = groupSchema.safeParse({ ...groupDoc.data(), id: groupDoc.id });
      if (parsed.success && parsed.data.tenant_id === userId && parsed.data.member_ids.includes(id)) tx.set(groupDoc.ref, persisted({ ...parsed.data, member_ids: parsed.data.member_ids.filter((member) => member !== id), version: parsed.data.version + 1, updated_at: now }));
    }
    return retired;
  });
  const missions = await db.collection(COLLECTIONS.WORK_MISSIONS).where("user_id", "==", userId).limit(200).get();
  for (const doc of missions.docs) {
    const data = doc.data();
    if (data.coworker_id !== id || ["completed", "failed", "canceled"].includes(data.status)) continue;
    // Re-read each time: a scheduler may have changed a task while the roster was being retired.
    for (let attempt = 0; attempt < 3; attempt++) {
      const currentDoc = await doc.ref.get();
      const data = currentDoc.data();
      if (!data) break;
      const mission = normalizeWorkMissionDocument(doc.id, data);
      if (["completed", "failed", "canceled"].includes(mission.status)) break;
      try { await controlWorkMission(db, userId, doc.id, "cancel", { expectedVersion: mission.version }); break; }
      catch (error) { if (attempt === 2) throw error; }
    }
  }
  return worker;
}

/** Owner feedback is evidence about usefulness; outages and inactivity never count as a negative rating. */
export async function reviewCoworkerWork(db: Firestore, userId: string, input: Record<string, unknown>) {
  const workerId = parseEcosystemInput(workerIdSchema, input.coworkerId);
  const cycleId = parseEcosystemInput(workerIdSchema, input.cycleId);
  if (typeof input.useful !== "boolean") throw new CoworkerValidationError("Choose useful or unhelpful.");
  const reviewId = createHash("sha256").update(`${userId}:${cycleId}`).digest("hex");
  const ref = db.collection(COLLECTIONS.WORK_COWORKER_REVIEWS).doc(reviewId);
  const result = await db.runTransaction(async (tx) => {
    const [workerDoc, cycleDoc, reviews] = await Promise.all([
      tx.get(db.collection(COLLECTIONS.WORK_COWORKERS).doc(workerId)), tx.get(db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc(cycleId)),
      tx.get(db.collection(COLLECTIONS.WORK_COWORKER_REVIEWS).where("user_id", "==", userId).limit(REVIEW_LIMIT)),
    ]);
    const worker = activeWorker(workerId, workerDoc.data(), userId);
    const cycle = cycleDoc.data();
    if (!cycle || cycle.user_id !== userId || cycle.tenant_id !== userId || cycle.status !== "completed" || typeof cycle.mission_id !== "string") throw new CoworkerValidationError("Only completed work can be reviewed.");
    const mission = (await tx.get(db.collection(COLLECTIONS.WORK_MISSIONS).doc(cycle.mission_id))).data();
    if (mission?.user_id !== userId || mission.tenant_id !== userId || mission.coworker_id !== workerId) throw new CoworkerValidationError("This work belongs to another worker.", 404);
    if (reviews.docs.length >= REVIEW_LIMIT && !reviews.docs.some((d) => d.id === reviewId)) throw new CoworkerValidationError("Your review history is full.", 409);
    const review = parseEcosystemInput(reviewSchema, { id: reviewId, user_id: userId, tenant_id: userId, coworker_id: workerId, mission_id: cycle.mission_id, cycle_id: cycleId, useful: input.useful, note: typeof input.note === "string" ? redactSensitiveMemoryText(input.note).slice(0, 1_000) : "", created_at: nowIso() });
    const history = reviews.docs.flatMap((d) => { const r = reviewSchema.safeParse({ ...d.data(), id: d.id }); return r.success && r.data.tenant_id === userId && d.id !== reviewId ? [r.data] : []; });
    const performance = usefulness([...history, review], workerId);
    tx.set(ref, persisted(review));
    return { review, performance, worker };
  });
  const retired = input.retireIfUnhelpful === true && result.performance.shouldRetire && !result.worker.is_default
    ? await retireCoworker(db, userId, workerId, { expectedVersion: result.worker.version, reason: "The owner rated the last three distinct tasks unhelpful." }) : null;
  return { ...result, retired };
}

/** Real teammate receipts and successful lessons become the next plan's reference context. */
export async function loadCoworkerCollaborationContext(db: Firestore, userId: string, coworkerId: string, objective: string) {
  const [worker, groups, qualities] = await Promise.all([getCoworker(db, userId, coworkerId), listCoworkerGroups(db, userId), listCoworkerQualities(db, userId)]);
  if (!worker || worker.retired_at || worker.tenant_id !== userId) return null;
  const memberships = groups.filter((g) => g.member_ids.includes(coworkerId));
  const teammates = [...new Set(memberships.flatMap((g) => g.member_ids))].filter((id) => id !== coworkerId);
  const missions = teammates.length ? await db.collection(COLLECTIONS.WORK_MISSIONS).where("user_id", "==", userId).limit(200).get() : null;
  const teammateMissions = missions?.docs.filter((doc) => doc.data().tenant_id === userId && teammates.includes(doc.data().coworker_id)).slice(0, 8) ?? [];
  const updates = await Promise.all(teammateMissions.map(async (mission) => {
    const cycles = await db.collection(COLLECTIONS.WORK_MISSION_CYCLES).where("mission_id", "==", mission.id).limit(20).get();
    return cycles.docs.filter((doc) => doc.data().user_id === userId && doc.data().tenant_id === userId && doc.data().status === "completed")
      .sort((a, b) => String(b.data().finished_at).localeCompare(String(a.data().finished_at))).slice(0, 2)
      .map((cycle) => ({ coworkerId: mission.data().coworker_id, missionId: mission.id, cycleId: cycle.id, summary: redactSensitiveMemoryText(String(cycle.data().summary ?? "")).slice(0, 1_000) }));
  }));
  return JSON.stringify({ groups: memberships.map((g) => ({ id: g.id, name: g.name, purpose: g.purpose, memberIds: g.member_ids })), lessons: relevantQualities(qualities, worker, objective), teammateResults: updates.flat() });
}
