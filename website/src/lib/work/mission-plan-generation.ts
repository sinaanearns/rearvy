import "server-only";

import { safeValidateTypes } from "@ai-sdk/provider-utils";
import type { WorkMission } from "@/lib/firebase/schema";
import type { MissionContext } from "./mission-context";
import { normalizeMissionPlanProposal, type WorkMissionPlan } from "./mission-plan";
import type { MissionToolEnvironment } from "./mission-tool-catalog";
import { WorkMissionValidationError } from "./missions";

type GeneratedPlan = {
  object: unknown;
  modelRoute: { providerId?: string | null; providerModel?: string | null };
};
type PlanningToolEnvironment = Pick<MissionToolEnvironment, "catalog" | "nativeTools">;

/** Validate against the same executable schemas as the runtime, without executing tools. */
async function validateNativeInputs(plan: WorkMissionPlan, environment: PlanningToolEnvironment) {
  for (const action of plan.actions) {
    if (!action.tool_name) continue;
    const nativeTool = environment.nativeTools[action.tool_name];
    if (!nativeTool) {
      throw new WorkMissionValidationError(`Plan action '${action.id}' selects an unavailable tool.`);
    }
    const validation = await safeValidateTypes({
      value: action.parameters,
      schema: nativeTool.inputSchema,
    });
    if (!validation.success) {
      const descriptor = environment.catalog.find((entry) => entry.toolName === action.tool_name);
      const required = descriptor?.inputSchema.required;
      const fields = Array.isArray(required)
        ? required.filter((field): field is string => typeof field === "string").join(", ")
        : "";
      // Never put TypeValidationError.message in a prompt: it includes the input values.
      throw new WorkMissionValidationError(
        `Plan action '${action.id}' has invalid inputs for '${action.tool_name}'. Match its inputSchema.${fields ? ` Required inputs: ${fields}.` : ""}`
      );
    }
  }
}

/** One correction attempt; rejected proposals are never saved or executed. */
export async function generateValidatedMissionPlan(
  mission: WorkMission,
  context: MissionContext,
  environment: PlanningToolEnvironment,
  options: {
    planId: string;
    now?: string;
    generate: (correction: string | null) => Promise<GeneratedPlan>;
  }
): Promise<WorkMissionPlan> {
  let correction: string | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // Provider/network failures are handled by the existing provider router, not retried here.
    const result = await options.generate(correction);
    try {
      const plan = normalizeMissionPlanProposal(mission, context, result.object, {
        planId: options.planId,
        now: options.now,
        modelRoute: result.modelRoute,
        toolCatalog: environment.catalog,
      });
      await validateNativeInputs(plan, environment);
      return plan;
    } catch (error) {
      if (!(error instanceof WorkMissionValidationError) || attempt === 1) throw error;
      correction = error.message;
    }
  }
  throw new WorkMissionValidationError("The generated mission plan is invalid.");
}
