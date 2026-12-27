import { effectiveBusinessUsd, parseCapSet, CapError, type CapSet } from "./caps";
import {
  AssistantError,
  archive,
  combine,
  confirmDelete,
  createAssistant,
  addStyleSample,
  nameAssistant,
  setRole,
  reassign,
  removeMemoryNote,
  removePlaybook,
  resolveConflict,
  restore,
  share,
  undoCombine,
  unshare,
  type AssistantRecord,
  type CombineSnapshot,
} from "./assistants";
import { roleFrom } from "./roles";
import type { AuditSink, BusinessStore } from "./service";

/** Persistence for assistants. Firestore implements it in production. */
export interface AssistantStore {
  getAssistant(id: string): Promise<AssistantRecord | null>;
  listAssistants(businessId: string): Promise<AssistantRecord[]>;
  saveAssistant(assistant: AssistantRecord): Promise<void>;
  deleteAssistant(id: string): Promise<void>;
  /** Saves several records in one atomic write. */
  saveBatch(input: { assistants: AssistantRecord[]; snapshot?: CombineSnapshot; deleteSnapshotId?: string }): Promise<void>;
  getSnapshot(id: string): Promise<CombineSnapshot | null>;
}

export interface Actor {
  /** Member ID of the signed-in person. */
  memberId: string;
  role: "owner" | "employee";
  businessId: string;
}

export interface AssistantServiceDeps {
  assistants: AssistantStore;
  members: Pick<BusinessStore, "getMember">;
  audit: AuditSink;
  newId: () => string;
  now?: () => Date;
}

/** A missing assistant and one in another business look the same, so IDs cannot be probed. */
const NOT_FOUND = () => new AssistantError("Assistant not found.", 404);
const OWNER_ONLY = () => new AssistantError("Only the business owner can do that.", 403);

