import type { AutonomyState } from "../assistant-work/autonomy";
import { redactText } from "../capture/redact";
import type { CapSet } from "./caps";
import type { AssistantRole } from "./roles";

/**
 * Work Twin assistants: reassign, share, combine, archive and delete.
 *
 * Everything here is owner-only and pure of I/O: callers load records, call
 * these functions, and save the result. Playbooks and memory are the learned
 * knowledge an assistant carries; they stay with the business, not the person.
 */

export class AssistantError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "AssistantError";
  }
}

export interface Playbook {
  id: string;
  title: string;
  body: string;
  updatedAt: string;
}

export interface MemoryNote {
  id: string;
  text: string;
}

export interface StyleProfile {
  /** Short descriptions of how the person writes and speaks, as learned. */
  traits: string[];
  /** Representative phrasings, newest first. */
  samples: string[];
}

export interface AssistantRecord {
  id: string;
  businessId: string;
  /** Null until the first person names it. */
  name: string | null;
  /** Member IDs who use it. More than one means it is shared. */
  assigneeIds: string[];
  status: "active" | "archived";
  playbooks: Playbook[];
  /** Same title, different content after a combine: the owner decides which to keep. */
  playbookConflicts: Playbook[];
  memory: MemoryNote[];
  style: StyleProfile;
  caps?: CapSet;
  /** How far each kind of action is trusted to run on its own. Absent means everything starts at "suggest". */
  autonomy?: AutonomyState;
  /** The job it does. Guidance for planning only; never widens what it may do. */
  role?: AssistantRole;
  createdAt: string;
  updatedAt: string;
}

export interface CombineSnapshot {
  id: string;
  businessId: string;
  /** The assistant that survives. */
  targetBefore: AssistantRecord;
  /** The assistant that was folded into it. */
  sourceBefore: AssistantRecord;
  /** The target's updatedAt right after the merge, to detect later changes. */
  targetUpdatedAtAfter: string;
  createdAt: string;
  expiresAt: string;
}

export const COMBINE_UNDO_DAYS = 30;
const MAX_STYLE_ITEMS = 20;
const MAX_NAME_LENGTH = 40;

export function normalizeAssistantName(input: unknown): string {
  const name = typeof input === "string" ? input.trim().replace(/\s+/g, " ") : "";
  if (name.length < 1 || name.length > MAX_NAME_LENGTH || /[\u0000-\u001f<>]/.test(name)) {
    throw new AssistantError(`Give your assistant a name of 1 to ${MAX_NAME_LENGTH} characters.`);
  }
  return name;
}

