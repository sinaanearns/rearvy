import type { OrchestratorStep } from "@/lib/ai/planner/types";

const MAX_DEPENDENCY_CONTEXT_CHARS = 12_000;
const MAX_RESULT_CHARS = 8_000;

function stringifyResult(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  try {
    const serialized = JSON.stringify(value, null, 2);
    return typeof serialized === "string" ? serialized : String(value);
  } catch {
    return String(value);
  }
}

function truncate(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }

  return `${value.slice(0, Math.max(0, maxChars - 64))}\n...[evidence truncated by Rearvy]`;
}

/**
 * Builds the evidence block for a reasoning step from only its declared
 * dependencies. This keeps unrelated step output out of the model context and
 * bounds the size of a plan run when a tool returns a large document.
 */
export function buildDependencyEvidence(
  step: Pick<OrchestratorStep, "dependencies">,
  resultsByStepId: ReadonlyMap<string, unknown>
): string | null {
  const sections = step.dependencies
    .map((dependencyId) => {
      if (!resultsByStepId.has(dependencyId)) {
        return null;
      }

      const result = truncate(
        stringifyResult(resultsByStepId.get(dependencyId)),
        MAX_RESULT_CHARS
      );
      return `### ${dependencyId}\n${result}`;
    })
    .filter((section): section is string => Boolean(section));

  if (sections.length === 0) {
    return null;
  }

  return truncate(sections.join("\n\n"), MAX_DEPENDENCY_CONTEXT_CHARS);
}

export function buildReasoningPrompt(
  step: Pick<OrchestratorStep, "description" | "input" | "dependencies">,
  resultsByStepId: ReadonlyMap<string, unknown>
): string {
  const basePrompt =
    typeof step.input.prompt === "string" && step.input.prompt.trim()
      ? step.input.prompt.trim()
      : step.description;
  const evidence = buildDependencyEvidence(step, resultsByStepId);

  if (!evidence) {
    return basePrompt;
  }

  return `${basePrompt}\n\nEvidence from completed dependent steps:\n${evidence}\n\nUse this evidence as the source of truth. For public research, preserve and cite the URLs present in the evidence. Mark missing or conflicting evidence instead of inventing details.`;
}
