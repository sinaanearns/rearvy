import { z } from "zod";
import { CoworkerValidationError, type Coworker } from "./coworker-model";

export const GROUP_LIMIT = 24;
export const QUALITY_LIMIT = 100;
export const REVIEW_LIMIT = 200;
export const RETIRE_AFTER_UNHELPFUL_REVIEWS = 3;
export const workerIdSchema = z.string().trim().min(1).max(240).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/);
const text = (max: number) => z.string().trim().min(1).max(max).refine((s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s));

export const groupFieldsSchema = z.object({
  name: text(80),
  purpose: z.string().trim().max(2_000).default(""),
  memberIds: z.array(workerIdSchema).max(12).transform((ids) => [...new Set(ids)]),
}).strict();

export const groupSchema = z.object({
  id: workerIdSchema, user_id: workerIdSchema, tenant_id: workerIdSchema,
  version: z.number().int().min(1), name: text(80), purpose: z.string().max(2_000),
  member_ids: z.array(workerIdSchema).max(12),
  created_at: z.string().datetime(), updated_at: z.string().datetime(),
});
export type CoworkerGroup = z.infer<typeof groupSchema>;

export const qualitySchema = z.object({
  id: workerIdSchema, user_id: workerIdSchema, tenant_id: workerIdSchema,
  source_coworker_id: workerIdSchema, source_mission_id: workerIdSchema,
  source_cycle_id: workerIdSchema, evidence_receipt_ids: z.array(workerIdSchema).min(1).max(10),
  ability_id: text(100), lesson: text(1_000), shared: z.boolean(),
  created_at: z.string().datetime(),
});
export type CoworkerQuality = z.infer<typeof qualitySchema>;

export const reviewSchema = z.object({
  id: workerIdSchema, user_id: workerIdSchema, tenant_id: workerIdSchema,
  coworker_id: workerIdSchema, mission_id: workerIdSchema, cycle_id: workerIdSchema,
  useful: z.boolean(), note: z.string().max(1_000),
  created_at: z.string().datetime(),
});
export type CoworkerReview = z.infer<typeof reviewSchema>;

export function parseEcosystemInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new CoworkerValidationError(parsed.error.issues[0]?.message ?? "Invalid request.");
  return parsed.data;
}

/** A child never expands either parent's grants. Shared know-how does not grant tools. */
export function inheritedAbilities(left: Coworker, right: Coworker): string[] | null {
  if (left.ability_ids === null) return right.ability_ids ? [...right.ability_ids] : null;
  if (right.ability_ids === null) return [...left.ability_ids];
  return left.ability_ids.filter((id) => right.ability_ids!.includes(id));
}

export function usefulness(reviews: CoworkerReview[], coworkerId: string) {
  // A repeated rating of one task cannot eliminate a worker. Each distinct task
  // gets one vote, using the most recent reviewed cycle.
  const tasks = new Map<string, CoworkerReview>();
  for (const review of reviews.filter((r) => r.coworker_id === coworkerId).sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    if (!tasks.has(review.mission_id)) tasks.set(review.mission_id, review);
  }
  const latest = [...tasks.values()];
  const useful = latest.filter((r) => r.useful).length;
  return {
    reviewedTasks: latest.length, usefulTasks: useful,
    score: latest.length ? Math.round(100 * useful / latest.length) : null,
    shouldRetire: latest.length >= RETIRE_AFTER_UNHELPFUL_REVIEWS && latest.slice(0, RETIRE_AFTER_UNHELPFUL_REVIEWS).every((r) => !r.useful),
  };
}

/** Bounded, task-relevant learning; the planner still treats it as reference data. */
export function relevantQualities(qualities: CoworkerQuality[], worker: Coworker, objective: string) {
  const words = new Set(objective.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
  return qualities.filter((q) =>
    (q.shared || q.source_coworker_id === worker.id || worker.quality_ids?.includes(q.id)) &&
    (worker.ability_ids === null || worker.ability_ids.includes(q.ability_id))
  ).map((q) => ({ q, relevance: (q.lesson.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => words.has(w)).length }))
    .sort((a, b) => b.relevance - a.relevance || b.q.created_at.localeCompare(a.q.created_at))
    .slice(0, 5).map(({ q }) => q);
}