function requireActive(assistant: AssistantRecord) {
  if (assistant.status !== "active") throw new AssistantError("This assistant is archived. Restore it first.", 409);
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function touch(assistant: AssistantRecord, now: Date, changes: Partial<AssistantRecord>): AssistantRecord {
  return { ...assistant, ...changes, updatedAt: now.toISOString() };
}

/** Every assistant starts as Rearvy; nobody has to name it before it works. */
export const DEFAULT_ASSISTANT_NAME = "Rearvy";

export function createAssistant(input: {
  id: string;
  businessId: string;
  assigneeId: string;
  now: Date;
}): AssistantRecord {
  const stamp = input.now.toISOString();
  return {
    id: input.id,
    businessId: input.businessId,
    name: DEFAULT_ASSISTANT_NAME,
    assigneeIds: [input.assigneeId],
    status: "active",
    playbooks: [],
    playbookConflicts: [],
    memory: [],
    style: { traits: [], samples: [] },
    createdAt: stamp,
    updatedAt: stamp,
  };
}

/** The first naming (and any rename) can be done by someone who uses the assistant, or the owner. */
export function nameAssistant(assistant: AssistantRecord, name: unknown, now: Date): AssistantRecord {
  requireActive(assistant);
  return touch(assistant, now, { name: normalizeAssistantName(name) });
}

/** Reassign: the assistant and everything it learned move to exactly these people. */
export function reassign(assistant: AssistantRecord, assigneeIds: string[], now: Date): AssistantRecord {
  requireActive(assistant);
  const next = unique(assigneeIds);
  if (next.length === 0) throw new AssistantError("Choose at least one person to use this assistant.");
  return touch(assistant, now, { assigneeIds: next });
}

/** Share: add a person without removing anyone. */
export function share(assistant: AssistantRecord, memberId: string, now: Date): AssistantRecord {
  requireActive(assistant);
  if (assistant.assigneeIds.includes(memberId)) return assistant;
  return touch(assistant, now, { assigneeIds: [...assistant.assigneeIds, memberId] });
}

export function unshare(assistant: AssistantRecord, memberId: string, now: Date): AssistantRecord {
  requireActive(assistant);
  const remaining = assistant.assigneeIds.filter((id) => id !== memberId);
  if (remaining.length === 0) {
    throw new AssistantError("An assistant needs at least one person. Reassign it instead.", 409);
  }
  return touch(assistant, now, { assigneeIds: remaining });
}

/** Archive: read-only and restorable; the assistant stops acting and its work is freed up. */
export function archive(assistant: AssistantRecord, now: Date): AssistantRecord {
  return touch(assistant, now, { status: "archived" });
}

export function restore(assistant: AssistantRecord, assigneeIds: string[], now: Date): AssistantRecord {
  if (assistant.status !== "archived") throw new AssistantError("This assistant is not archived.", 409);
  const next = unique(assigneeIds);
  if (next.length === 0) throw new AssistantError("Choose at least one person to restore it to.");
  return touch(assistant, now, { status: "active", assigneeIds: next });
}

/**
 * Delete is irreversible, so the owner must type the assistant's name (or the
 * word "delete" for one that was never named). Only archived assistants can be deleted.
 */
export function confirmDelete(assistant: AssistantRecord, typed: unknown): void {
  if (assistant.status !== "archived") throw new AssistantError("Archive the assistant before deleting it.", 409);
  const expected = (assistant.name ?? "delete").trim().toLowerCase();
  if (typeof typed !== "string" || typed.trim().toLowerCase() !== expected) {
    throw new AssistantError(`Type "${assistant.name ?? "delete"}" to confirm. Deleting cannot be undone.`);
  }
}

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

export function mergePlaybooks(
  target: Playbook[],
  source: Playbook[]
): { playbooks: Playbook[]; conflicts: Playbook[] } {
  const playbooks = [...target];
  const conflicts: Playbook[] = [];
  const byTitle = new Map(target.map((playbook) => [normalizeText(playbook.title), playbook]));
  for (const incoming of source) {
    const existing = byTitle.get(normalizeText(incoming.title));
    if (!existing) {
      playbooks.push(incoming);
      byTitle.set(normalizeText(incoming.title), incoming);
    } else if (normalizeText(existing.body) !== normalizeText(incoming.body)) {
      conflicts.push(incoming);
    }
  }
  return { playbooks, conflicts };
}

export function mergeMemory(target: MemoryNote[], source: MemoryNote[]): MemoryNote[] {
  const seen = new Set(target.map((note) => normalizeText(note.text)));
  const merged = [...target];
  for (const note of source) {
    if (seen.has(normalizeText(note.text))) continue;
    seen.add(normalizeText(note.text));
    merged.push(note);
  }
  return merged;
}

/** Blend two styles into one: shared traits first, then the rest, interleaving samples. */
export function blendStyles(a: StyleProfile, b: StyleProfile): StyleProfile {
  const inBoth = a.traits.filter((trait) => b.traits.includes(trait));
  const traits = unique([...inBoth, ...a.traits, ...b.traits]).slice(0, MAX_STYLE_ITEMS);
  const samples: string[] = [];
  for (let index = 0; samples.length < MAX_STYLE_ITEMS && (index < a.samples.length || index < b.samples.length); index += 1) {
    for (const sample of [a.samples[index], b.samples[index]]) {
      if (sample !== undefined && !samples.includes(sample) && samples.length < MAX_STYLE_ITEMS) samples.push(sample);
    }
  }
  return { traits, samples };
}

/**
 * Combine: fold `source` into `target`. People, playbooks, memory and style
 * merge into the target; the source is archived. A snapshot of both is kept so
 * the owner can undo the merge for 30 days.
 */
export function combine(input: {
  target: AssistantRecord;
  source: AssistantRecord;
  snapshotId: string;
  now: Date;
}): { target: AssistantRecord; source: AssistantRecord; snapshot: CombineSnapshot } {
  const { target, source, now } = input;
  if (target.id === source.id) throw new AssistantError("Choose two different assistants to combine.");
  if (target.businessId !== source.businessId) throw new AssistantError("Assistants must be in the same business.");
  requireActive(target);
  requireActive(source);

  const { playbooks, conflicts } = mergePlaybooks(target.playbooks, source.playbooks);
  const mergedTarget = touch(target, now, {
    assigneeIds: unique([...target.assigneeIds, ...source.assigneeIds]),
    playbooks,
    playbookConflicts: [...target.playbookConflicts, ...source.playbookConflicts, ...conflicts],
    memory: mergeMemory(target.memory, source.memory),
    style: blendStyles(target.style, source.style),
    name: target.name ?? source.name,
  });
  const archivedSource = archive(source, now);
  const expires = new Date(now.getTime() + COMBINE_UNDO_DAYS * 86_400_000);

  return {
    target: mergedTarget,
    source: archivedSource,
    snapshot: {
      id: input.snapshotId,
      businessId: target.businessId,
      targetBefore: target,
      sourceBefore: source,
      targetUpdatedAtAfter: mergedTarget.updatedAt,
      createdAt: now.toISOString(),
      expiresAt: expires.toISOString(),
    },
  };
}

/**
 * Undo a combine by restoring both assistants as they were. Refused when the
 * window has passed, or when the merged assistant has changed since: undoing
 * would silently throw that newer work away.
 */
export function undoCombine(input: {
  snapshot: CombineSnapshot;
  currentTarget: AssistantRecord;
  now: Date;
}): { target: AssistantRecord; source: AssistantRecord } {
  const { snapshot, currentTarget, now } = input;
  if (Date.parse(snapshot.expiresAt) <= now.getTime()) {
    throw new AssistantError("The 30-day window to undo this combine has passed.", 409);
  }
  if (currentTarget.id !== snapshot.targetBefore.id || currentTarget.updatedAt !== snapshot.targetUpdatedAtAfter) {
    throw new AssistantError("The combined assistant has changed since the merge, so it can no longer be undone.", 409);
  }
  return { target: snapshot.targetBefore, source: snapshot.sourceBefore };
}

/**
 * Two playbooks with the same title but different content: the owner or the
 * person who uses the assistant decides. Keeping "current" drops the new
 * version; keeping "new" replaces the current one with it.
 */
export function resolveConflict(
  assistant: AssistantRecord,
  conflictId: string,
  keep: "current" | "new",
  now: Date
): AssistantRecord {
  const conflict = assistant.playbookConflicts.find((candidate) => candidate.id === conflictId);
  if (!conflict) throw new AssistantError("That conflict was not found.", 404);
  const remaining = assistant.playbookConflicts.filter((candidate) => candidate.id !== conflictId);
  if (keep === "current") return touch(assistant, now, { playbookConflicts: remaining });
  const title = normalizeText(conflict.title);
  const replaced = assistant.playbooks.map((playbook) =>
    normalizeText(playbook.title) === title ? { ...conflict, id: playbook.id, updatedAt: now.toISOString() } : playbook
  );
  return touch(assistant, now, { playbooks: replaced, playbookConflicts: remaining });
}

/** Forgets one thing it learned. Whoever uses the assistant can do this: it is their own working knowledge. */
export function removePlaybook(assistant: AssistantRecord, playbookId: string, now: Date): AssistantRecord {
  if (!assistant.playbooks.some((playbook) => playbook.id === playbookId)) throw new AssistantError("Playbook not found.", 404);
  return touch(assistant, now, { playbooks: assistant.playbooks.filter((playbook) => playbook.id !== playbookId) });
}

/** Adds one remembered fact, unless the assistant already has it. Keeps the newest 200. */
export function addMemoryNote(assistant: AssistantRecord, note: MemoryNote, now: Date): AssistantRecord {
  return touch(assistant, now, { memory: mergeMemory(assistant.memory, [note]).slice(-200) });
}

/** Sets the job the assistant does. */
export function setRole(assistant: AssistantRecord, role: AssistantRole, now: Date): AssistantRecord {
  requireActive(assistant);
  return touch(assistant, now, { role });
}

/** Adds an example of how the person writes. Personal details in it are masked before it is kept. */
export function addStyleSample(assistant: AssistantRecord, text: unknown, now: Date): AssistantRecord {
  requireActive(assistant);
  const sample = typeof text === "string" ? redactText(text.trim().replace(/\s+/g, " ")) : "";
  if (sample.length < 10 || sample.length > 600) throw new AssistantError("Paste something you wrote (10 to 600 characters).");
  if (assistant.style.samples.includes(sample)) return assistant;
  return touch(assistant, now, {
    style: { ...assistant.style, samples: [sample, ...assistant.style.samples].slice(0, MAX_STYLE_ITEMS) },
  });
}

export function removeMemoryNote(assistant: AssistantRecord, noteId: string, now: Date): AssistantRecord {
  if (!assistant.memory.some((note) => note.id === noteId)) throw new AssistantError("Memory note not found.", 404);
  return touch(assistant, now, { memory: assistant.memory.filter((note) => note.id !== noteId) });
}
