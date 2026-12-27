import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { aiCompletionService } from "@/lib/ai/model-router";
import { writeAuditEvent } from "@/lib/audit/writer";
import { createFirestoreAssistantStore } from "@/lib/business-accounts/assistant-firestore-store";
import { addMemoryNote } from "@/lib/business-accounts/assistants";
import { sendOwnerAlert } from "@/lib/business-accounts/owner-alert-runtime";
import { businessStore } from "@/lib/business-accounts/runtime";
import { createAlertingSpendGuard } from "@/lib/business-accounts/spend-runtime";
import { adminDb } from "@/lib/firebase/admin";
import { createFirestoreCallStore } from "@/lib/phone/call-firestore-store";
import { phoneServicesFor } from "@/lib/phone/runtime";
import { webhookUrlFor } from "@/lib/phone/webhook";
import { InitiativeSchema, runInitiatives } from "./initiatives";
import { createToolExecutor } from "./executors";
import { createPlanner } from "./planner";
import { createFirestoreTaskStore } from "./store";
import { PlanSchema, createAssistantWork, type TaskRecord } from "./tasks";

/** Tells the business owner (in the app and on their chat channels) that something needs them. */
async function notifyOwnerOf(businessId: string, input: { title: string; text: string; key: string }): Promise<void> {
  const members = await businessStore().listMembers(businessId);
  const ownerUid = members.find((member) => member.role === "owner" && member.status === "active")?.uid;
  if (!ownerUid) return;
  await sendOwnerAlert({
    userId: ownerUid,
    title: input.title,
    summary: input.text.slice(0, 160),
    messageText: input.text,
    severity: "info",
    source: "assistant-work",
    idempotencyKey: input.key,
    toChannels: true,
  });
}

/**
 * The assistants' work wired to Firestore, the low-cost model router, the
 * alerting spend guard and the phone services. Every action is audited under
 * the signed-in member.
 */
export function assistantWorkFor(request: NextRequest, memberId: string) {
  const assistants = createFirestoreAssistantStore(adminDb);
  const spend = createAlertingSpendGuard();
  const work = createAssistantWork({
    tasks: createFirestoreTaskStore(adminDb),
    assistants: { get: (id) => assistants.getAssistant(id), save: (assistant) => assistants.saveAssistant(assistant) },
    plan: createPlanner({
      spend,
      business: async (id) => businessStore().getBusiness(id),
      generate: async ({ system, prompt }) => {
        const result = await aiCompletionService.generateObject({
          task: "workflow_reasoning",
          schema: PlanSchema,
          system,
          prompt,
          timeoutMs: 30_000,
          maxCostTier: "low",
          cache: false,
        });
        return result.object;
      },
    }),
    execute: createToolExecutor({
      business: (id) => businessStore().getBusiness(id),
      assistant: (id) => assistants.getAssistant(id),
      addNote: async (assistant, text) => {
        await assistants.saveAssistant(addMemoryNote(assistant, { id: randomUUID(), text }, new Date()));
      },
      phoneServices: () => ({ ...phoneServicesFor(memberId), calls: createFirestoreCallStore(adminDb) }),
      answerUrlFor: (callId) => webhookUrlFor(request, "/api/phone/plivo/voice/answer", `?cid=${encodeURIComponent(callId)}`),
      notifyOwner: (input) => notifyOwnerOf(input.businessId, input),
      newId: () => randomUUID(),
    }),
    audit: async (event) => {
      await writeAuditEvent({
        userId: memberId,
        category: "assistant_work",
        action: event.action,
        resourceId: event.resourceId,
        metadata: event.metadata,
        severity: "medium",
      });
    },
    newId: () => randomUUID(),
  });

  return {
    work,
    /** Work that needs the owner, and was not made by the owner, tells them so they do not have to go looking. */
    async alertIfOwnerNeeded(task: TaskRecord): Promise<void> {
      if (task.status !== "awaiting-approval" || task.approver !== "owner") return;
      await notifyOwnerOf(task.businessId, {
        title: "Your assistant needs your decision",
        text: `${task.summary} Open the Assistant page to approve or reject it.`,
        key: `task:${task.id}`,
      });
    },
  };
}

/** For the daily job: work nobody flagged within its review window counts as fine. */
export async function settleAssistantReviews(): Promise<number> {
  const assistants = createFirestoreAssistantStore(adminDb);
  const work = createAssistantWork({
    tasks: createFirestoreTaskStore(adminDb),
    assistants: { get: (id) => assistants.getAssistant(id), save: (assistant) => assistants.saveAssistant(assistant) },
    plan: async () => {
      throw new Error("not used");
    },
    execute: async () => ({ ok: false, message: "not used" }),
    audit: async () => undefined,
    newId: () => randomUUID(),
  });
  return work.settleReviews();
}

/**
 * For the daily job: assistants notice dated notes that are due and start the
 * follow-up themselves. Each one goes through the same planner, spend caps and
 * trust rules as work a person asks for, plus the stricter self-start rules, so
 * nearly everything lands as a suggestion a person approves.
 */
export async function runAssistantInitiatives(request: NextRequest) {
  const assistants = createFirestoreAssistantStore(adminDb);
  return runInitiatives({
    businesses: businessStore(),
    assistants,
    spend: createAlertingSpendGuard(),
    generate: async ({ system, prompt }) => {
      const result = await aiCompletionService.generateObject({
        task: "workflow_reasoning",
        schema: InitiativeSchema,
        system,
        prompt,
        timeoutMs: 30_000,
        maxCostTier: "low",
        cache: false,
      });
      return result.object;
    },
    initiate: async (input) => {
      const assistant = await assistants.getAssistant(input.assistantId);
      const memberId = assistant?.assigneeIds[0];
      if (!memberId) return null;
      const { work, alertIfOwnerNeeded } = assistantWorkFor(request, memberId);
      const task = await work.initiate(input);
      if (task) await alertIfOwnerNeeded(task);
      return task;
    },
    now: () => new Date(),
  });
}
