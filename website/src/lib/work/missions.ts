import { z } from "zod";

import { wakesOnItsOwn } from "./continuous/continuous-mode";
import type {
  WorkMission,
  WorkMissionAccessLevel,
  WorkMissionActionPolicy,
  WorkMissionAutonomy,
  WorkMissionAutopilotAuthorization,
  WorkMissionRiskClass,
  WorkMissionStatus,
} from "@/lib/firebase/schema";

const REFERENCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
const DOMAIN_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const RISK_ORDER: WorkMissionRiskClass[] = [
  "read",
  "draft",
  "write",
  "publish",
  "financial",
  "destructive",
  "credential",
  "admin",
];
const SAFE_AUTOMATIC_RISKS = new Set<WorkMissionRiskClass>(["read", "draft"]);
const MANDATORY_APPROVAL_RISKS: WorkMissionRiskClass[] = [
  "write",
  "publish",
  "financial",
];
/**
 * Autopilot means "keep working while I'm away", not "act without asking".
 * Unattended cycles may read and draft on their own, but every outbound,
 * public, financial, or write action still stops for an exact approval, so the
 * automatic set is identical to a supervised mission's. The same floor is
 * re-applied at execution time by `applyAgentSafetyFloor`, so a policy stored
 * before this rule cannot widen it.
 */
/**
 * Denied in every mode, autopilot included. None of these are needed to earn
 * money, and each one is unrecoverable in a way a budget cannot bound:
 * `destructive` loses data, `credential` exposes keys the owner cannot rotate
 * fast enough, `admin` rewrites the very limits that make autonomy survivable.
 */
const MANDATORY_DENIED_RISKS: WorkMissionRiskClass[] = [
  "destructive",
  "credential",
  "admin",
];

/**
 * What changes when an owner chooses full access for an autopilot mission.
 *
 * Routine work runs on its own. Everything that leaves the owner's control or
 * cannot be undone still waits for their exact approval: outbound messages and
 * public posts, money, deletion, and administration. Credentials stay denied,
 * because a key handed to a worker cannot be taken back.
 */
export const FULL_ACCESS_AUTOMATIC_RISKS = new Set<WorkMissionRiskClass>([
  "read",
  "draft",
  "write",
]);
export const FULL_ACCESS_APPROVAL_RISKS: readonly WorkMissionRiskClass[] = [
  "publish",
  "financial",
  "destructive",
  "admin",
];
export const FULL_ACCESS_DENIED_RISKS: readonly WorkMissionRiskClass[] = [
  "credential",
];

const TERMINAL_STATUSES = new Set<WorkMissionStatus>([
  "completed",
  "canceled",
]);

const ALLOWED_TRANSITIONS: Record<WorkMissionStatus, readonly WorkMissionStatus[]> = {
  // `active` is reachable directly for autopilot missions: authorizing the run
  // is the approval, so there is no plan-review stop on the way.
  draft: ["awaiting_plan_approval", "active", "canceled"],
  awaiting_plan_approval: ["draft", "active", "paused", "failed", "canceled"],
  active: ["running", "sleeping", "paused", "completed", "failed", "canceled"],
  running: [
    "active",
    "sleeping",
    "awaiting_action_approval",
    "waiting_external",
    "evaluating",
    "paused",
    "completed",
    "failed",
    "canceled",
  ],
  sleeping: ["active", "running", "paused", "completed", "failed", "canceled"],
  awaiting_action_approval: ["running", "paused", "failed", "canceled"],
  // `running` mirrors the approval pause: once the external side reports a
  // terminal result, the reconciler resumes the same cycle under the same lease.
  waiting_external: ["running", "evaluating", "paused", "failed", "canceled"],
  evaluating: ["active", "sleeping", "paused", "completed", "failed", "canceled"],
  paused: ["awaiting_plan_approval", "active", "canceled"],
  completed: [],
  failed: ["draft", "canceled"],
  canceled: [],
};

const referenceIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(REFERENCE_ID_PATTERN, "Identifiers contain unsupported characters.");

const referenceIdArraySchema = z
  .array(referenceIdSchema)
  .max(100)
  .transform((items) => Array.from(new Set(items)));

const documentIdSchema = referenceIdSchema.refine(
  (value) => !value.includes("/"),
  "Document identifiers cannot contain path separators."
);

const documentIdArraySchema = z
  .array(documentIdSchema)
  .max(100)
  .transform((items) => Array.from(new Set(items)));

const domainSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .transform((value) => value.toLowerCase().replace(/\.$/, ""))
  .refine((value) => DOMAIN_PATTERN.test(value), "Browser domains must be hostnames only.");

const domainArraySchema = z
  .array(domainSchema)
  .max(50)
  .transform((items) => Array.from(new Set(items)));

const riskSchema = z.enum([
  "read",
  "draft",
  "write",
  "publish",
  "financial",
  "destructive",
  "credential",
  "admin",
]);

const successMetricSchema = z
  .object({
    id: referenceIdSchema,
    label: z.string().trim().min(1).max(120),
    target: z.number().finite().positive().max(1_000_000_000),
    unit: z.string().trim().min(1).max(40),
    verification: z.enum([
      "action_receipt",
      "artifact",
      "external_record",
      "user_confirmation",
    ]),
  })
  .strict();

const knowledgeScopeSchema = z
  .object({
    access: z.enum(["selected", "all_available"]).optional(),
    projectIds: documentIdArraySchema.optional(),
    memoryIds: documentIdArraySchema.optional(),
    sourceIds: referenceIdArraySchema.optional(),
    localFolderIds: referenceIdArraySchema.optional(),
  })
  .strict();

const skillScopeSchema = z
  .object({
    access: z.enum(["selected", "all_available"]).optional(),
    profileSkills: z
      .array(z.string().trim().min(1).max(120))
      .max(50)
      .transform((items) => Array.from(new Set(items)))
      .optional(),
    procedureSkillIds: referenceIdArraySchema.optional(),
  })
  .strict();

