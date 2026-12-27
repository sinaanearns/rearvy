import { z } from "zod";

import type { AssistantRecord } from "../business-accounts/assistants";
import { normalizeBusinessId } from "../business-accounts/ids";
import {
  ABILITIES,
  CEILING,
  OWNER_ONLY,
  handlingFor,
  levelOf,
  ownerAllowsAutonomy,
  ownerSetsLevel,
  predictedApproval,
  reassess,
  recordOutcome,
  type Ability,
  type AutonomyState,
  type Handling,
  type Outcome,
  type TrustLevel,
} from "./autonomy";

/**
 * The assistant's work. A person gives an instruction; the assistant turns it
 * into one concrete proposal (with its assumptions and how sure it is); the
 * trust level for that kind of action decides whether it waits for approval,
 * runs and is reviewed afterwards, or runs on its own. People's decisions feed
 * back into trust (see autonomy.ts).
 *
 * Signing a document and paying someone are never executed by the assistant: it
 * prepares them, and the business owner decides and does them.
 */

export const REVIEW_WINDOW_MS = 24 * 3_600_000;

/** What an assistant may start on its own. Money and signatures are never self-started. */
export const SELF_INITIATED_ABILITIES: readonly Ability[] = ["place_call", "send_text", "take_note"];
/** The most things one assistant starts on its own in a day. */
export const SELF_INITIATED_DAILY_CAP = 3;

/** Below this the planner was guessing; trusted work stops and asks a person instead of running. */
export const LOW_CONFIDENCE = 0.6;

/**
 * Why a plan must not run on trust alone, or null when it may. An unfamiliar
 * situation is the moment a person's judgment matters most, so it always goes
 * back to a person, however much the assistant has earned for this action.
 */
export function escalationReason(plan: Pick<Plan, "confidence_score" | "matches_known_routine">): string | null {
  if (plan.confidence_score < LOW_CONFIDENCE) return "The assistant was not sure this is what you meant.";
  if (plan.matches_known_routine === false) return "This does not match any routine the assistant has learned.";
  return null;
}

export const ProposalSchema = z.discriminatedUnion("ability", [
  z.object({
    ability: z.literal("place_call"),
    to: z.string().min(7).max(20),
    purpose: z.enum(["service", "marketing"]),
    objective: z.string().min(3).max(200),
  }),
  z.object({
    ability: z.literal("send_text"),
    to: z.string().min(7).max(20),
    purpose: z.enum(["service", "marketing"]),
    text: z.string().min(1).max(1_600),
  }),
  z.object({ ability: z.literal("take_note"), text: z.string().min(1).max(1_000) }),
  z.object({ ability: z.literal("prepare_signature"), document: z.string().min(2).max(200), counterparty: z.string().min(2).max(120) }),
  z.object({ ability: z.literal("prepare_payment"), payee: z.string().min(2).max(120), amountUsd: z.number().positive().max(10_000_000), reason: z.string().min(2).max(300) }),
]);
export type Proposal = z.infer<typeof ProposalSchema>;

/** What the planner (the language model) returns: one proposal plus its own honesty about it. */
export const PlanSchema = z.object({
  /** One plain sentence describing what it will do, for the person to read. */
  summary: z.string().min(3).max(300),
  /** What it had to assume. */
  assumptions: z.array(z.string().max(300)).max(8),
  /** How sure it is that this is what was meant, 0 to 1. */
  confidence_score: z.number().min(0).max(1),
  /**
   * False when the assistant has learned routines and this request fits none of
   * them. Absent means the planner did not say; that is never treated as unfamiliar.
   */
  matches_known_routine: z.boolean().optional(),
  /** Null when the instruction cannot be turned into one of the available actions. */
  proposal: ProposalSchema.nullable(),
});
export type Plan = z.infer<typeof PlanSchema>;

export type TaskStatus =
  | "suggestion"
  | "awaiting-approval"
  | "done-awaiting-review"
  | "done"
  | "failed"
  | "rejected"
  | "cancelled";

export interface TaskRecord {
  id: string;
  businessId: string;
  assistantId: string;
  requestedBy: string;
  instruction: string;
  proposal: Proposal;
  summary: string;
  assumptions: string[];
  confidenceScore: number;
  /** The trust level when it was proposed, which decided how it was handled. */
  levelAtProposal: TrustLevel;
  /** Set when an unfamiliar or uncertain request was held for a person instead of running on trust. */
  escalation?: string | null;
  /** Absent for work a person asked for; "assistant" when it started on its own from a note. */
  origin?: "person" | "assistant";
  /** The memory note a self-started task came from, so the same note never starts twice. */
  sourceNoteId?: string | null;
  approver: "none" | "user" | "owner";
  status: TaskStatus;
  /** What happened when it ran, or why it did not. */
  result: string | null;
  /** Until when a person can still flag a mistake in work that already ran. */
  reviewUntil: string | null;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
}

