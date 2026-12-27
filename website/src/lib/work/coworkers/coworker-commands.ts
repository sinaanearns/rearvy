import { z } from "zod";
import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { breedCoworkers, changeCoworkerMembership, retireCoworker, reviewCoworkerWork, saveCoworkerGroup, shareCoworkerQuality } from "./coworker-ecosystem-store";
import { groupFieldsSchema, groupSchema, parseEcosystemInput, workerIdSchema } from "./coworker-ecosystem";
import { CoworkerValidationError } from "./coworker-model";

export const coworkerCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save_group"), ...groupFieldsSchema.shape, id: workerIdSchema.optional(), expectedVersion: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal("membership"), coworkerId: workerIdSchema, groupId: workerIdSchema, membership: z.enum(["join", "leave"]), expectedVersion: z.number().int().positive(), leaveGroupId: workerIdSchema.optional() }).strict(),
  z.object({ action: z.literal("delete_group"), groupId: workerIdSchema, expectedVersion: z.number().int().positive() }).strict(),
  z.object({ action: z.literal("breed"), parentIds: z.array(workerIdSchema).length(2), name: z.string().trim().min(1).max(60) }).strict(),
  z.object({ action: z.literal("share_quality"), coworkerId: workerIdSchema, cycleId: workerIdSchema, abilityId: workerIdSchema, lesson: z.string().trim().min(1).max(1_000), shared: z.boolean().default(true) }).strict(),
  z.object({ action: z.literal("review"), coworkerId: workerIdSchema, cycleId: workerIdSchema, useful: z.boolean(), note: z.string().max(1_000).optional(), retireIfUnhelpful: z.boolean().default(false) }).strict(),
  z.object({ action: z.literal("retire"), coworkerId: workerIdSchema, expectedVersion: z.number().int().positive(), reason: z.string().max(1_000).optional() }).strict(),
]);
export type CoworkerCommand = z.input<typeof coworkerCommandSchema>;

/** The UI, chat and mission tools use the exact same owner-scoped mutations. */
export async function executeCoworkerCommand(db: Firestore, userId: string, raw: unknown) {
  const command = parseEcosystemInput(coworkerCommandSchema, raw);
  switch (command.action) {
    case "save_group": return { group: await saveCoworkerGroup(db, userId, command) };
    case "membership": return { group: await changeCoworkerMembership(db, userId, { ...command, action: command.membership }) };
    case "breed": return { coworker: await breedCoworkers(db, userId, command) };
    case "share_quality": return { quality: await shareCoworkerQuality(db, userId, command) };
    case "review": return await reviewCoworkerWork(db, userId, command);
    case "retire": return { coworker: await retireCoworker(db, userId, command.coworkerId, command) };
    case "delete_group": {
      const ref = db.collection(COLLECTIONS.WORK_COWORKER_GROUPS).doc(command.groupId);
      await db.runTransaction(async (tx) => {
        const doc = await tx.get(ref);
        if (!doc.exists || doc.data()?.user_id !== userId || doc.data()?.tenant_id !== userId) throw new CoworkerValidationError("Group not found.", 404);
        const group = parseEcosystemInput(groupSchema, { ...doc.data(), id: doc.id });
        if (group.version !== command.expectedVersion) throw new CoworkerValidationError("This group changed. Refresh and try again.", 409);
        if (group.member_ids.length) throw new CoworkerValidationError("Remove all members before deleting this group.", 409);
        tx.delete(ref);
      });
      return { deleted: true };
    }
  }
}
