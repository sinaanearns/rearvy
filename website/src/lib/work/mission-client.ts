import type { WorkActionRequest, WorkMission } from "@/lib/firebase/schema";
import { BUILT_IN_ABILITY_TOOL_NAMES } from "./abilities";
import {
  normalizePersistedMissionPlan,
  type WorkMissionPlan,
} from "./mission-plan";
import { normalizeWorkMissionDocument } from "./missions";
import {
  normalizeMissionCycle,
  type WorkMissionCycle,
} from "./mission-runtime-contracts";
import { normalizeMissionActionRequest } from "./mission-approval";

export type MissionSetupForm = {
  title: string;
  objective: string;
  objectiveMode: "adaptive" | "measurable" | "revenue";
  autonomy: "supervised" | "autopilot";
  /** Only meaningful on autopilot; see `WorkMissionAccessLevel`. */
  accessLevel: "ask" | "full";
  nonGoalsText: string;
  metricLabel: string;
  metricTarget: number;
  metricUnit: string;
  selectedProjectIds: string[];
  knowledgeAccess: "selected" | "all_available";
  selectedMemoryIds: string[];
  selectedProfileSkills: string[];
  skillAccess: "selected" | "all_available";
  selectedAbilityIds: string[];
  toolAccess: "selected" | "all_available";
  selectedMcpServerIds: string[];
  mcpAccess: "selected" | "all_connected";
  browserDomainsText: string;
  browserAccess: "allowlist" | "public_web";
  scheduleMode: "manual" | "interval" | "continuous";
  intervalMinutes: number;
  timezone: string;
  modelBudgetDollars: number;
  /**
   * What the mission may spend in the outside world. Zero means "never" rather
   * than "unlimited", so a mission only spends when the owner names a figure.
   */
  externalSpendBudgetDollars: number;
  maxCycles: number;
  maxActionsPerCycle: number;
  maxRuntimeMinutes: number;
  maxConsecutiveFailures: number;
  maxNoProgressCycles: number;
  deadlineAt: string;
};

export const MISSION_PLAYBOOKS = [
  {
    id: "revenue-engine",
    label: "Revenue engine",
    objectiveMode: "revenue" as const,
    title: "Revenue Engine",
    objective:
      "Find and advance the highest-value opportunities available through my connected accounts, audience, skills, and public research. Optimize for money actually earned, not activity.",
    metricLabel: "Money earned",
    metricTarget: 1_000,
    metricUnit: "USD",
  },
  {
    id: "lead-follow-up",
    label: "Lead follow-up",
    objectiveMode: "measurable" as const,
    title: "Lead Follow-up",
    objective:
      "Review new qualified leads, research context, prepare personalized follow-up, and keep each lead moving without sending anything until approved.",
    metricLabel: "Qualified leads advanced",
    metricTarget: 10,
    metricUnit: "leads",
  },
  {
    id: "weekly-operations-report",
    label: "Weekly operations report",
    objectiveMode: "measurable" as const,
    title: "Weekly Operations Report",
    objective:
      "Collect the latest business activity from connected systems, identify changes and risks, and produce a cited weekly operating report for review.",
    metricLabel: "Report",
    metricTarget: 1,
    metricUnit: "report",
  },
  {
    id: "support-triage",
    label: "Support triage",
    objectiveMode: "measurable" as const,
    title: "Support Triage",
    objective:
      "Triage new customer support conversations, identify urgency and intent, draft safe replies, and route unresolved issues to the right owner.",
    metricLabel: "Tickets triaged",
    metricTarget: 25,
    metricUnit: "tickets",
  },
] as const;

export function applyMissionPlaybook(
  form: MissionSetupForm,
  playbookId: (typeof MISSION_PLAYBOOKS)[number]["id"]
): MissionSetupForm {
  const playbook = MISSION_PLAYBOOKS.find((candidate) => candidate.id === playbookId);
  if (!playbook) return form;
  return {
    ...form,
    title: playbook.title,
    objective: playbook.objective,
    objectiveMode: playbook.objectiveMode,
    metricLabel: playbook.metricLabel,
    metricTarget: playbook.metricTarget,
    metricUnit: playbook.metricUnit,
    autonomy: "supervised",
    scheduleMode: "interval",
  };
}

export function createDefaultMissionForm(timezone = "UTC"): MissionSetupForm {
  return {
    title: "",
    objective: "",
    objectiveMode: "adaptive",
    autonomy: "supervised",
    accessLevel: "ask",
    nonGoalsText: "",
    metricLabel: "",
    metricTarget: 1,
    metricUnit: "outcome",
    selectedProjectIds: [],
    knowledgeAccess: "selected",
    selectedMemoryIds: [],
    selectedProfileSkills: [],
    skillAccess: "selected",
    selectedAbilityIds: [],
    toolAccess: "selected",
    selectedMcpServerIds: [],
    mcpAccess: "selected",
    browserDomainsText: "",
    browserAccess: "public_web",
    scheduleMode: "manual",
    intervalMinutes: 60,
    timezone,
    modelBudgetDollars: 5,
    externalSpendBudgetDollars: 0,
    maxCycles: 100,
    maxActionsPerCycle: 3,
    maxRuntimeMinutes: 1_440,
    maxConsecutiveFailures: 3,
    maxNoProgressCycles: 3,
    deadlineAt: "",
  };
}