const capabilityScopeSchema = z
  .object({
    toolAccess: z.enum(["selected", "all_available"]).optional(),
    mcpAccess: z.enum(["selected", "all_connected"]).optional(),
    browserAccess: z.enum(["allowlist", "public_web"]).optional(),
    abilityIds: referenceIdArraySchema.optional(),
    toolNames: referenceIdArraySchema.optional(),
    mcpServerIds: referenceIdArraySchema.optional(),
    browserDomains: domainArraySchema.optional(),
    localFolderIds: referenceIdArraySchema.optional(),
  })
  .strict();

const actionPolicySchema = z
  .object({
    autoAllow: z.array(riskSchema).max(RISK_ORDER.length).optional(),
    requireApproval: z.array(riskSchema).max(RISK_ORDER.length).optional(),
    deny: z.array(riskSchema).max(RISK_ORDER.length).optional(),
  })
  .strict();

const budgetSchema = z
  .object({
    modelCostLimitCents: z.number().int().min(0).max(1_000_000).optional(),
    maxCycles: z.number().int().min(1).max(10_000).optional(),
    maxTotalActions: z.number().int().min(1).max(100_000).optional(),
    maxActionsPerCycle: z.number().int().min(1).max(10).optional(),
    maxRuntimeMinutes: z.number().int().min(1).max(525_600).optional(),
    externalSpendLimitCents: z.number().int().min(0).max(100_000_000).optional(),
  })
  .strict();

function isValidTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

const scheduleSchema = z
  .object({
    mode: z.enum(["manual", "interval", "continuous"]).optional(),
    intervalMinutes: z.number().int().min(15).max(10_080).nullable().optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(isValidTimeZone, "Schedule timezone is invalid.")
      .optional(),
  })
  .strict();

const stopConditionsSchema = z
  .object({
    deadlineAt: z.string().datetime({ offset: true }).nullable().optional(),
    maxConsecutiveFailures: z.number().int().min(1).max(20).optional(),
    maxNoProgressCycles: z.number().int().min(1).max(20).optional(),
  })
  .strict();

const workMissionCreateObjectSchema = z
  .object({
    title: z.string().trim().min(3).max(160),
    objective: z
      .string()
      .trim()
      .min(20, "Mission objective must contain at least 20 characters."),
    objectiveMode: z.enum(["adaptive", "measurable", "revenue"]).optional(),
    autonomy: z.enum(["supervised", "autopilot"]).optional(),
    accessLevel: z.enum(["ask", "full"]).optional(),
    nonGoals: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
    successMetrics: z.array(successMetricSchema).max(10),
    knowledgeScope: knowledgeScopeSchema.optional(),
    skillScope: skillScopeSchema.optional(),
    capabilityScope: capabilityScopeSchema.optional(),
    actionPolicy: actionPolicySchema.optional(),
    budget: budgetSchema.optional(),
    schedule: scheduleSchema.optional(),
    stopConditions: stopConditionsSchema.optional(),
  })
  .strict();

export const WorkMissionCreateInputSchema = workMissionCreateObjectSchema
  .superRefine((mission, context) => {
    const mode = mission.objectiveMode ?? "measurable";
    if (mode !== "adaptive" && mission.successMetrics.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["successMetrics"],
        message: `At least one success metric is required in ${mode} mode.`,
      });
    }
    if (mode === "revenue") {
      // A money mission cannot grade its own homework. `action_receipt` only
      // proves a tool ran; `artifact` only proves the agent produced a file.
      // Neither is evidence that money moved, so revenue metrics must settle
      // against an external system of record or the owner's own confirmation.
      const selfGraded = mission.successMetrics.find(
        (metric) =>
          metric.verification !== "external_record" &&
          metric.verification !== "user_confirmation"
      );
      if (selfGraded) {
        context.addIssue({
          code: "custom",
          path: ["successMetrics"],
          message:
            "Revenue metrics must be verified by 'external_record' or 'user_confirmation'. A tool receipt is not proof that money moved.",
        });
      }
    }
    if (mission.accessLevel === "full" && mission.autonomy !== "autopilot") {
      context.addIssue({
        code: "custom",
        path: ["accessLevel"],
        message:
          "Full access applies to a mission that keeps working on its own. Switch it to autopilot first.",
      });
    }
    if (
      mission.autonomy === "autopilot" &&
      (mission.actionPolicy?.deny ?? []).some(
        (risk) => risk === "read" || risk === "draft"
      )
    ) {
      context.addIssue({
        code: "custom",
        path: ["actionPolicy", "deny"],
        message:
          "Autopilot cannot deny the read and draft classes it needs to find work.",
      });
    }
  });

const WorkMissionContractPatchSchema = workMissionCreateObjectSchema.partial();

const workMissionMutationSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("update_contract"),
      expectedVersion: z.number().int().min(1),
      contract: z.record(z.string(), z.unknown()),
    })
    .strict(),
  z
    .object({
      action: z.literal("authorize_autopilot"),
      expectedVersion: z.number().int().min(1),
      // Echoed back by the caller so a client showing stale ceilings cannot
      // grant spending authority the owner never actually saw.
      acknowledgedModelCostLimitCents: z.number().int().min(0).max(1_000_000),
      acknowledgedExternalSpendLimitCents: z
        .number()
        .int()
        .min(0)
        .max(100_000_000),
      // Required when the mission has full access. Sending it is the owner's
      // consent that routine work runs without asking.
      acknowledgedFullAccess: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("revoke_autopilot"),
      expectedVersion: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      action: z.literal("pause"),
      expectedVersion: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      action: z.literal("resume"),
      expectedVersion: z.number().int().min(1),
    })
    .strict(),
  z
    .object({
      action: z.literal("cancel"),
      expectedVersion: z.number().int().min(1),
    })
    .strict(),
]);

