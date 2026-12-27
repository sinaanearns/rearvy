import type { UIMessage } from "ai";
import { isApprovalFreeAction } from "@/lib/ai/desktop-launch-intent";

/**
 * The desktop workflows a chat turn planned, ready to hand to the desktop app. Used by the main chat window and
 * by Maria's notch, so both start exactly the same workflows. A workflow made only of steps that need no approval
 * (a screenshot, opening an app, using the mouse and keyboard) is marked as not needing approval.
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function isDesktopWorkflow(value: unknown): value is DesktopWorkflow {
  const workflow = asRecord(value);
  return Boolean(
    workflow &&
      typeof workflow.id === "string" &&
      typeof workflow.name === "string" &&
      typeof workflow.source === "string" &&
      typeof workflow.requiresApproval === "boolean" &&
      Array.isArray(workflow.steps),
  );
}

export function isScreenshotOnlyDesktopWorkflow(workflow: DesktopWorkflow) {
  return (
    workflow.source === "chat-tool" &&
    workflow.steps.length === 1 &&
    asRecord(workflow.steps[0]?.action)?.type === "screenshot"
  );
}

function isApprovalFreeDesktopWorkflow(workflow: DesktopWorkflow) {
  return (
    workflow.source === "chat-tool" &&
    workflow.steps.length > 0 &&
    workflow.steps.every((step) => isApprovalFreeAction(asRecord(step)?.action as { type?: string } | undefined))
  );
}

export function normalizeDesktopWorkflowForHandoff(workflow: DesktopWorkflow) {
  return isScreenshotOnlyDesktopWorkflow(workflow) || isApprovalFreeDesktopWorkflow(workflow)
    ? { ...workflow, requiresApproval: false }
    : workflow;
}

function getDesktopWorkflowFromPart(part: UIMessage["parts"][number]) {
  const record = asRecord(part);
  if (!record || typeof record.type !== "string") return null;
  const toolName =
    typeof record.toolName === "string"
      ? record.toolName
      : record.type.startsWith("tool-")
        ? record.type.replace("tool-", "")
        : null;
  if (toolName !== "planWorkflow" && toolName !== "executeWorkflow") return null;
  const output = asRecord(record.output) ?? asRecord(record.result);
  if (!output) return null;
  return isDesktopWorkflow(output.workflow) ? normalizeDesktopWorkflowForHandoff(output.workflow) : null;
}

export function getDesktopWorkflowHandoffs(messages: ReadonlyArray<{ parts?: UIMessage["parts"] }>) {
  const workflows: DesktopWorkflow[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    for (const part of message.parts ?? []) {
      const workflow = getDesktopWorkflowFromPart(part);
      if (!workflow || seen.has(workflow.id)) continue;
      seen.add(workflow.id);
      workflows.push(workflow);
    }
  }
  return workflows;
}