export interface TaskStore {
  get(id: string): Promise<TaskRecord | null>;
  save(task: TaskRecord): Promise<void>;
  listByBusiness(businessId: string, limit: number): Promise<TaskRecord[]>;
  /** Tasks that ran and are still within, or past, their review window and not yet settled. */
  listAwaitingReview(): Promise<TaskRecord[]>;
}

export interface AssistantAccess {
  get(id: string): Promise<AssistantRecord | null>;
  save(assistant: AssistantRecord): Promise<void>;
}

export interface Actor {
  memberId: string;
  role: "owner" | "employee";
  businessId: string;
}

export class WorkError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "WorkError";
  }
}

export interface ToolContext {
  task: TaskRecord;
  /** The trust level, which the call gate turns into how confident the assistant counts as. */
  level: TrustLevel;
}

/** Runs the real action for an executable proposal. Never throws; says what happened. */
export type ExecuteTool = (proposal: Proposal, context: ToolContext) => Promise<{ ok: boolean; message: string }>;

export type Plan_ = (input: { instruction: string; assistant: AssistantRecord }) => Promise<unknown>;

type Audit = (event: { action: string; resourceId: string; metadata?: Record<string, unknown> }) => Promise<void>;

export function createAssistantWork(deps: {
  tasks: TaskStore;
  assistants: AssistantAccess;
  plan: Plan_;
  execute: ExecuteTool;
  audit: Audit;
  newId: () => string;
  now?: () => Date;
}) {
  const clock = () => (deps.now ? deps.now() : new Date());

  async function loadAssistant(actor: Actor, id: string): Promise<AssistantRecord> {
    const assistant = await deps.assistants.get(id);
    // Another business's assistant, or someone else's, looks like it does not exist.
    if (!assistant || assistant.businessId !== actor.businessId) throw new WorkError("Assistant not found.", 404);
    if (actor.role !== "owner" && !assistant.assigneeIds.includes(actor.memberId)) throw new WorkError("Assistant not found.", 404);
    if (assistant.status !== "active") throw new WorkError("This assistant is archived.", 409);
    return assistant;
  }

  async function loadTask(actor: Actor, id: string): Promise<{ task: TaskRecord; assistant: AssistantRecord }> {
    const task = await deps.tasks.get(id);
    if (!task || task.businessId !== normalizeBusinessId(actor.businessId)) throw new WorkError("Task not found.", 404);
    const assistant = await loadAssistant(actor, task.assistantId);
    return { task, assistant };
  }

  async function saveAutonomy(assistant: AssistantRecord, autonomy: AutonomyState): Promise<AssistantRecord> {
    const next = { ...assistant, autonomy, updatedAt: clock().toISOString() };
    await deps.assistants.save(next);
    return next;
  }

  /** Counts a person's decision toward trust, and tells the owner when something moved. */
  async function learn(assistant: AssistantRecord, ability: Ability, outcome: Outcome, task: TaskRecord) {
    const { state, decision } = recordOutcome(assistant.autonomy ?? {}, ability, outcome, clock());
    await saveAutonomy(assistant, state);
    if (decision.change) {
      await deps.audit({
        action: "assistant.trust",
        resourceId: assistant.id,
        metadata: { businessId: task.businessId, ability, from: decision.change.from, to: decision.change.to, reason: decision.change.reason },
      });
    }
    return decision;
  }

  async function run(task: TaskRecord, assistant: AssistantRecord): Promise<TaskRecord> {
    const level = levelOf(assistant.autonomy ?? {}, task.proposal.ability);
    const result = await deps.execute(task.proposal, { task, level });
    return { ...task, status: result.ok ? task.status : "failed", result: result.message };
  }

  return {
    /**
     * Turns an instruction into a proposal and handles it according to trust.
     * Returns the task, which may already have run.
     */
    async request(input: { actor: Actor; assistantId: string; instruction: unknown }): Promise<TaskRecord> {
      const assistant = await loadAssistant(input.actor, input.assistantId);
      const instruction = typeof input.instruction === "string" ? input.instruction.trim().replace(/\s+/g, " ") : "";
      if (instruction.length < 3 || instruction.length > 1_000) throw new WorkError("Tell the assistant what you need (3 to 1,000 characters).");

      let plan: Plan;
      try {
        const parsed = PlanSchema.safeParse(await deps.plan({ instruction, assistant }));
        if (!parsed.success) throw new Error("invalid plan");
        plan = parsed.data;
      } catch {
        throw new WorkError("The assistant could not work out a plan for that. Try describing it differently.", 422);
      }
      if (!plan.proposal) {
        throw new WorkError("That is not something the assistant can do yet. It can place calls, send texts, take notes, and prepare signatures and payments for the owner.", 422);
      }

      const now = clock();
      const ability = plan.proposal.ability;
      const level = levelOf(assistant.autonomy ?? {}, ability);
      const escalation = escalationReason(plan);
      const trusted = handlingFor(ability, level);
      // Escalation only ever makes handling stricter: work that would have run waits for the person who asked.
      const handling: Handling =
        escalation && (trusted.kind === "execute" || trusted.kind === "execute-then-review")
          ? { kind: "needs-approval", approver: "user" }
          : trusted;
      let task: TaskRecord = {
        id: deps.newId(),
        businessId: input.actor.businessId,
        assistantId: assistant.id,
        requestedBy: input.actor.memberId,
        instruction,
        proposal: plan.proposal,
        summary: plan.summary,
        assumptions: plan.assumptions,
        confidenceScore: plan.confidence_score,
        levelAtProposal: level,
        escalation,
        approver: handling.kind === "needs-approval" ? handling.approver : "none",
        status: "awaiting-approval",
        result: null,
        reviewUntil: null,
        createdAt: now.toISOString(),
        decidedAt: null,
        decidedBy: null,
      };

      if (handling.kind === "suggest-only") {
        task = { ...task, status: "suggestion" };
      } else if (handling.kind === "execute-then-review" || handling.kind === "execute") {
        const ran = await run(task, assistant);
        task = {
          ...ran,
          status: ran.status === "failed" ? "failed" : handling.kind === "execute" ? "done" : "done-awaiting-review",
          reviewUntil: handling.kind === "execute-then-review" && ran.status !== "failed" ? new Date(now.getTime() + REVIEW_WINDOW_MS).toISOString() : null,
          decidedAt: now.toISOString(),
          decidedBy: "assistant",
        };
      }
      await deps.tasks.save(task);
      await deps.audit({
        action: "assistant.task",
        resourceId: assistant.id,
        metadata: { businessId: task.businessId, taskId: task.id, ability, level, status: task.status },
      });
      return task;
    },

    /**
     * The assistant starts something itself, from a note that calls for it.
     * Stricter than work a person asked for: only calls, texts and notes, only
     * service purposes, at most a few a day, once per note, and it waits for a
     * person's approval unless the owner already let this action run alone and
     * the plan is confident and familiar. Returns null when nothing was started.
     */
    async initiate(input: { assistantId: string; instruction: string; sourceNoteId: string }): Promise<TaskRecord | null> {
      const assistant = await deps.assistants.get(input.assistantId);
      const owner = assistant?.assigneeIds[0];
      if (!assistant || assistant.status !== "active" || !owner) return null;

      const now = clock();
      const existing = await deps.tasks.listByBusiness(normalizeBusinessId(assistant.businessId), 400);
      if (existing.some((task) => task.assistantId === assistant.id && task.sourceNoteId === input.sourceNoteId)) return null;
      const dayAgo = now.getTime() - 24 * 3_600_000;
      const startedToday = existing.filter(
        (task) => task.assistantId === assistant.id && task.origin === "assistant" && Date.parse(task.createdAt) >= dayAgo
      ).length;
      if (startedToday >= SELF_INITIATED_DAILY_CAP) return null;

      let plan: Plan;
      try {
        const parsed = PlanSchema.safeParse(await deps.plan({ instruction: input.instruction, assistant }));
        if (!parsed.success) return null;
        plan = parsed.data;
      } catch {
        return null;
      }
      const proposal = plan.proposal;
      if (!proposal || !SELF_INITIATED_ABILITIES.includes(proposal.ability)) return null;
      if ((proposal.ability === "place_call" || proposal.ability === "send_text") && proposal.purpose !== "service") return null;

      const level = levelOf(assistant.autonomy ?? {}, proposal.ability);
      const escalation = escalationReason(plan);
      const runsAlone = handlingFor(proposal.ability, level).kind === "execute" && !escalation;
      let task: TaskRecord = {
        id: deps.newId(),
        businessId: normalizeBusinessId(assistant.businessId),
        assistantId: assistant.id,
        requestedBy: owner,
        instruction: input.instruction,
        proposal,
        summary: plan.summary,
        assumptions: plan.assumptions,
        confidenceScore: plan.confidence_score,
        levelAtProposal: level,
        escalation,
        origin: "assistant",
        sourceNoteId: input.sourceNoteId,
        // Review-level trust is not enough to act unasked: a person approves unless the owner let it run alone.
        approver: runsAlone ? "none" : "user",
        status: "awaiting-approval",
        result: null,
        reviewUntil: null,
        createdAt: now.toISOString(),
        decidedAt: null,
        decidedBy: null,
      };
      if (runsAlone) {
        const ran = await run(task, assistant);
        task = { ...ran, status: ran.status === "failed" ? "failed" : "done", decidedAt: now.toISOString(), decidedBy: "assistant" };
      }
      await deps.tasks.save(task);
      await deps.audit({
        action: "assistant.initiated",
        resourceId: assistant.id,
        metadata: { businessId: task.businessId, taskId: task.id, ability: proposal.ability, level, status: task.status, noteId: input.sourceNoteId },
      });
      return task;
    },

    /** Approves work waiting for a decision. Money and signatures can only be approved by the owner. */
    async approve(input: { actor: Actor; taskId: string; edits?: { text?: string; objective?: string } }): Promise<TaskRecord> {
      const { task, assistant } = await loadTask(input.actor, input.taskId);
      if (task.status !== "awaiting-approval") throw new WorkError("This task is not waiting for approval.", 409);
      if (task.approver === "owner" && input.actor.role !== "owner") throw new WorkError("Only the business owner can approve this.", 403);

      let proposal = task.proposal;
      let edited = false;
      if (input.edits?.text && proposal.ability === "send_text" && input.edits.text.trim() !== proposal.text) {
        proposal = { ...proposal, text: input.edits.text.trim() };
        edited = true;
      }
      if (input.edits?.objective && proposal.ability === "place_call" && input.edits.objective.trim() !== proposal.objective) {
        proposal = { ...proposal, objective: input.edits.objective.trim() };
        edited = true;
      }
      if (input.edits?.text && proposal.ability === "take_note" && input.edits.text.trim() !== proposal.text) {
        proposal = { ...proposal, text: input.edits.text.trim() };
        edited = true;
      }

      const now = clock();
      const ran = await run({ ...task, proposal }, assistant);
      const decided: TaskRecord = {
        ...ran,
        status: ran.status === "failed" ? "failed" : "done",
        decidedAt: now.toISOString(),
        decidedBy: input.actor.memberId,
      };
      await deps.tasks.save(decided);
      // A task that failed to run says nothing about whether the idea was right.
      if (decided.status === "done") await learn(assistant, proposal.ability, edited ? "approved-edited" : "approved", decided);
      await deps.audit({ action: "assistant.task.approved", resourceId: assistant.id, metadata: { businessId: task.businessId, taskId: task.id, edited } });
      return decided;
    },

    async reject(input: { actor: Actor; taskId: string }): Promise<TaskRecord> {
      const { task, assistant } = await loadTask(input.actor, input.taskId);
      if (task.status !== "awaiting-approval" && task.status !== "suggestion") throw new WorkError("This task cannot be rejected now.", 409);
      if (task.approver === "owner" && input.actor.role !== "owner") throw new WorkError("Only the business owner can decide this.", 403);
      const rejected: TaskRecord = { ...task, status: "rejected", decidedAt: clock().toISOString(), decidedBy: input.actor.memberId };
      await deps.tasks.save(rejected);
      await learn(assistant, task.proposal.ability, "rejected", rejected);
      await deps.audit({ action: "assistant.task.rejected", resourceId: assistant.id, metadata: { businessId: task.businessId, taskId: task.id } });
      return rejected;
    },

    /** For a shadow-mode suggestion: the person did the work themselves and says whether the suggestion was right. */
    async judgeSuggestion(input: { actor: Actor; taskId: string; right: boolean }): Promise<TaskRecord> {
      const { task, assistant } = await loadTask(input.actor, input.taskId);
      if (task.status !== "suggestion") throw new WorkError("This is not a suggestion waiting for a verdict.", 409);
      const settled: TaskRecord = { ...task, status: "cancelled", result: input.right ? "Judged right." : "Judged wrong.", decidedAt: clock().toISOString(), decidedBy: input.actor.memberId };
      await deps.tasks.save(settled);
      await learn(assistant, task.proposal.ability, input.right ? "approved" : "rejected", settled);
      return settled;
    },

    /** A person reviewing work that already ran says it was a mistake. */
    async flag(input: { actor: Actor; taskId: string }): Promise<TaskRecord> {
      const { task, assistant } = await loadTask(input.actor, input.taskId);
      if (task.status !== "done-awaiting-review") throw new WorkError("Only work waiting for review can be flagged.", 409);
      const flagged: TaskRecord = { ...task, status: "done", result: `${task.result ?? ""} Flagged as a mistake.`.trim(), reviewUntil: null, decidedAt: clock().toISOString(), decidedBy: input.actor.memberId };
      await deps.tasks.save(flagged);
      await learn(assistant, task.proposal.ability, "flagged", flagged);
      await deps.audit({ action: "assistant.task.flagged", resourceId: assistant.id, metadata: { businessId: task.businessId, taskId: task.id } });
      return flagged;
    },

    /** A person reviewing work that already ran says it was fine. */
    async confirm(input: { actor: Actor; taskId: string }): Promise<TaskRecord> {
      const { task, assistant } = await loadTask(input.actor, input.taskId);
      if (task.status !== "done-awaiting-review") throw new WorkError("Only work waiting for review can be confirmed.", 409);
      const settled: TaskRecord = { ...task, status: "done", reviewUntil: null };
      await deps.tasks.save(settled);
      await learn(assistant, task.proposal.ability, "approved", settled);
      return settled;
    },

    /**
     * Work nobody flagged within its review window counts as fine. Run from the
     * daily job. Returns how many were settled.
     */
    async settleReviews(): Promise<number> {
      const now = clock().getTime();
      let settled = 0;
      for (const task of await deps.tasks.listAwaitingReview()) {
        if (!task.reviewUntil || Date.parse(task.reviewUntil) > now) continue;
        const assistant = await deps.assistants.get(task.assistantId);
        await deps.tasks.save({ ...task, status: "done", reviewUntil: null });
        if (assistant) await learn(assistant, task.proposal.ability, "approved", task);
        settled += 1;
      }
      return settled;
    },

    /** Owner: lets an ability act entirely alone once it has earned it, or lowers it now. */
    async setTrust(input: { actor: Actor; assistantId: string; ability: Ability; level?: TrustLevel; allowAutonomy?: boolean }): Promise<AssistantRecord> {
      if (input.actor.role !== "owner") throw new WorkError("Only the business owner can do that.", 403);
      const assistant = await loadAssistant(input.actor, input.assistantId);
      let state = assistant.autonomy ?? {};
      if (input.level) state = ownerSetsLevel(state, input.ability, input.level, clock());
      if (input.allowAutonomy) state = ownerAllowsAutonomy(state, input.ability, clock());
      const next = await saveAutonomy(assistant, state);
      await deps.audit({ action: "assistant.trust.set", resourceId: assistant.id, metadata: { businessId: assistant.businessId, ability: input.ability, level: input.level ?? null } });
      return next;
    },

    async list(actor: Actor, limit = 50): Promise<TaskRecord[]> {
      const all = await deps.tasks.listByBusiness(normalizeBusinessId(actor.businessId), 200);
      const visible = actor.role === "owner" ? all : all.filter((task) => task.requestedBy === actor.memberId);
      return visible.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, limit);
    },

    /** The assistant's current trust for every kind of action, for display. */
    async trust(actor: Actor, assistantId: string) {
      const assistant = await loadAssistant(actor, assistantId);
      const state = assistant.autonomy ?? {};
      return ABILITIES.map((ability) => {
        const record = state[ability];
        return {
          ability,
          level: levelOf(state, ability),
          ceiling: CEILING[ability],
          ownerOnly: OWNER_ONLY.has(ability),
          recent: record?.history.length ?? 0,
          /** Share of recent work people accepted, or null until there is enough history. */
          approvalRate: predictedApproval(state, ability),
          allowsAutonomy: record?.ownerApprovedLevel === "autonomous",
          /** It has earned acting alone and waits for the owner's yes. */
          waitingForOwnerYes: record ? reassess(ability, record).pendingOwnerApproval === "autonomous" : false,
        };
      });
    },
  };
}

export type AssistantWork = ReturnType<typeof createAssistantWork>;