export type WorkMissionCreateInput = z.input<typeof WorkMissionCreateInputSchema>;
export type WorkMissionContractPatchInput = z.input<
  typeof WorkMissionContractPatchSchema
>;

export class WorkMissionValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkMissionValidationError";
  }
}

export function parseWorkMissionMutation(input: unknown) {
  return parseWithMissionError(workMissionMutationSchema, input);
}

function parseWithMissionError<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const path = issue?.path.length ? `${issue.path.join(".")}: ` : "";
  throw new WorkMissionValidationError(
    `${path}${issue?.message || "Mission contract is invalid."}`
  );
}

function normalizeNow(value?: string) {
  const now = value ? new Date(value) : new Date();
  if (!Number.isFinite(now.getTime())) {
    throw new WorkMissionValidationError("Mission timestamp is invalid.");
  }
  return now.toISOString();
}

function orderedRisks(values: Iterable<WorkMissionRiskClass>) {
  const requested = new Set(values);
  return RISK_ORDER.filter((risk) => requested.has(risk));
}

function normalizeActionPolicy(
  input: z.output<typeof actionPolicySchema> | undefined,
  autonomy: WorkMissionAutonomy,
  options: {
    clampStoredPolicy?: boolean;
    accessLevel?: WorkMissionAccessLevel;
  } = {}
): WorkMissionActionPolicy {
  const autopilot = autonomy === "autopilot";
  // Full access exists only for autopilot; anything else is the careful setting.
  const full = options.accessLevel === "full" && autopilot;
  const safeAutomatic = full ? FULL_ACCESS_AUTOMATIC_RISKS : SAFE_AUTOMATIC_RISKS;
  const requestedAutomatic =
    input?.autoAllow ??
    (full
      ? (["read", "draft", "write"] as WorkMissionRiskClass[])
      : (["read", "draft"] as WorkMissionRiskClass[]));
  const unsafeAutomatic = requestedAutomatic.find(
    (risk) => !safeAutomatic.has(risk)
  );
  // A policy saved before autopilot lost its automatic writes still lists them.
  // Loading it must not fail, and must not honor them either, so a stored
  // policy is clamped while a newly submitted one is rejected outright.
  if (unsafeAutomatic && !options.clampStoredPolicy) {
    throw new WorkMissionValidationError(
      `Risk class '${unsafeAutomatic}' cannot be automatic${
        autopilot ? " even under autopilot" : ""
      }.`
    );
  }

  const denied = new Set<WorkMissionRiskClass>([
    // Under full access only credentials are denied outright; destructive and
    // admin actions are put to the owner for an exact approval instead.
    ...(full
      ? (input?.deny ?? []).filter((risk) => !FULL_ACCESS_APPROVAL_RISKS.includes(risk))
      : (input?.deny ?? [])),
    ...(full ? FULL_ACCESS_DENIED_RISKS : MANDATORY_DENIED_RISKS),
  ]);
  // Write, publish, and financial actions need an exact approval in every mode,
  // autopilot included. An owner may ask for a stop on further classes through
  // `requireApproval`.
  const approvalRequired = new Set<WorkMissionRiskClass>([
    ...(input?.requireApproval ?? []),
    ...(full ? FULL_ACCESS_APPROVAL_RISKS : MANDATORY_APPROVAL_RISKS),
  ]);
  denied.forEach((risk) => approvalRequired.delete(risk));

  const automatic = new Set<WorkMissionRiskClass>(
    requestedAutomatic.filter((risk) => safeAutomatic.has(risk))
  );
  denied.forEach((risk) => automatic.delete(risk));
  approvalRequired.forEach((risk) => automatic.delete(risk));

  return {
    auto_allow: orderedRisks(automatic),
    require_approval: orderedRisks(approvalRequired),
    deny: orderedRisks(denied),
  };
}

function normalizeSchedule(input: z.output<typeof scheduleSchema> | undefined) {
  const mode = input?.mode ?? "manual";
  const intervalMinutes = input?.intervalMinutes ?? null;
  if (mode === "interval" && intervalMinutes === null) {
    throw new WorkMissionValidationError(
      "Interval missions require an interval in minutes."
    );
  }

  // A continuous mission has no fixed cadence; it re-wakes itself after each
  // cycle, so any interval a caller sent is dropped rather than half-honored.
  return {
    mode,
    interval_minutes: mode === "interval" ? intervalMinutes : null,
    timezone: input?.timezone ?? "UTC",
  } as const;
}

