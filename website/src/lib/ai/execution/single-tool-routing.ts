import { safeValidateTypes, type Tool } from "@ai-sdk/provider-utils";

import {
  buildCapabilityToolCandidates,
  resolveCapabilityTools,
} from "@/lib/ai/capability-router";

/**
 * Picks the tool a single-step request runs directly, outside the model's
 * tool loop.
 *
 * Routing is limited to the intent category's hint tools. The classifier
 * shapes `parameters` for the first hint, and a direct `execute` call skips
 * the AI SDK's approval handling, so letting the router pick any registry
 * tool (including MCP and connector tools) ran unrelated tools with the wrong
 * input and bypassed approval. A routed alternative is used only when the
 * parameters are valid input for it; otherwise the first hint runs, as before.
 */
export async function selectSingleStepTool(params: {
  goal: string;
  toolHints: readonly string[];
  registry: Record<string, unknown>;
  parameters: unknown;
}): Promise<string | null> {
  const defaultToolName = params.toolHints[0] ?? null;
  const hintNames = new Set(params.toolHints);
  const candidates = buildCapabilityToolCandidates(params.registry).filter((candidate) =>
    hintNames.has(candidate.name)
  );
  if (candidates.length === 0) {
    return defaultToolName;
  }

  const routing = resolveCapabilityTools({ taskText: params.goal, candidates });
  const routedToolName =
    routing.selections.find((selection) => selection.selectedTool)?.selectedTool?.candidate
      .name ?? null;
  if (!routedToolName || routedToolName === defaultToolName) {
    return defaultToolName;
  }

  const routedTool = params.registry[routedToolName] as Partial<Tool> | undefined;
  if (!routedTool?.inputSchema) {
    return defaultToolName;
  }

  const validation = await safeValidateTypes({
    value: params.parameters,
    schema: routedTool.inputSchema,
  });
  return validation.success ? routedToolName : defaultToolName;
}

/** Tools marked `needsApproval` rely on the SDK loop, which a direct execute skips. */
export function toolDeclaresApproval(tool: unknown): boolean {
  const needsApproval = (tool as { needsApproval?: unknown } | null)?.needsApproval;
  return needsApproval === true || typeof needsApproval === "function";
}
