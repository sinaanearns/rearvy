import { z } from "zod";

import { WorkMissionValidationError } from "./missions";

const idSchema = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/);
const isoSchema = z.string().datetime({ offset: true });

const evidenceSchema = z
  .object({
    title: z.string().max(500),
    url: z.string().url().max(2_000),
    snippet: z.string().max(1_000),
    source: z.string().max(253),
    rank: z.number().int().min(1).max(100),
  })
  .strict();

const missionCycleSchema = z
  .object({
    user_id: idSchema,
    tenant_id: idSchema,
    mission_id: idSchema,
    contract_version: z.number().int().min(1),
    plan_id: idSchema,
    cycle_type: z.literal("execution"),
    trigger: z.enum(["manual", "schedule", "recovery"]),
    worker_id: idSchema,
    user_slot_id: idSchema,
    status: z.enum([
      "queued",
      "running",
      "awaiting_action_approval",
      "waiting_external",
      "completed",
      "failed",
      "skipped",
    ]),
    action_ids: z.array(idSchema).max(10),
    receipt_ids: z.array(idSchema).max(10),
    artifact_id: idSchema.nullable(),
    approval_request_id: idSchema.nullable().default(null),
    external_job_id: idSchema.nullable().default(null),
    external_backend: z
      .enum(["browser", "local_device"])
      .nullable()
      .default(null),
    external_receipt_id: idSchema.nullable().default(null),
    summary: z.string().max(2_000).nullable(),
    error: z.string().max(1_000).nullable(),
    lease_expires_at: isoSchema,
    agent_event_id: idSchema.nullable(),
    created_at: isoSchema,
    updated_at: isoSchema,
    started_at: isoSchema.nullable(),
    finished_at: isoSchema.nullable(),
  })
  .strict();

const actionReceiptSchema = z
  .object({
    user_id: idSchema,
    tenant_id: idSchema,
    mission_id: idSchema,
    cycle_id: idSchema,
    action_id: idSchema,
    contract_version: z.number().int().min(1),
    capability_id: idSchema,
    tool_name: idSchema.nullable(),
    mcp_server_id: idSchema.nullable().default(null),
    operation_name: idSchema.nullable().default(null),
    risk: z.enum([
      "read",
      "draft",
      "write",
      "publish",
      "financial",
      "destructive",
      "credential",
      "admin",
    ]),
    action_digest: z.string().regex(/^[a-f0-9]{64}$/),
    idempotency_key: z.string().max(300),
    status: z.enum([
      "started",
      "awaiting_approval",
      "waiting_external",
      "succeeded",
      "failed",
      "denied",
    ]),
    approval_request_id: idSchema.nullable().default(null),
    external_job_id: idSchema.nullable().default(null),
    input_summary: z.string().max(1_000),
    output_summary: z.string().max(1_000).nullable(),
    evidence: z.array(evidenceSchema).max(20),
    policy_reasons: z.array(z.string().max(500)).max(10),
    error: z.string().max(1_000).nullable(),
    started_at: isoSchema,
    finished_at: isoSchema.nullable(),
    created_at: isoSchema,
    updated_at: isoSchema,
  })
  .strict();

export type WorkMissionCycle = z.infer<typeof missionCycleSchema> & { id: string };
export type WorkMissionActionReceipt = z.infer<typeof actionReceiptSchema> & {
  id: string;
};

function normalize<T>(
  schema: z.ZodType<T>,
  id: string,
  input: unknown,
  recordName: string
) {
  const document =
    input && typeof input === "object" && !Array.isArray(input)
      ? Object.fromEntries(
          Object.entries(input as Record<string, unknown>).filter(
            ([key]) => key !== "id"
          )
        )
      : input;
  const result = schema.safeParse(document);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new WorkMissionValidationError(
      `${recordName}.${issue?.path.join(".") || "record"}: ${issue?.message || "Invalid record."}`
    );
  }
  return { id: idSchema.parse(id), ...result.data };
}

export function normalizeMissionCycle(id: string, input: unknown) {
  return normalize(missionCycleSchema, id, input, "cycle") as WorkMissionCycle;
}

export function normalizeMissionActionReceipt(id: string, input: unknown) {
  return normalize(
    actionReceiptSchema,
    id,
    input,
    "receipt"
  ) as WorkMissionActionReceipt;
}