export function normalizeWorkMissionCreateInput(
  input: unknown,
  options: {
    userId: string;
    tenantId?: string | null;
    now?: string;
    /** Set only when loading a stored document; see `normalizeActionPolicy`. */
    clampStoredPolicy?: boolean;
  }
): Omit<WorkMission, "id"> {
  const parsed = parseWithMissionError(WorkMissionCreateInputSchema, input);
  const now = normalizeNow(options.now);
  const userId = referenceIdSchema.parse(options.userId);
  const tenantId = referenceIdSchema.parse(options.tenantId || options.userId);
  const nonGoals = Array.from(new Set(parsed.nonGoals ?? []));

  return {
    user_id: userId,
    tenant_id: tenantId,
    version: 1,
    title: parsed.title,
    objective: parsed.objective,
    objective_mode: parsed.objectiveMode ?? "measurable",
    autonomy: parsed.autonomy ?? "supervised",
    autopilot_authorization: null,
    access_level:
      parsed.accessLevel === "full" && parsed.autonomy === "autopilot"
        ? "full"
        : "ask",
    coworker_id: null,
    non_goals: nonGoals,
    status: "draft",
    paused_from_status: null,
    success_metrics: parsed.successMetrics.map((metric) => ({
      ...metric,
      estimated_value: 0,
      verified_value: 0,
    })),
    knowledge_scope: {
      access: parsed.knowledgeScope?.access ?? "selected",
      project_ids: parsed.knowledgeScope?.projectIds ?? [],
      memory_ids: parsed.knowledgeScope?.memoryIds ?? [],
      source_ids: parsed.knowledgeScope?.sourceIds ?? [],
      local_folder_ids: parsed.knowledgeScope?.localFolderIds ?? [],
    },
    skill_scope: {
      access: parsed.skillScope?.access ?? "selected",
      profile_skills: parsed.skillScope?.profileSkills ?? [],
      procedure_skill_ids: parsed.skillScope?.procedureSkillIds ?? [],
    },
    capability_scope: {
      tool_access: parsed.capabilityScope?.toolAccess ?? "selected",
      mcp_access: parsed.capabilityScope?.mcpAccess ?? "selected",
      browser_access: parsed.capabilityScope?.browserAccess ?? "allowlist",
      ability_ids: parsed.capabilityScope?.abilityIds ?? [],
      tool_names: parsed.capabilityScope?.toolNames ?? [],
      mcp_server_ids: parsed.capabilityScope?.mcpServerIds ?? [],
      browser_domains: parsed.capabilityScope?.browserDomains ?? [],
      local_folder_ids: parsed.capabilityScope?.localFolderIds ?? [],
    },
    action_policy: normalizeActionPolicy(
      parsed.actionPolicy,
      parsed.autonomy ?? "supervised",
      {
        clampStoredPolicy: options.clampStoredPolicy,
        accessLevel: parsed.accessLevel,
      }
    ),
    budget: {
      model_cost_limit_cents: parsed.budget?.modelCostLimitCents ?? 500,
      max_cycles: parsed.budget?.maxCycles ?? 100,
      max_total_actions: parsed.budget?.maxTotalActions ?? 300,
      max_actions_per_cycle: parsed.budget?.maxActionsPerCycle ?? 3,
      max_runtime_minutes: parsed.budget?.maxRuntimeMinutes ?? 1_440,
      external_spend_limit_cents: parsed.budget?.externalSpendLimitCents ?? 0,
    },
    usage: {
      model_cost_cents: 0,
      cycles: 0,
      actions: 0,
      runtime_minutes: 0,
      external_spend_cents: 0,
    },
    schedule: normalizeSchedule(parsed.schedule),
    stop_conditions: {
      deadline_at: parsed.stopConditions?.deadlineAt ?? null,
      max_consecutive_failures:
        parsed.stopConditions?.maxConsecutiveFailures ?? 3,
      max_no_progress_cycles: parsed.stopConditions?.maxNoProgressCycles ?? 3,
    },
    approved_plan_version: null,
    active_cycle_id: null,
    next_wake_at: null,
    lease_owner: null,
    lease_expires_at: null,
    consecutive_failures: 0,
    no_progress_cycles: 0,
    last_error: null,
    created_at: now,
    updated_at: now,
    completed_at: null,
  };
}

const persistedSuccessMetricSchema = successMetricSchema
  .extend({
    estimated_value: z.number().finite().min(0).default(0),
    verified_value: z.number().finite().min(0).default(0),
  })
  .strict();

const persistedKnowledgeScopeSchema = z
  .object({
    access: z.enum(["selected", "all_available"]).default("selected"),
    project_ids: documentIdArraySchema.default([]),
    memory_ids: documentIdArraySchema.default([]),
    source_ids: referenceIdArraySchema.default([]),
    local_folder_ids: referenceIdArraySchema.default([]),
  })
  .strict();

const persistedSkillScopeSchema = z
  .object({
    access: z.enum(["selected", "all_available"]).default("selected"),
    profile_skills: z
      .array(z.string().trim().min(1).max(120))
      .max(50)
      .transform((items) => Array.from(new Set(items)))
      .default([]),
    procedure_skill_ids: referenceIdArraySchema.default([]),
  })
  .strict();

const persistedCapabilityScopeSchema = z
  .object({
    tool_access: z.enum(["selected", "all_available"]).default("selected"),
    mcp_access: z.enum(["selected", "all_connected"]).default("selected"),
    browser_access: z.enum(["allowlist", "public_web"]).default("allowlist"),
    ability_ids: referenceIdArraySchema.default([]),
    tool_names: referenceIdArraySchema.default([]),
    mcp_server_ids: referenceIdArraySchema.default([]),
    browser_domains: domainArraySchema.default([]),
    local_folder_ids: referenceIdArraySchema.default([]),
  })
  .strict();

const persistedActionPolicySchema = z
  .object({
    auto_allow: z.array(riskSchema).max(RISK_ORDER.length),
    require_approval: z.array(riskSchema).max(RISK_ORDER.length),
    deny: z.array(riskSchema).max(RISK_ORDER.length),
  })
  .strict();

const persistedAutopilotAuthorizationSchema = z
  .object({
    granted_by_user_id: referenceIdSchema,
    granted_at: z.string().datetime({ offset: true }),
    contract_version: z.number().int().min(1),
    model_cost_limit_cents: z.number().int().min(0).max(1_000_000),
    external_spend_limit_cents: z.number().int().min(0).max(100_000_000),
    auto_allowed_risks: z.array(riskSchema).max(RISK_ORDER.length),
  })
  .strict();

const persistedBudgetSchema = z
  .object({
    model_cost_limit_cents: z.number().int().min(0).max(1_000_000),
    max_cycles: z.number().int().min(1).max(10_000),
    max_total_actions: z.number().int().min(1).max(100_000),
    max_actions_per_cycle: z.number().int().min(1).max(10),
    max_runtime_minutes: z.number().int().min(1).max(525_600),
    external_spend_limit_cents: z.number().int().min(0).max(100_000_000),
  })
  .strict();

