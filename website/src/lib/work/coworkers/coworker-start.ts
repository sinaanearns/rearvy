import type { Coworker } from "./coworker-model";
import { toolNamesForAbilities } from "./coworker-persona";

/** How a worker should take on a request. */
export type CoworkerStartMode =
  /** Keeps working on its own until the owner stops it. */
  | "continuous"
  /** Wakes on a fixed cadence. */
  | "interval"
  /** Runs once when asked to. */
  | "manual";

export type CoworkerStartRequest = {
  instruction: string;
  /** What the owner actually typed, when `instruction` has been extended. */
  titleSource?: string;
  /** `full` lets routine work run without asking; only critical actions ask. */
  accessLevel?: "ask" | "full";
  mode: CoworkerStartMode;
  timezone: string;
  intervalMinutes?: number;
  /** Model spend ceiling in cents. Zero means no ceiling. */
  modelCostLimitCents: number;
  /** External spend ceiling in cents. Zero means the worker never spends. */
  externalSpendLimitCents: number;
};

const TITLE_MAX = 120;

function titleFromInstruction(instruction: string, workerName: string) {
  const firstLine = instruction.split(/\r?\n/, 1)[0]?.replace(/\s+/g, " ").trim() ?? "";
  const title = firstLine.slice(0, TITLE_MAX);
  return title.length >= 3 ? title : `${workerName}: new task`.slice(0, TITLE_MAX);
}

/**
 * Turns "do this" into a mission contract, scoped by what the worker may use.
 *
 * The contract is the same shape a person fills in on the task form, so it goes
 * through the same validation and the same entitlement and capacity gates. The
 * action policy is the platform floor spelled out: reads and drafts run on
 * their own, writes, publishing and spending wait for the owner's exact
 * approval, and destructive, credential and admin actions are denied.
 */
export function buildCoworkerMissionInput(
  coworker: Pick<Coworker, "name" | "ability_ids">,
  request: CoworkerStartRequest
) {
  const objective = request.instruction.trim();
  const allAbilities = coworker.ability_ids === null;
  const abilityIds = coworker.ability_ids ?? [];
  const continuous = request.mode === "continuous";
  const full = request.accessLevel === "full" && request.mode !== "manual";

  return {
    title: titleFromInstruction(request.titleSource ?? objective, coworker.name),
    objective,
    objectiveMode: "adaptive" as const,
    // Continuous and interval work runs between check-ins; a one-off run is
    // supervised so the owner reads its plan first.
    autonomy: request.mode === "manual" ? ("supervised" as const) : ("autopilot" as const),
    accessLevel: full ? ("full" as const) : ("ask" as const),
    nonGoals: [] as string[],
    successMetrics: [] as never[],
    knowledgeScope: { access: "all_available" as const },
    skillScope: { access: "all_available" as const },
    capabilityScope: {
      toolAccess: allAbilities ? ("all_available" as const) : ("selected" as const),
      mcpAccess: allAbilities || abilityIds.includes("mcp-extensions")
        ? ("all_connected" as const)
        : ("selected" as const),
      browserAccess: "public_web" as const,
      abilityIds,
      toolNames: allAbilities ? [] : toolNamesForAbilities(abilityIds),
      mcpServerIds: [] as string[],
      browserDomains: [] as string[],
      localFolderIds: [] as string[],
    },
    // Under full access the policy is derived from the level (see
    // `normalizeActionPolicy`), so it is not spelled out here.
    ...(full
      ? {}
      : {
          actionPolicy: {
            autoAllow: ["read", "draft"] as const,
            requireApproval: ["write", "publish", "financial"] as const,
            deny: ["destructive", "credential", "admin"] as const,
          },
        }),
    budget: {
      modelCostLimitCents: Math.max(0, Math.floor(request.modelCostLimitCents)),
      maxCycles: continuous ? 10_000 : 100,
      maxTotalActions: continuous ? 100_000 : 300,
      // A worker that acts on its own gets room to finish a thought each cycle.
      maxActionsPerCycle: full ? 6 : 3,
      maxRuntimeMinutes: continuous ? 525_600 : 1_440,
      externalSpendLimitCents: Math.max(0, Math.floor(request.externalSpendLimitCents)),
    },
    schedule:
      request.mode === "continuous"
        ? { mode: "continuous" as const, timezone: request.timezone }
        : request.mode === "interval"
          ? {
              mode: "interval" as const,
              intervalMinutes: Math.max(15, Math.floor(request.intervalMinutes ?? 60)),
              timezone: request.timezone,
            }
          : { mode: "manual" as const, timezone: request.timezone },
    stopConditions: {
      deadlineAt: null,
      maxConsecutiveFailures: 3,
      maxNoProgressCycles: 3,
    },
  };
}
