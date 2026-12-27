import { z } from "zod";

import { mergeMemory, mergePlaybooks, type AssistantRecord } from "../business-accounts/assistants";
import type { StoredCaptureEvent } from "./ingest";
import { summarizeActivity, type ActivitySummary } from "./summarize";

/**
 * Distillation: learn practical routines from a person's recent activity.
 *
 * The model sees only the compact summary (never raw events), must answer in a
 * validated shape that includes its assumptions and a confidence score, and its
 * output is applied only when it is confident. Whatever was summarized is then
 * deleted, so raw events never outlive the learning they were collected for.
 */

/** Less than this much activity is not worth a model call or a conclusion. */
export const MIN_MINUTES_TO_DISTILL = 20;
/** Below this the model is guessing; its output is discarded. */
export const MIN_CONFIDENCE = 0.5;
const MAX_PLAYBOOKS = 8;
const MAX_MEMORY = 10;

export const DistillationSchema = z.object({
  /** What the model had to assume to reach its conclusions. */
  assumptions: z.array(z.string().max(300)).max(10),
  confidence_score: z.number().min(0).max(1),
  playbooks: z
    .array(
      z.object({
        title: z.string().min(3).max(80),
        /** Plain steps, written as an instruction the assistant could follow. */
        body: z.string().min(10).max(1_200),
      })
    )
    .max(MAX_PLAYBOOKS),
  memory: z.array(z.object({ text: z.string().min(3).max(240) })).max(MAX_MEMORY),
});

export type Distillation = z.infer<typeof DistillationSchema>;

export function buildDistillationPrompt(summary: ActivitySummary): { system: string; prompt: string } {
  return {
    system:
      "You study how one person works from a summary of the apps they used, and write practical playbooks their assistant can follow. " +
      "You only see app names, masked window titles and timings, never content. Do not invent facts the summary does not support. " +
      "Prefer a few specific, repeatable routines over many vague ones. Never include secrets, personal data, or anything about people.",
    prompt: [
      "Activity summary (JSON):",
      JSON.stringify(summary),
      "",
      "Return JSON with:",
      "- assumptions: what you had to assume (short strings)",
      "- confidence_score: 0 to 1, how well the summary supports your conclusions",
      `- playbooks: up to ${MAX_PLAYBOOKS} routines, each with a short title and a body of plain steps`,
      `- memory: up to ${MAX_MEMORY} short facts about how this person works (preferences, tools, rhythms)`,
      "If the summary does not show a clear routine, return empty lists and a low confidence_score.",
    ].join("\n"),
  };
}

export type Generate = (request: { system: string; prompt: string }) => Promise<unknown>;

export type DistillOutcome =
  | { status: "skipped"; reason: "no-events" | "not-enough-activity" }
  | { status: "discarded"; reason: "low-confidence" | "invalid-output" | "model-failed"; consumedThrough: null }
  | { status: "applied"; assistant: AssistantRecord; consumedThrough: string; playbooksAdded: number; memoryAdded: number };

/**
 * Applies a validated distillation to an assistant: new playbooks merge in by
 * title (a same-titled playbook with different content becomes a conflict for
 * the owner), and memory notes are deduplicated.
 */
export function applyDistillation(
  assistant: AssistantRecord,
  output: Distillation,
  now: Date,
  newId: () => string
): { assistant: AssistantRecord; playbooksAdded: number; memoryAdded: number } {
  const stamp = now.toISOString();
  const incomingPlaybooks = output.playbooks.map((playbook) => ({
    id: newId(),
    title: playbook.title.trim(),
    body: playbook.body.trim(),
    updatedAt: stamp,
  }));
  const merged = mergePlaybooks(assistant.playbooks, incomingPlaybooks);
  const memory = mergeMemory(
    assistant.memory,
    output.memory.map((note) => ({ id: newId(), text: note.text.trim() }))
  );
  return {
    assistant: {
      ...assistant,
      playbooks: merged.playbooks,
      playbookConflicts: [...assistant.playbookConflicts, ...merged.conflicts],
      memory,
      updatedAt: stamp,
    },
    playbooksAdded: merged.playbooks.length - assistant.playbooks.length,
    memoryAdded: memory.length - assistant.memory.length,
  };
}

/**
 * One distillation pass for one person. Returns what happened; the caller
 * saves the assistant and deletes the events through `consumedThrough` only
 * when the outcome is "applied".
 */
export async function distill(input: {
  events: StoredCaptureEvent[];
  assistant: AssistantRecord;
  generate: Generate;
  now: Date;
  newId: () => string;
}): Promise<DistillOutcome> {
  const summary = summarizeActivity(input.events);
  if (!summary) return { status: "skipped", reason: "no-events" };
  if (summary.totalMinutes < MIN_MINUTES_TO_DISTILL) return { status: "skipped", reason: "not-enough-activity" };

  let raw: unknown;
  try {
    raw = await input.generate(buildDistillationPrompt(summary));
  } catch {
    return { status: "discarded", reason: "model-failed", consumedThrough: null };
  }

  const parsed = DistillationSchema.safeParse(raw);
  if (!parsed.success) return { status: "discarded", reason: "invalid-output", consumedThrough: null };
  if (parsed.data.confidence_score < MIN_CONFIDENCE) {
    return { status: "discarded", reason: "low-confidence", consumedThrough: null };
  }

  const applied = applyDistillation(input.assistant, parsed.data, input.now, input.newId);
  return { status: "applied", ...applied, consumedThrough: summary.to };
}

/** IDs of events the summary covered: everything captured up to and including the end of the summary. */
export function consumedEventIds(events: StoredCaptureEvent[], consumedThrough: string): string[] {
  const limit = Date.parse(consumedThrough);
  return events
    .filter((event) => Date.parse(event.capturedAt) + (event.kind === "app_focus" ? event.durationMs : 0) <= limit)
    .map((event) => event.id);
}