/** Prefills the existing review form; this does not save or authorize work. */
export function createOngoingMissionFormFromText(
  text: string,
  timezone = "UTC"
): MissionSetupForm {
  const objective = text.trim();
  return {
    ...createDefaultMissionForm(timezone),
    title: objective.split(/\r?\n/, 1)[0].replace(/\s+/g, " ").slice(0, 120),
    objective,
    autonomy: "autopilot",
    scheduleMode: "interval",
  };
}

function toLocalDateTimeInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function createMissionSetupFormFromMission(
  mission: WorkMission
): MissionSetupForm {
  const metric = mission.success_metrics[0];
  return {
    title: mission.title,
    objective: mission.objective,
    objectiveMode: mission.objective_mode,
    autonomy: mission.autonomy,
    accessLevel: mission.access_level,
    nonGoalsText: mission.non_goals.join("\n"),
    metricLabel: metric?.label ?? "Outcome",
    metricTarget: metric?.target ?? 1,
    metricUnit: metric?.unit ?? "outcome",
    selectedProjectIds: [...mission.knowledge_scope.project_ids],
    knowledgeAccess: mission.knowledge_scope.access,
    selectedMemoryIds: [...mission.knowledge_scope.memory_ids],
    selectedProfileSkills: [...mission.skill_scope.profile_skills],
    skillAccess: mission.skill_scope.access,
    selectedAbilityIds: mission.capability_scope.ability_ids.filter(
      (abilityId) => abilityId !== "mcp-extensions"
    ),
    toolAccess: mission.capability_scope.tool_access,
    selectedMcpServerIds: [...mission.capability_scope.mcp_server_ids],
    mcpAccess: mission.capability_scope.mcp_access,
    browserDomainsText: mission.capability_scope.browser_domains.join("\n"),
    browserAccess: mission.capability_scope.browser_access,
    scheduleMode: mission.schedule.mode,
    intervalMinutes: mission.schedule.interval_minutes ?? 60,
    timezone: mission.schedule.timezone,
    modelBudgetDollars: mission.budget.model_cost_limit_cents / 100,
    externalSpendBudgetDollars:
      mission.budget.external_spend_limit_cents / 100,
    maxCycles: mission.budget.max_cycles,
    maxActionsPerCycle: mission.budget.max_actions_per_cycle,
    maxRuntimeMinutes: mission.budget.max_runtime_minutes,
    maxConsecutiveFailures:
      mission.stop_conditions.max_consecutive_failures,
    maxNoProgressCycles: mission.stop_conditions.max_no_progress_cycles,
    deadlineAt: toLocalDateTimeInput(mission.stop_conditions.deadline_at),
  };
}

function uniqueStrings(values: Iterable<string>) {
  return Array.from(
    new Set(
      Array.from(values)
        .map((value) => value.trim())
        .filter(Boolean)
    )
  );
}

function selectedToolNames(abilityIds: Iterable<string>) {
  const tools = new Set<string>();
  for (const abilityId of abilityIds) {
    for (const toolName of BUILT_IN_ABILITY_TOOL_NAMES[abilityId] ?? []) {
      tools.add(toolName);
    }
  }
  return Array.from(tools);
}

function toDeadlineIso(value: string) {
  if (!value.trim()) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : value;
}