const persistedUsageSchema = z
  .object({
    model_cost_cents: z.number().int().min(0),
    cycles: z.number().int().min(0),
    actions: z.number().int().min(0),
    runtime_minutes: z.number().finite().min(0),
    external_spend_cents: z.number().int().min(0),
  })
  .strict();

const persistedScheduleSchema = z
  .object({
    mode: z.enum(["manual", "interval", "continuous"]),
    interval_minutes: z.number().int().min(15).max(10_080).nullable(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine(isValidTimeZone, "Schedule timezone is invalid."),
  })
  .strict()
  .superRefine((schedule, context) => {
    if (schedule.mode === "interval" && schedule.interval_minutes === null) {
      context.addIssue({
        code: "custom",
        path: ["interval_minutes"],
        message: "Interval missions require an interval in minutes.",
      });
    }
  });

const persistedStopConditionsSchema = z
  .object({
    deadline_at: z.string().datetime({ offset: true }).nullable(),
    max_consecutive_failures: z.number().int().min(1).max(20),
    max_no_progress_cycles: z.number().int().min(1).max(20),
  })
  .strict();

const missionStatusSchema = z.enum([
  "draft",
  "awaiting_plan_approval",
  "active",
  "running",
  "sleeping",
  "awaiting_action_approval",
  "waiting_external",
  "evaluating",
  "paused",
  "completed",
  "failed",
  "canceled",
]);

function timestampToIso(value: unknown, field: string, nullable = false) {
  if (value === null || value === undefined || value === "") {
    if (nullable) return null;
    throw new WorkMissionValidationError(`${field} is required.`);
  }

  let date: Date | null = null;
  if (typeof value === "string" || value instanceof Date) {
    date = new Date(value);
  } else if (
    typeof value === "object" &&
    value !== null &&
    "toDate" in value &&
    typeof value.toDate === "function"
  ) {
    try {
      date = value.toDate();
    } catch {
      date = null;
    }
  }

  if (!date || !Number.isFinite(date.getTime())) {
    throw new WorkMissionValidationError(`${field} is invalid.`);
  }
  return date.toISOString();
}

export function normalizeWorkMissionDocument(
  id: string,
  data: Record<string, unknown>
): WorkMission {
  const userId = parseWithMissionError(referenceIdSchema, data.user_id);
  const tenantId = parseWithMissionError(referenceIdSchema, data.tenant_id);
  const successMetrics = parseWithMissionError(
    z.array(persistedSuccessMetricSchema).max(10),
    data.success_metrics
  );
  const knowledgeScope = parseWithMissionError(
    persistedKnowledgeScopeSchema,
    data.knowledge_scope
  );
  const skillScope = parseWithMissionError(
    persistedSkillScopeSchema,
    data.skill_scope
  );
  const capabilityScope = parseWithMissionError(
    persistedCapabilityScopeSchema,
    data.capability_scope
  );
  const actionPolicy = parseWithMissionError(
    persistedActionPolicySchema,
    data.action_policy
  );
  const budget = parseWithMissionError(persistedBudgetSchema, data.budget);
  const usage = parseWithMissionError(persistedUsageSchema, data.usage);
  const schedule = parseWithMissionError(persistedScheduleSchema, data.schedule);
  const stopConditions = parseWithMissionError(
    persistedStopConditionsSchema,
    data.stop_conditions
  );
  const createdAt = timestampToIso(data.created_at, "created_at") as string;
  const updatedAt = timestampToIso(data.updated_at, "updated_at") as string;

  const normalizedContract = normalizeWorkMissionCreateInput(
    {
      title: data.title,
      objective: data.objective,
      objectiveMode:
        data.objective_mode === "adaptive"
          ? "adaptive"
          : data.objective_mode === "revenue"
            ? "revenue"
            : "measurable",
      autonomy: data.autonomy === "autopilot" ? "autopilot" : "supervised",
      // A stored mission only keeps full access if it is still on autopilot.
      accessLevel:
        data.access_level === "full" && data.autonomy === "autopilot"
          ? "full"
          : "ask",
      nonGoals: data.non_goals,
      successMetrics: successMetrics.map((metric) => ({
        id: metric.id,
        label: metric.label,
        target: metric.target,
        unit: metric.unit,
        verification: metric.verification,
      })),
      knowledgeScope: {
        access: knowledgeScope.access,
        projectIds: knowledgeScope.project_ids,
        memoryIds: knowledgeScope.memory_ids,
        sourceIds: knowledgeScope.source_ids,
        localFolderIds: knowledgeScope.local_folder_ids,
      },
      skillScope: {
        access: skillScope.access,
        profileSkills: skillScope.profile_skills,
        procedureSkillIds: skillScope.procedure_skill_ids,
      },
      capabilityScope: {
        toolAccess: capabilityScope.tool_access,
        mcpAccess: capabilityScope.mcp_access,
        browserAccess: capabilityScope.browser_access,
        abilityIds: capabilityScope.ability_ids,
        toolNames: capabilityScope.tool_names,
        mcpServerIds: capabilityScope.mcp_server_ids,
        browserDomains: capabilityScope.browser_domains,
        localFolderIds: capabilityScope.local_folder_ids,
      },
      actionPolicy: {
        autoAllow: actionPolicy.auto_allow,
        requireApproval: actionPolicy.require_approval,
        deny: actionPolicy.deny,
      },
      budget: {
        modelCostLimitCents: budget.model_cost_limit_cents,
        maxCycles: budget.max_cycles,
        maxTotalActions: budget.max_total_actions,
        maxActionsPerCycle: budget.max_actions_per_cycle,
        maxRuntimeMinutes: budget.max_runtime_minutes,
        externalSpendLimitCents: budget.external_spend_limit_cents,
      },
      schedule: {
        mode: schedule.mode,
        intervalMinutes: schedule.interval_minutes,
        timezone: schedule.timezone,
      },
      stopConditions: {
        deadlineAt: stopConditions.deadline_at,
        maxConsecutiveFailures: stopConditions.max_consecutive_failures,
        maxNoProgressCycles: stopConditions.max_no_progress_cycles,
      },
    },
    { userId, tenantId, now: createdAt, clampStoredPolicy: true }
  );

  const version = parseWithMissionError(z.number().int().min(1), data.version);
  const status = parseWithMissionError(missionStatusSchema, data.status);
  const pausedFromStatus =
    data.paused_from_status === null || data.paused_from_status === undefined
      ? null
      : parseWithMissionError(missionStatusSchema, data.paused_from_status);
  const approvedPlanVersion = parseWithMissionError(
    z.number().int().min(1).nullable(),
    data.approved_plan_version ?? null
  );
  const autopilotAuthorization = parseWithMissionError(
    persistedAutopilotAuthorizationSchema.nullable(),
    data.autopilot_authorization ?? null
  );

  return {
    id: z.string().min(1).max(1_500).parse(id),
    ...normalizedContract,
    version,
    status,
    paused_from_status: pausedFromStatus,
    // An authorization only counts for the version it was granted against. A
    // stale one is carried through as data but never satisfies
    // `isMissionAutopilotAuthorized`, so a contract edit forces a fresh grant.
    autopilot_authorization: autopilotAuthorization,
    coworker_id: parseWithMissionError(
      referenceIdSchema.nullable(),
      data.coworker_id ?? null
    ),
    success_metrics: successMetrics,
    usage,
    approved_plan_version: approvedPlanVersion,
    active_cycle_id: parseWithMissionError(
      z.string().trim().min(1).max(240).nullable(),
      data.active_cycle_id ?? null
    ),
    next_wake_at: timestampToIso(data.next_wake_at, "next_wake_at", true),
    lease_owner: parseWithMissionError(
      z.string().trim().min(1).max(200).nullable(),
      data.lease_owner ?? null
    ),
    lease_expires_at: timestampToIso(
      data.lease_expires_at,
      "lease_expires_at",
      true
    ),
    consecutive_failures: parseWithMissionError(
      z.number().int().min(0),
      data.consecutive_failures
    ),
    no_progress_cycles: parseWithMissionError(
      z.number().int().min(0),
      data.no_progress_cycles
    ),
    last_error: parseWithMissionError(
      z.string().max(1_000).nullable(),
      data.last_error ?? null
    ),
    created_at: createdAt,
    updated_at: updatedAt,
    completed_at: timestampToIso(data.completed_at, "completed_at", true),
  };
}

function assertTransitionAllowed(
  current: WorkMissionStatus,
  next: WorkMissionStatus
) {
  if (current === next) return;
  if (!ALLOWED_TRANSITIONS[current].includes(next)) {
    throw new WorkMissionValidationError(
      `Mission cannot transition from '${current}' to '${next}'.`
    );
  }
}

export function transitionWorkMission(
  mission: WorkMission,
  nextStatus: WorkMissionStatus,
  nowValue?: string
): WorkMission {
  assertTransitionAllowed(mission.status, nextStatus);
  if (mission.status === nextStatus) return mission;

  if (
    nextStatus === "active" &&
    mission.approved_plan_version !== mission.version
  ) {
    throw new WorkMissionValidationError(
      mission.autonomy === "autopilot"
        ? "Autopilot has not been authorized for the current mission contract."
        : "The current mission contract does not have an approved plan."
    );
  }

  const now = normalizeNow(nowValue);
  const enteringTerminal = TERMINAL_STATUSES.has(nextStatus);

  return {
    ...mission,
    status: nextStatus,
    paused_from_status:
      nextStatus === "paused"
        ? mission.status
        : mission.status === "paused"
          ? null
          : mission.paused_from_status,
    next_wake_at:
      nextStatus === "paused" || enteringTerminal ? null : mission.next_wake_at,
    active_cycle_id:
      nextStatus === "paused" || enteringTerminal
        ? null
        : mission.active_cycle_id,
    lease_owner:
      nextStatus === "paused" || enteringTerminal ? null : mission.lease_owner,
    lease_expires_at:
      nextStatus === "paused" || enteringTerminal
        ? null
        : mission.lease_expires_at,
    completed_at: nextStatus === "completed" ? now : mission.completed_at,
    updated_at: now,
  };
}

function toCreateInput(mission: WorkMission): WorkMissionCreateInput {
  return {
    title: mission.title,
    objective: mission.objective,
    objectiveMode: mission.objective_mode,
    autonomy: mission.autonomy,
    accessLevel: mission.access_level,
    nonGoals: mission.non_goals,
    successMetrics: mission.success_metrics.map((metric) => ({
      id: metric.id,
      label: metric.label,
      target: metric.target,
      unit: metric.unit,
      verification: metric.verification,
    })),
    knowledgeScope: {
      access: mission.knowledge_scope.access,
      projectIds: mission.knowledge_scope.project_ids,
      memoryIds: mission.knowledge_scope.memory_ids,
      sourceIds: mission.knowledge_scope.source_ids,
      localFolderIds: mission.knowledge_scope.local_folder_ids,
    },
    skillScope: {
      access: mission.skill_scope.access,
      profileSkills: mission.skill_scope.profile_skills,
      procedureSkillIds: mission.skill_scope.procedure_skill_ids,
    },
    capabilityScope: {
      toolAccess: mission.capability_scope.tool_access,
      mcpAccess: mission.capability_scope.mcp_access,
      browserAccess: mission.capability_scope.browser_access,
      abilityIds: mission.capability_scope.ability_ids,
      toolNames: mission.capability_scope.tool_names,
      mcpServerIds: mission.capability_scope.mcp_server_ids,
      browserDomains: mission.capability_scope.browser_domains,
      localFolderIds: mission.capability_scope.local_folder_ids,
    },
    actionPolicy: {
      autoAllow: mission.action_policy.auto_allow,
      requireApproval: mission.action_policy.require_approval,
      deny: mission.action_policy.deny,
    },
    budget: {
      modelCostLimitCents: mission.budget.model_cost_limit_cents,
      maxCycles: mission.budget.max_cycles,
      maxTotalActions: mission.budget.max_total_actions,
      maxActionsPerCycle: mission.budget.max_actions_per_cycle,
      maxRuntimeMinutes: mission.budget.max_runtime_minutes,
      externalSpendLimitCents: mission.budget.external_spend_limit_cents,
    },
    schedule: {
      mode: mission.schedule.mode,
      intervalMinutes: mission.schedule.interval_minutes,
      timezone: mission.schedule.timezone,
    },
    stopConditions: {
      deadlineAt: mission.stop_conditions.deadline_at,
      maxConsecutiveFailures:
        mission.stop_conditions.max_consecutive_failures,
      maxNoProgressCycles: mission.stop_conditions.max_no_progress_cycles,
    },
  };
}

function mergeContractPatch(
  existing: WorkMissionCreateInput,
  patch: WorkMissionContractPatchInput
): WorkMissionCreateInput {
  return {
    ...existing,
    ...patch,
    knowledgeScope: patch.knowledgeScope
      ? { ...existing.knowledgeScope, ...patch.knowledgeScope }
      : existing.knowledgeScope,
    skillScope: patch.skillScope
      ? { ...existing.skillScope, ...patch.skillScope }
      : existing.skillScope,
    capabilityScope: patch.capabilityScope
      ? { ...existing.capabilityScope, ...patch.capabilityScope }
      : existing.capabilityScope,
    // The access level decides the policy, so changing it re-derives the
    // policy instead of carrying the old level's lists across. A policy the
    // caller sends alongside the change is still honoured.
    actionPolicy: patch.actionPolicy
      ? patch.accessLevel !== undefined && patch.accessLevel !== existing.accessLevel
        ? patch.actionPolicy
        : { ...existing.actionPolicy, ...patch.actionPolicy }
      : patch.accessLevel !== undefined && patch.accessLevel !== existing.accessLevel
        ? undefined
        : existing.actionPolicy,
    budget: patch.budget
      ? { ...existing.budget, ...patch.budget }
      : existing.budget,
    schedule: patch.schedule
      ? { ...existing.schedule, ...patch.schedule }
      : existing.schedule,
    stopConditions: patch.stopConditions
      ? { ...existing.stopConditions, ...patch.stopConditions }
      : existing.stopConditions,
  };
}

function contractFingerprint(mission: Omit<WorkMission, "id"> | WorkMission) {
  return JSON.stringify({
    title: mission.title,
    objective: mission.objective,
    objective_mode: mission.objective_mode,
    autonomy: mission.autonomy,
    access_level: mission.access_level,
    non_goals: mission.non_goals,
    success_metrics: mission.success_metrics.map((metric) => ({
      id: metric.id,
      label: metric.label,
      target: metric.target,
      unit: metric.unit,
      verification: metric.verification,
    })),
    knowledge_scope: mission.knowledge_scope,
    skill_scope: mission.skill_scope,
    capability_scope: mission.capability_scope,
    action_policy: mission.action_policy,
    budget: mission.budget,
    schedule: mission.schedule,
    stop_conditions: mission.stop_conditions,
  });
}

export function applyWorkMissionContractPatch(
  mission: WorkMission,
  input: unknown,
  options: { expectedVersion: number; now?: string }
) {
  if (mission.version !== options.expectedVersion) {
    throw new WorkMissionValidationError(
      `Mission version conflict: expected ${options.expectedVersion}, current ${mission.version}.`
    );
  }
  if (TERMINAL_STATUSES.has(mission.status)) {
    throw new WorkMissionValidationError(
      `A ${mission.status} mission cannot be edited. Create a new mission instead.`
    );
  }

  const patch = parseWithMissionError(WorkMissionContractPatchSchema, input);
  const now = normalizeNow(options.now);
  const normalized = normalizeWorkMissionCreateInput(
    mergeContractPatch(toCreateInput(mission), patch),
    {
      userId: mission.user_id,
      tenantId: mission.tenant_id,
      now,
    }
  );

  if (contractFingerprint(normalized) === contractFingerprint(mission)) {
    return {
      mission,
      changed: false,
      invalidatedContractVersion: null,
    };
  }

  const previousMetricValues = new Map(
    mission.success_metrics.map((metric) => [
      metric.id,
      {
        estimated_value: metric.estimated_value,
        verified_value: metric.verified_value,
      },
    ])
  );

  const updatedMission: WorkMission = {
    id: mission.id,
    ...normalized,
    version: mission.version + 1,
    // `normalized` already clears this, and that is the point: the new version
    // has no grant, so an edited autopilot mission stops until the owner
    // authorizes the terms they can now see.
    autopilot_authorization: null,
    success_metrics: normalized.success_metrics.map((metric) => ({
      ...metric,
      ...(previousMetricValues.get(metric.id) ?? {}),
    })),
    usage: mission.usage,
    created_at: mission.created_at,
    updated_at: now,
  };

  return {
    mission: updatedMission,
    changed: true,
    invalidatedContractVersion: mission.version,
  };
}

/**
 * Whether autopilot may act right now.
 *
 * Deliberately a pure function of stored state with no model or caller input:
 * the grant has to exist, name this exact contract version, and still match the
 * ceilings it was granted against. Raising a budget after the fact does not
 * silently widen an old grant - it invalidates it.
 */
export function isMissionAutopilotAuthorized(mission: WorkMission) {
  if (mission.autonomy !== "autopilot") return false;
  const grant = mission.autopilot_authorization;
  if (!grant) return false;
  return (
    grant.contract_version === mission.version &&
    grant.granted_by_user_id === mission.user_id &&
    grant.model_cost_limit_cents === mission.budget.model_cost_limit_cents &&
    grant.external_spend_limit_cents ===
      mission.budget.external_spend_limit_cents
  );
}

/**
 * Whether full access is in force right now: the mission has it, it is on
 * autopilot, the owner's grant is current for this exact contract, and that
 * grant was recorded with routine writes allowed. Like the autopilot check it
 * is a pure function of stored state, so a stale or missing consent falls back
 * to the careful setting rather than to full access.
 */
export function isMissionFullAccessGranted(mission: WorkMission) {
  if (mission.access_level !== "full") return false;
  if (!isMissionAutopilotAuthorized(mission)) return false;
  return (
    mission.autopilot_authorization?.auto_allowed_risks.includes("write") === true &&
    mission.action_policy.auto_allow.includes("write")
  );
}

export function describeMissionAutopilotBlock(mission: WorkMission) {
  if (mission.autonomy !== "autopilot") return null;
  const grant = mission.autopilot_authorization;
  if (!grant) return "Autopilot has not been authorized for this mission.";
  if (grant.contract_version !== mission.version) {
    return `Autopilot was authorized for contract version ${grant.contract_version}, and the mission is now on version ${mission.version}.`;
  }
  if (grant.granted_by_user_id !== mission.user_id) {
    return "The autopilot authorization was not granted by the mission owner.";
  }
  if (
    grant.model_cost_limit_cents !== mission.budget.model_cost_limit_cents ||
    grant.external_spend_limit_cents !==
      mission.budget.external_spend_limit_cents
  ) {
    return "The mission budget changed after autopilot was authorized. Re-authorize to confirm the new ceilings.";
  }
  return null;
}

/**
 * Records the owner's one consent event and puts the mission straight into
 * `active`. `approved_plan_version` is set here because under autopilot the
 * authorization IS the plan approval - the per-cycle plans that follow are
 * generated and executed under it rather than reviewed one at a time.
 */
export function authorizeWorkMissionAutopilot(
  mission: WorkMission,
  options: {
    expectedVersion: number;
    acknowledgedModelCostLimitCents: number;
    acknowledgedExternalSpendLimitCents: number;
    acknowledgedFullAccess?: boolean;
    now?: string;
  }
): WorkMission {
  if (mission.version !== options.expectedVersion) {
    throw new WorkMissionValidationError(
      `Mission version conflict: expected ${options.expectedVersion}, current ${mission.version}.`
    );
  }
  if (mission.autonomy !== "autopilot") {
    throw new WorkMissionValidationError(
      "This mission is supervised. Switch it to autopilot before authorizing unattended runs."
    );
  }
  if (mission.access_level === "full" && options.acknowledgedFullAccess !== true) {
    throw new WorkMissionValidationError(
      "Full access needs your confirmation: routine work will run without asking, and only critical actions will."
    );
  }
  if (TERMINAL_STATUSES.has(mission.status)) {
    throw new WorkMissionValidationError(
      `A ${mission.status} mission cannot be authorized.`
    );
  }
  if (
    options.acknowledgedModelCostLimitCents !==
      mission.budget.model_cost_limit_cents ||
    options.acknowledgedExternalSpendLimitCents !==
      mission.budget.external_spend_limit_cents
  ) {
    throw new WorkMissionValidationError(
      `Authorization must acknowledge the live ceilings: ${mission.budget.model_cost_limit_cents} model cents and ${mission.budget.external_spend_limit_cents} external spend cents.`
    );
  }

  const now = normalizeNow(options.now);
  const authorization: WorkMissionAutopilotAuthorization = {
    granted_by_user_id: mission.user_id,
    granted_at: now,
    contract_version: mission.version,
    model_cost_limit_cents: mission.budget.model_cost_limit_cents,
    external_spend_limit_cents: mission.budget.external_spend_limit_cents,
    auto_allowed_risks: mission.action_policy.auto_allow,
  };
  const authorized: WorkMission = {
    ...mission,
    autopilot_authorization: authorization,
    approved_plan_version: mission.version,
    updated_at: now,
  };
  if (authorized.status === "active" || authorized.status === "running") {
    return authorized;
  }
  return {
    ...transitionWorkMission(authorized, "active", now),
    next_wake_at: wakesOnItsOwn(authorized.schedule.mode) ? now : null,
  };
}

/** The stop control: drops the grant and parks the mission. */
export function revokeWorkMissionAutopilot(
  mission: WorkMission,
  options: { expectedVersion: number; now?: string }
): WorkMission {
  if (mission.version !== options.expectedVersion) {
    throw new WorkMissionValidationError(
      `Mission version conflict: expected ${options.expectedVersion}, current ${mission.version}.`
    );
  }
  // Revoking a supervised mission would clear an approved plan it still needs,
  // so this refuses rather than quietly resetting authority it did not grant.
  if (mission.autonomy !== "autopilot") {
    throw new WorkMissionValidationError(
      "This mission is not running on autopilot, so there is no authorization to revoke."
    );
  }

  const now = normalizeNow(options.now);
  const revoked: WorkMission = {
    ...mission,
    autopilot_authorization: null,
    approved_plan_version: null,
    updated_at: now,
  };
  // A mission that never started has nothing to park; dropping the grant is
  // the whole effect. Only a runnable one is moved to `paused`.
  return ALLOWED_TRANSITIONS[mission.status].includes("paused")
    ? transitionWorkMission(revoked, "paused", now)
    : revoked;
}
