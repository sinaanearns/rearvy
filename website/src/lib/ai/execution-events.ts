/**
 * One event vocabulary for "what is Rearvy doing right now", whatever ran the
 * tool. It is derived from the AI SDK tool parts a reply already carries, so
 * there is no second source of truth: the timeline, Maria's live activity
 * island and the audit view can all read the same events.
 */
export type ExecutionEvent =
  | { type: "tool_called"; callId: string; toolName: string; label: string }
  | { type: "approval_required"; callId: string; toolName: string; label: string; approvalId: string | null }
  | { type: "completed"; callId: string; toolName: string; label: string }
  | { type: "failed"; callId: string; toolName: string; label: string; message: string };

export type ExecutionPart = {
  type: string;
  state?: string;
  toolName?: string;
  toolCallId?: string;
  output?: unknown;
  errorText?: string;
  approval?: { id?: string; approved?: boolean } | null;
};

const MAX_MESSAGE = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** "searchWeb" -> "Search web". Deterministic and safe to show. */
export function toolLabel(toolName: string): string {
  const words = toolName
    .replace(/[^A-Za-z0-9]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  if (!words) return "Working";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function toolNameOf(part: ExecutionPart): string {
  if (part.type === "dynamic-tool") return typeof part.toolName === "string" ? part.toolName : "";
  return part.type.startsWith("tool-") ? part.type.slice("tool-".length) : "";
}

function clip(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!clean) return fallback;
  return clean.length > MAX_MESSAGE ? `${clean.slice(0, MAX_MESSAGE - 1)}…` : clean;
}

/** Events for every tool call in a reply, in the order the tools were called. */
export function executionEventsFromParts(parts: readonly ExecutionPart[]): ExecutionEvent[] {
  const events: ExecutionEvent[] = [];
  parts.forEach((part, index) => {
    if (!isRecord(part) || typeof part.type !== "string") return;
    const toolName = toolNameOf(part);
    if (!toolName) return;
    const callId = typeof part.toolCallId === "string" && part.toolCallId ? part.toolCallId : `${toolName}-${index}`;
    const label = toolLabel(toolName);
    const state = part.state ?? "";
    const output = isRecord(part.output) ? part.output : null;

    if (state === "approval-requested") {
      const id = part.approval?.id;
      events.push({ type: "approval_required", callId, toolName, label, approvalId: typeof id === "string" && id ? id : null });
    } else if (state === "output-error") {
      events.push({ type: "failed", callId, toolName, label, message: clip(part.errorText, "The step did not finish.") });
    } else if (state === "output-denied" || (state === "approval-responded" && part.approval?.approved === false)) {
      events.push({ type: "failed", callId, toolName, label, message: "You declined this step." });
    } else if (state === "output-available") {
      if (output && output.ok === false) {
        events.push({ type: "failed", callId, toolName, label, message: clip(output.error ?? output.message, "The step did not finish.") });
      } else {
        events.push({ type: "completed", callId, toolName, label });
      }
    } else {
      // input-streaming, input-available, approval-responded (approved): still running.
      events.push({ type: "tool_called", callId, toolName, label });
    }
  });
  return events;
}