export function createAssistantService(deps: AssistantServiceDeps) {
  const clock = () => (deps.now ? deps.now() : new Date());

  async function load(actor: Actor, id: string): Promise<AssistantRecord> {
    const assistant = await deps.assistants.getAssistant(id);
    if (!assistant || assistant.businessId !== actor.businessId) throw NOT_FOUND();
    // Employees only ever see assistants they use.
    if (actor.role !== "owner" && !assistant.assigneeIds.includes(actor.memberId)) throw NOT_FOUND();
    return assistant;
  }

  function requireOwner(actor: Actor) {
    if (actor.role !== "owner") throw OWNER_ONLY();
  }

  /** Every assignee must be an active member of this same business. */
  async function requireActiveMembers(actor: Actor, memberIds: string[]) {
    for (const memberId of memberIds) {
      const member = await deps.members.getMember(memberId);
      if (!member || member.businessId !== actor.businessId || member.status !== "active") {
        throw new AssistantError("Choose people who are active members of this business.");
      }
    }
  }

  async function record(actor: Actor, action: string, resourceId: string, metadata: Record<string, unknown> = {}) {
    await deps.audit({ action: `assistant.${action}`, resourceId, metadata: { businessId: actor.businessId, ...metadata } });
  }

  return {
    async list(actor: Actor): Promise<AssistantRecord[]> {
      const all = await deps.assistants.listAssistants(actor.businessId);
      return actor.role === "owner" ? all : all.filter((assistant) => assistant.assigneeIds.includes(actor.memberId));
    },

    /** Owner: creates an unnamed assistant for a member. The member names it on first use. */
    async create(actor: Actor, memberId: string): Promise<AssistantRecord> {
      requireOwner(actor);
      await requireActiveMembers(actor, [memberId]);
      const assistant = createAssistant({ id: deps.newId(), businessId: actor.businessId, assigneeId: memberId, now: clock() });
      await deps.assistants.saveAssistant(assistant);
      await record(actor, "create", assistant.id, { memberId });
      return assistant;
    },

    /** A person who uses the assistant, or the owner, can name or rename it. */
    async name(actor: Actor, id: string, name: unknown): Promise<AssistantRecord> {
      const next = nameAssistant(await load(actor, id), name, clock());
      await deps.assistants.saveAssistant(next);
      await record(actor, "name", id);
      return next;
    },

    async reassign(actor: Actor, id: string, memberIds: string[]): Promise<AssistantRecord> {
      requireOwner(actor);
      await requireActiveMembers(actor, memberIds);
      const next = reassign(await load(actor, id), memberIds, clock());
      await deps.assistants.saveAssistant(next);
      await record(actor, "reassign", id, { memberIds: next.assigneeIds });
      return next;
    },

    async share(actor: Actor, id: string, memberId: string): Promise<AssistantRecord> {
      requireOwner(actor);
      await requireActiveMembers(actor, [memberId]);
      const next = share(await load(actor, id), memberId, clock());
      await deps.assistants.saveAssistant(next);
      await record(actor, "share", id, { memberId });
      return next;
    },

    async unshare(actor: Actor, id: string, memberId: string): Promise<AssistantRecord> {
      requireOwner(actor);
      const next = unshare(await load(actor, id), memberId, clock());
      await deps.assistants.saveAssistant(next);
      await record(actor, "unshare", id, { memberId });
      return next;
    },

    /**
     * Owner: sets one assistant's own spending limits. They can never be above
     * the business's cap in force (which is itself bounded by your ceiling).
     */
    async setCaps(
      actor: Actor,
      id: string,
      input: unknown,
      business: { platformCeilingUsdMonthly: number; caps?: CapSet }
    ): Promise<AssistantRecord> {
      requireOwner(actor);
      const assistant = await load(actor, id);
      const businessUsd = effectiveBusinessUsd(business.caps ?? { monthlyUsd: null, resources: {} }, business.platformCeilingUsdMonthly);
      let caps: CapSet;
      try {
        caps = parseCapSet(input, { ceilingUsd: business.platformCeilingUsdMonthly, parentUsd: businessUsd });
      } catch (error) {
        if (error instanceof CapError) throw new AssistantError(error.message);
        throw error;
      }
      const next = { ...assistant, caps, updatedAt: clock().toISOString() };
      await deps.assistants.saveAssistant(next);
      await record(actor, "caps", id, { monthlyUsd: caps.monthlyUsd });
      return next;
    },

    /**
     * Settles a playbook conflict, or forgets a playbook or memory note. The
     * people who use the assistant (and the owner) can do this: it is the
     * working knowledge of their own assistant.
     */
    async editKnowledge(
      actor: Actor,
      id: string,
      change:
        | { kind: "resolve-conflict"; conflictId: string; keep: "current" | "new" }
        | { kind: "remove-playbook"; playbookId: string }
        | { kind: "remove-memory"; noteId: string }
    ): Promise<AssistantRecord> {
      const assistant = await load(actor, id);
      if (assistant.status !== "active") throw new AssistantError("This assistant is archived. Restore it first.", 409);
      const now = clock();
      const next =
        change.kind === "resolve-conflict"
          ? resolveConflict(assistant, change.conflictId, change.keep, now)
          : change.kind === "remove-playbook"
            ? removePlaybook(assistant, change.playbookId, now)
            : removeMemoryNote(assistant, change.noteId, now);
      await deps.assistants.saveAssistant(next);
      await record(actor, `knowledge.${change.kind}`, id);
      return next;
    },

    /** Owner: sets the job the assistant does, from a template or the owner's own description. */
    async setRole(actor: Actor, id: string, input: { template?: unknown; title?: unknown; description?: unknown }): Promise<AssistantRecord> {
      requireOwner(actor);
      let role;
      try {
        role = roleFrom(input);
      } catch (error) {
        throw new AssistantError(error instanceof Error ? error.message : "That is not a valid job.");
      }
      const next = setRole(await load(actor, id), role, clock());
      await deps.assistants.saveAssistant(next);
      await record(actor, "role.set", id, { title: role.title });
      return next;
    },

    /** A person who uses the assistant adds an example of how they write, so its messages sound like them. */
    async addStyleSample(actor: Actor, id: string, text: unknown): Promise<AssistantRecord> {
      const next = addStyleSample(await load(actor, id), text, clock());
      await deps.assistants.saveAssistant(next);
      await record(actor, "style.sample_added", id);
      return next;
    },

    /** What the assistant has learned, in full, for the people who use it and the owner. */
    async knowledge(actor: Actor, id: string) {
      const assistant = await load(actor, id);
      return {
        playbooks: assistant.playbooks,
        conflicts: assistant.playbookConflicts,
        memory: assistant.memory,
      };
    },

    async archive(actor: Actor, id: string): Promise<AssistantRecord> {
      requireOwner(actor);
      const next = archive(await load(actor, id), clock());
      await deps.assistants.saveAssistant(next);
      await record(actor, "archive", id);
      return next;
    },

    async restore(actor: Actor, id: string, memberIds: string[]): Promise<AssistantRecord> {
      requireOwner(actor);
      await requireActiveMembers(actor, memberIds);
      const next = restore(await load(actor, id), memberIds, clock());
      await deps.assistants.saveAssistant(next);
      await record(actor, "restore", id, { memberIds: next.assigneeIds });
      return next;
    },

    /** Irreversible: archived only, and the owner types the assistant's name. */
    async delete(actor: Actor, id: string, typed: unknown): Promise<void> {
      requireOwner(actor);
      confirmDelete(await load(actor, id), typed);
      await deps.assistants.deleteAssistant(id);
      await record(actor, "delete", id);
    },

    async combine(actor: Actor, targetId: string, sourceId: string): Promise<{ target: AssistantRecord; snapshotId: string }> {
      requireOwner(actor);
      const [target, source] = await Promise.all([load(actor, targetId), load(actor, sourceId)]);
      const snapshotId = deps.newId();
      const result = combine({ target, source, snapshotId, now: clock() });
      await deps.assistants.saveBatch({ assistants: [result.target, result.source], snapshot: result.snapshot });
      await record(actor, "combine", targetId, { sourceId, snapshotId });
      return { target: result.target, snapshotId };
    },

    async undoCombine(actor: Actor, snapshotId: string): Promise<AssistantRecord> {
      requireOwner(actor);
      const snapshot = await deps.assistants.getSnapshot(snapshotId);
      if (!snapshot || snapshot.businessId !== actor.businessId) throw NOT_FOUND();
      const currentTarget = await deps.assistants.getAssistant(snapshot.targetBefore.id);
      if (!currentTarget) throw NOT_FOUND();
      const restored = undoCombine({ snapshot, currentTarget, now: clock() });
      await deps.assistants.saveBatch({
        assistants: [restored.target, restored.source],
        deleteSnapshotId: snapshotId,
      });
      await record(actor, "combine.undo", restored.target.id, { snapshotId });
      return restored.target;
    },
  };
}

export type AssistantService = ReturnType<typeof createAssistantService>;
