import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { z } from "zod";
import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { assertAgentMayStartWork, resolveAgentEntitlement } from "../agent/agent-entitlement";
import { assertOpenTaskCapacity, assertScheduleCapacity } from "../agent/agent-schedule-capacity";
import { authorizeWorkMissionAutopilot, normalizeWorkMissionCreateInput } from "../missions";
import { ensureAgentProfile } from "../agent/agent-profile";
import { groupSchema, parseEcosystemInput, workerIdSchema } from "./coworker-ecosystem";
import { COWORKER_HISTORY_LIMIT, CoworkerValidationError, newAvatarSeed, normalizeCoworkerFields, type Coworker } from "./coworker-model";
import { assertCoworkerRosterCapacity, ensureDefaultCoworker, readCoworker } from "./coworker-store";
import { buildCoworkerMissionInput } from "./coworker-start";

export const assignmentSchema = z.object({
  clientId: z.string().uuid(),
  instruction: z.string().trim().min(20).max(30_000),
  workItems: z.array(z.object({ coworkerId: workerIdSchema, instruction: z.string().trim().min(3).max(2_000) }).strict()).max(12).default([]),
  newWorker: z.object({ name: z.string(), title: z.string().optional(), role: z.string().optional() }).strict().optional(),
  groupId: workerIdSchema.optional(),
  mode: z.enum(["manual", "continuous"]).default("manual"),
  acknowledgeContinuous: z.boolean().default(false),
  modelCostLimitCents: z.number().int().min(1).max(1_000_000).default(500),
  timezone: z.string().max(100).default("UTC"),
}).strict();
export type CoworkerAssignmentInput = z.input<typeof assignmentSchema>;
export type CoworkerAssignment = {
  id: string; user_id: string; tenant_id: string; request_hash: string;
  mission_ids: string[]; coworker_ids: string[]; group_id: string | null;
  mode: "manual" | "continuous"; created_at: string;
};
function persisted<T extends { id: string }>(record: T) { const { id: _id, ...data } = record; return data; }

