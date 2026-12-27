import { randomUUID } from "node:crypto";

import { adminDb } from "@/lib/firebase/admin";
import { writeAuditEvent } from "@/lib/audit/writer";
import { createFirestoreAssistantStore } from "./assistant-firestore-store";
import { createAssistantService, type Actor } from "./assistant-service";
import { createAssistant, type AssistantRecord } from "./assistants";
import { businessStore } from "./runtime";

export function assistantServiceFor(actor: Actor) {
  return createAssistantService({
    assistants: createFirestoreAssistantStore(adminDb),
    members: businessStore(),
    audit: async (event) => {
      await writeAuditEvent({
        userId: actor.memberId,
        category: "business_accounts",
        action: event.action,
        resourceId: event.resourceId,
        metadata: event.metadata,
        severity: "medium",
      });
    },
    newId: () => randomUUID(),
  });
}

/**
 * Gives a brand-new member their own unnamed assistant. Best effort: a failure
 * here must never undo the account that was just created, so the caller logs it.
 */
export async function createAssistantForNewMember(businessId: string, memberId: string): Promise<AssistantRecord> {
  const assistant = createAssistant({ id: randomUUID(), businessId, assigneeId: memberId, now: new Date() });
  await createFirestoreAssistantStore(adminDb).saveAssistant(assistant);
  return assistant;
}

/** What a person may see of an assistant: counts and assignments, never raw captured data. */
export function assistantView(assistant: AssistantRecord) {
  return {
    id: assistant.id,
    name: assistant.name,
    assigneeIds: assistant.assigneeIds,
    status: assistant.status,
    playbookCount: assistant.playbooks.length,
    conflictCount: assistant.playbookConflicts.length,
    memoryCount: assistant.memory.length,
    caps: assistant.caps ?? null,
    role: assistant.role ?? null,
    styleSampleCount: assistant.style.samples.length,
    updatedAt: assistant.updatedAt,
  };
}