export function buildMissionCreatePayload(form: MissionSetupForm) {
  const selectedMcpServerIds = uniqueStrings(form.selectedMcpServerIds);
  const selectedAbilityIds = uniqueStrings([
    ...form.selectedAbilityIds,
    ...(selectedMcpServerIds.length > 0 ? ["mcp-extensions"] : []),
  ]);
  const browserDomains = uniqueStrings(
    form.browserDomainsText
      .split(/[\s,]+/)
      .map((domain) => domain.toLowerCase().replace(/\.$/, ""))
  );
  const nonGoals = uniqueStrings(form.nonGoalsText.split(/\r?\n/));
  const maxCycles = Math.max(1, Math.floor(form.maxCycles));
  const maxActionsPerCycle = Math.max(
    1,
    Math.min(10, Math.floor(form.maxActionsPerCycle))
  );

  return {
    title: form.title.trim(),
    objective: form.objective.trim(),
    objectiveMode: form.objectiveMode,
    autonomy: form.autonomy,
    accessLevel:
      form.autonomy === "autopilot" && form.accessLevel === "full"
        ? ("full" as const)
        : ("ask" as const),
    nonGoals,
    successMetrics:
      form.objectiveMode === "adaptive"
        ? []
        : [
            {
              id: "primary-outcome",
              label: form.metricLabel.trim(),
              target: form.metricTarget,
              unit: form.metricUnit.trim(),
              // A revenue target cannot settle on an artifact the mission
              // produced itself; it has to come from an external record.
              verification:
                form.objectiveMode === "revenue"
                  ? ("external_record" as const)
                  : ("artifact" as const),
            },
          ],
    knowledgeScope: {
      access: form.knowledgeAccess,
      projectIds: uniqueStrings(form.selectedProjectIds),
      memoryIds: uniqueStrings(form.selectedMemoryIds),
      sourceIds: [],
      localFolderIds: [],
    },
    skillScope: {
      access: form.skillAccess,
      profileSkills: uniqueStrings(form.selectedProfileSkills),
      procedureSkillIds: [],
    },
    capabilityScope: {
      toolAccess: form.toolAccess,
      mcpAccess: form.mcpAccess,
      browserAccess: form.browserAccess,
      abilityIds: selectedAbilityIds,
      toolNames: selectedToolNames(selectedAbilityIds),
      mcpServerIds: selectedMcpServerIds,
      browserDomains:
        form.browserAccess === "allowlist" ? browserDomains : [],
      localFolderIds: [],
    },
    // Autopilot changes when the mission runs, not what it may do unasked: both
    // modes read and draft on their own, need an exact approval for anything
    // that writes, publishes, or spends, and never run the denied three. Full
    // access is the owner's explicit choice to move that line: routine writes
    // run on their own, and only the critical things ask.
    actionPolicy:
      form.autonomy === "autopilot" && form.accessLevel === "full"
        ? {
            autoAllow: ["read", "draft", "write"] as const,
            requireApproval: ["publish", "financial", "destructive", "admin"] as const,
            deny: ["credential"] as const,
          }
        : {
            autoAllow: ["read", "draft"] as const,
            requireApproval: ["write", "publish", "financial"] as const,
            deny: ["destructive", "credential", "admin"] as const,
          },
    budget: {
      modelCostLimitCents: Math.max(
        0,
        Math.round(form.modelBudgetDollars * 100)
      ),
      maxCycles,
      maxTotalActions: Math.min(100_000, maxCycles * maxActionsPerCycle),
      maxActionsPerCycle,
      maxRuntimeMinutes: Math.max(
        1,
        Math.min(525_600, Math.floor(form.maxRuntimeMinutes))
      ),
      externalSpendLimitCents: Math.max(
        0,
        Math.round(form.externalSpendBudgetDollars * 100)
      ),
    },
    schedule: {
      mode: form.scheduleMode,
      intervalMinutes:
        form.scheduleMode === "interval" ? form.intervalMinutes : null,
      timezone: form.timezone,
    },
    stopConditions: {
      deadlineAt: toDeadlineIso(form.deadlineAt),
      maxConsecutiveFailures: Math.max(
        1,
        Math.min(20, Math.floor(form.maxConsecutiveFailures))
      ),
      maxNoProgressCycles: Math.max(
        1,
        Math.min(20, Math.floor(form.maxNoProgressCycles))
      ),
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function parseMissionListPayload(value: unknown): WorkMission[] {
  if (!isRecord(value) || !Array.isArray(value.missions)) return [];

  return value.missions.flatMap((candidate) => {
    if (!isRecord(candidate) || typeof candidate.id !== "string") return [];
    try {
      return [normalizeWorkMissionDocument(candidate.id, candidate)];
    } catch {
      return [];
    }
  });
}

export function parseMissionPlanListPayload(value: unknown): WorkMissionPlan[] {
  if (!isRecord(value) || !Array.isArray(value.plans)) return [];

  return value.plans.flatMap((candidate) => {
    if (!isRecord(candidate) || typeof candidate.id !== "string") return [];
    try {
      return [normalizePersistedMissionPlan(candidate.id, candidate)];
    } catch {
      return [];
    }
  });
}

export function parseMissionMutationPayload(value: unknown): {
  mission: WorkMission;
  plan: WorkMissionPlan | null;
} | null {
  if (!isRecord(value)) return null;
  const [mission] = parseMissionListPayload({ missions: [value.mission] });
  if (!mission) return null;
  const [plan] = parseMissionPlanListPayload({ plans: [value.plan] });
  return { mission, plan: plan ?? null };
}

export function parseMissionCycleListPayload(value: unknown): WorkMissionCycle[] {
  if (!isRecord(value) || !Array.isArray(value.cycles)) return [];
  return value.cycles.flatMap((candidate) => {
    if (!isRecord(candidate) || typeof candidate.id !== "string") return [];
    try {
      return [normalizeMissionCycle(candidate.id, candidate)];
    } catch {
      return [];
    }
  });
}

export function parseMissionActionRequestListPayload(
  value: unknown
): WorkActionRequest[] {
  if (!isRecord(value) || !Array.isArray(value.actionRequests)) return [];

  return value.actionRequests.flatMap((candidate) => {
    if (!isRecord(candidate) || typeof candidate.id !== "string") return [];
    try {
      return [normalizeMissionActionRequest(candidate.id, candidate)];
    } catch {
      return [];
    }
  });
}