/** Creates the whole team handoff once, atomically. No partial team or orphan worker survives a refusal. */
export async function assignCoworkerWork(db: Firestore, userId: string, input: unknown) {
  const request = parseEcosystemInput(assignmentSchema, input);
  if (request.newWorker ? request.workItems.length > 0 : request.workItems.length === 0) throw new CoworkerValidationError("Choose existing workers or create one new worker.");
  if (new Set(request.workItems.map((w) => w.coworkerId)).size !== request.workItems.length) throw new CoworkerValidationError("Each worker can have only one part in this assignment.");
  if (request.mode === "continuous" && !request.acknowledgeContinuous) throw new CoworkerValidationError("Confirm that these workers may keep working until you stop them.");
  try { new Intl.DateTimeFormat("en", { timeZone: request.timezone }).format(); } catch { throw new CoworkerValidationError("Choose a valid timezone."); }
  const id = createHash("sha256").update(`${userId}:${request.clientId}`).digest("hex");
  const hash = createHash("sha256").update(JSON.stringify(request)).digest("hex");
  const assignmentRef = db.collection(COLLECTIONS.WORK_COWORKER_ASSIGNMENTS).doc(id);
  // A successful retry remains readable even if the account later loses its entitlement.
  const previous = (await assignmentRef.get()).data();
  if (previous?.user_id === userId) {
    if (previous.request_hash !== hash) throw new CoworkerValidationError("This request id was already used for different work.", 409);
    return { assignment: { id, ...previous } as CoworkerAssignment, created: false };
  }
  const entitlement = await resolveAgentEntitlement(db, userId);
  assertAgentMayStartWork(entitlement);
  await ensureDefaultCoworker(db, userId);
  await ensureAgentProfile(db, userId);
  const newFields = request.newWorker ? normalizeCoworkerFields(request.newWorker) : null;
  const workerRef = newFields ? db.collection(COLLECTIONS.WORK_COWORKERS).doc() : null;
  const count = newFields ? 1 : request.workItems.length;
  if (request.modelCostLimitCents < count) throw new CoworkerValidationError("The total model budget must allow at least one cent per worker.");
  const missionRefs = Array.from({ length: count }, () => db.collection(COLLECTIONS.WORK_MISSIONS).doc());
  const now = new Date().toISOString();
  return db.runTransaction(async (tx) => {
    const [existing, roster, missions, groupDoc] = await Promise.all([
      tx.get(assignmentRef),
      tx.get(db.collection(COLLECTIONS.WORK_COWORKERS).where("user_id", "==", userId).limit(COWORKER_HISTORY_LIMIT)),
      tx.get(db.collection(COLLECTIONS.WORK_MISSIONS).where("user_id", "==", userId).limit(200)),
      request.groupId ? tx.get(db.collection(COLLECTIONS.WORK_COWORKER_GROUPS).doc(request.groupId)) : null,
    ]);
    if (existing.exists) {
      const data = existing.data()!;
      if (data.request_hash !== hash) throw new CoworkerValidationError("This request id was already used for different work.", 409);
      return { assignment: { id, ...data } as CoworkerAssignment, created: false };
    }
    if (workerRef) assertCoworkerRosterCapacity(roster.docs.map((doc) => doc.data()));
    const child: Coworker | null = workerRef && newFields ? {
      id: workerRef.id, user_id: userId, tenant_id: userId, version: 1, ...newFields,
      avatar_seed: newAvatarSeed(workerRef.id), is_default: false, pinned_at: null, hidden_at: null,
      parent_ids: [], generation: 1, quality_ids: [], retired_at: null, retirement_reason: null,
      created_at: now, updated_at: now,
    } : null;
    const workers = child ? [child] : request.workItems.map((item) => {
      const doc = roster.docs.find((doc) => doc.id === item.coworkerId);
      const worker = readCoworker(item.coworkerId, doc?.data(), userId);
      if (!worker || worker.tenant_id !== userId) throw new CoworkerValidationError("Worker not found.", 404);
      if (worker.retired_at) throw new CoworkerValidationError(`${worker.name} is retired.`, 409);
      return worker;
    });
    const group = groupDoc ? parseEcosystemInput(groupSchema, { ...groupDoc.data(), id: groupDoc.id }) : null;
    if (group && (group.user_id !== userId || group.tenant_id !== userId || workers.some((w) => !group.member_ids.includes(w.id)))) throw new CoworkerValidationError("Choose current members of your group.", 409);
    const statuses: unknown[] = missions.docs.map((doc) => doc.data().status);
    const budgetEach = Math.floor(request.modelCostLimitCents / count);
    const createdMissions: WorkMission[] = workers.map((worker, index) => {
      assertOpenTaskCapacity(statuses); statuses.push("draft");
      const part = child ? "Complete the requested work." : request.workItems[index].instruction;
      const instruction = count > 1 ? `${request.instruction}\n\nYour assigned part: ${part}\nOther assigned workers: ${workers.filter((w) => w.id !== worker.id).map((w) => `${w.name}: ${request.workItems.find((i) => i.coworkerId === w.id)?.instruction}`).join("; ")}\nCoordinate through your group's completed results. Focus on your part and do not duplicate another worker's work.` : request.instruction;
      const raw = normalizeWorkMissionCreateInput(buildCoworkerMissionInput(worker, {
        instruction, titleSource: count > 1 ? `${worker.name}: ${part}` : request.instruction,
        mode: request.mode, timezone: request.timezone,
        modelCostLimitCents: budgetEach + (index === 0 ? request.modelCostLimitCents % count : 0), externalSpendLimitCents: 0,
      }), { userId, tenantId: userId, now });
      const mission: WorkMission = { id: missionRefs[index].id, ...raw, coworker_id: worker.id };
      return request.mode === "continuous" ? authorizeWorkMissionAutopilot(mission, { expectedVersion: mission.version, acknowledgedModelCostLimitCents: mission.budget.model_cost_limit_cents, acknowledgedExternalSpendLimitCents: 0, now }) : mission;
    });
    if (request.mode === "continuous") {
      // Include every other new schedule in the same admission check.
      await assertScheduleCapacity(tx, db, { userId, mission: createdMissions[0], entitlement, adding: count });
    }
    let groupId = group?.id ?? null;
    if (!groupId && count > 1) {
      const groups = await tx.get(db.collection(COLLECTIONS.WORK_COWORKER_GROUPS).where("user_id", "==", userId).limit(24));
      if (groups.docs.length >= 24) throw new CoworkerValidationError("Choose an existing group or remove an empty group first.", 409);
      const ref = db.collection(COLLECTIONS.WORK_COWORKER_GROUPS).doc();
      groupId = ref.id;
      tx.set(ref, persisted({ id: ref.id, user_id: userId, tenant_id: userId, version: 1, name: request.instruction.split(/\r?\n/)[0].slice(0, 80), purpose: request.instruction.slice(0, 2_000), member_ids: workers.map((w) => w.id), created_at: now, updated_at: now }));
    }
    const assignment: CoworkerAssignment = { id, user_id: userId, tenant_id: userId, request_hash: hash, mission_ids: createdMissions.map((m) => m.id), coworker_ids: workers.map((w) => w.id), group_id: groupId, mode: request.mode, created_at: now };
    if (child && workerRef) tx.set(workerRef, persisted(child));
    createdMissions.forEach((mission, index) => tx.set(missionRefs[index], persisted(mission)));
    tx.set(assignmentRef, persisted(assignment));
    return { assignment, created: true };
  });
}
