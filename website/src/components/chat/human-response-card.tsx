"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import Image from "next/image";
import { controlComputerTask, getComputerTaskState } from "@/lib/computer-use/client";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  CircleHelp,
  Loader2,
  Paperclip,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_CHAT_ATTACHMENTS_PER_MESSAGE,
  MAX_CHAT_ATTACHMENT_SIZE_BYTES,
  formatChatAttachmentSize,
} from "@/lib/chat/attachments";
import { selectChatAttachmentFiles } from "@/lib/chat/attachment-intake";
import {
  ASK_USER_TOOL_NAME,
  buildAskUserChoiceResponse,
  buildAskUserResponse,
  readAskUserChoices,
  type AskUserAttachmentMetadata,
  type AskUserChoice,
  type AskUserResponse,
} from "@/lib/chat/ask-user-question";
import { cn } from "@/lib/utils";
import { isSafeGeneratedMediaMimeType } from "@/lib/chat/generated-media-url";
import { normalizeScreenshotDataUrl } from "@/lib/chat/screenshot-data-url";
import { isConnectorToolName } from "@/lib/rearvy-connectors/connector-tool-names";
import { ServiceApprovalCost } from "@/components/services/service-approval-cost";

type ToolOutputHandler = (params: {
  tool: string;
  toolCallId: string;
  output: unknown;
}) => void | PromiseLike<void>;

type ToolApprovalResponseHandler = (params: {
  id: string;
  approved: boolean;
  reason?: string;
}) => void | PromiseLike<void>;

type HumanResponseCardProps = {
  toolCallId?: string;
  state: string;
  input?: unknown;
  output?: unknown;
  /** A later message exists, so this question can no longer be answered. */
  superseded?: boolean;
  onToolOutput?: ToolOutputHandler;
};

type ToolApprovalCardProps = {
  toolName: string;
  state: string;
  toolCallId?: string;
  input?: unknown;
  approval?: unknown;
  onToolApprovalResponse?: ToolApprovalResponseHandler;
};

type DesktopWorkflowInlineApprovalCardProps = {
  output: Record<string, unknown>;
};

type PendingAttachment = {
  id: string;
  file: File;
};

type AutomationBridge = {
  approveWorkflow?: (workflowId: string) => Promise<unknown>;
  rejectWorkflow?: (workflowId: string, reason?: string) => Promise<unknown>;
  getState?: () => Promise<unknown>;
  onStateChange?: (callback: (state: unknown) => void) => () => void;
};

type DesktopWorkflowLiveLog = {
  stepId?: string;
  stepName?: string;
  action?: string;
  status?: string;
  errorMessage?: string;
  result?: unknown;
};

type DesktopWorkflowLiveState = {
  source?: string;
  approval?: { id: string; reason: string; requestedAt: string } | null;
  workflowId?: string | null;
  sessionId?: string | null;
  state?: string;
  requiresApproval?: boolean;
  error?: string | null;
  stopReason?: string | null;
  logs?: DesktopWorkflowLiveLog[];
  screenshotDataUrl?: string | null;
};

type DesktopWorkflowStepPreview = {
  id: string;
  name: string;
  action: string;
  detail?: string;
};

type DesktopWorkflowEvidenceItem = {
  id: string;
  title: string;
  body: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return "";
}

function truncateText(value: string, limit = 180) {
  const normalized = value.trim().replace(/\s+/g, " ");
  return normalized.length > limit
    ? `${normalized.slice(0, limit - 3)}...`
    : normalized;
}

function formatWorkflowEvidenceResult(result: unknown) {
  if (typeof result === "string") {
    return result.trim();
  }

  const record = asRecord(result);
  if (record) {
    const stdout = firstString(record.stdout);
    const stderr = firstString(record.stderr);
    const exitCode =
      typeof record.exitCode === "number" ? `exit ${record.exitCode}` : "";
    const parts = [exitCode, stdout, stderr ? `stderr: ${stderr}` : ""].filter(Boolean);
    if (parts.length > 0) {
      return parts.join("\n");
    }
  }

  if (result == null) {
    return "";
  }

  try {
    return JSON.stringify(result, null, 2);
  } catch {
    return String(result);
  }
}

function getWorkflowEvidenceItems(state: DesktopWorkflowLiveState | null) {
  const logs = Array.isArray(state?.logs) ? state.logs : [];
  return logs
    .filter((log) => log.status === "completed" && log.result != null)
    .map((log, index): DesktopWorkflowEvidenceItem | null => {
      const body = formatWorkflowEvidenceResult(log.result);
      if (!body) {
        return null;
      }

      return {
        id: `${log.stepId || "step"}_${index}`,
        title: firstString(log.stepName, log.action) || `Step ${index + 1}`,
        body: truncateText(body, 900),
      };
    })
    .filter((item): item is DesktopWorkflowEvidenceItem => Boolean(item))
    .slice(-3);
}

function summarizeValue(value: unknown) {
  if (typeof value === "string") {
    return truncateText(value);
  }

  const record = asRecord(value);
  if (!record) {
    return "";
  }

  return truncateText(
    firstString(
      record.prompt,
      record.context,
      record.requestedAction,
      record.description,
      record.message,
      record.task,
      record.name
    )
  );
}

function getAskUserInput(input: unknown) {
  const record = asRecord(input) ?? {};
  const choices = readAskUserChoices(record.choices);
  return {
    kind: firstString(record.kind) || "clarification",
    title: firstString(record.title) || "Question",
    prompt: firstString(record.prompt, record.question, record.message),
    placeholder:
      firstString(record.placeholder) ||
      (choices.length > 0 ? "Or write your own response" : "Type your reply..."),
    context: firstString(record.context),
    purpose: firstString(record.purpose),
    requestedAction: firstString(record.requestedAction),
    allowSkip: record.allowSkip !== false,
    sensitive: record.sensitive === true,
    choices,
  };
}

function isEditableTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "INPUT" ||
      target.tagName === "SELECT")
  );
}

function getReplyDisplay(choices: AskUserChoice[], output: Record<string, unknown> | null) {
  const choiceId = firstString(output?.choice);
  const choiceLabel = choiceId
    ? choices.find((choice) => choice.id === choiceId)?.label ?? ""
    : "";
  const answer = firstString(output?.answer);

  return {
    reply: choiceLabel || answer || choiceId,
    note: choiceLabel && answer !== choiceLabel ? answer : "",
  };
}

function getAutomationBridge(): AutomationBridge | null {
  if (typeof window === "undefined") {
    return null;
  }

  return (
    window as Window & {
      electron?: { automation?: AutomationBridge };
    }
  ).electron?.automation ?? null;
}

function getOutputStatus(output: unknown) {
  const record = asRecord(output);
  if (!record) {
    return null;
  }

  const status = firstString(record.status);
  if (status === "answered" || status === "skipped" || status === "rejected") {
    return status;
  }

  return null;
}

function isPendingState(state: string) {
  return (
    state === "input-available" ||
    state === "input-streaming" ||
    state === "approval-requested"
  );
}

function buildAttachmentMetadata(
  files: PendingAttachment[]
): AskUserAttachmentMetadata[] {
  return files.map(({ file }) => ({
    name: file.name || "attachment",
    contentType: file.type || "application/octet-stream",
    size: file.size,
    kind: isSafeGeneratedMediaMimeType(file.type, "image") ? "image" : "file",
  }));
}

function resultFailed(result: unknown) {
  const record = asRecord(result);
  return Boolean(record?.success === false || record?.ok === false);
}

function getResultError(result: unknown, fallback: string) {
  const record = asRecord(result);
  return firstString(record?.error, record?.reason, record?.message) || fallback;
}

function getWorkflowRecord(output: Record<string, unknown>) {
  return asRecord(output.workflow);
}

function isScreenshotOnlyWorkflow(workflow: Record<string, unknown> | null) {
  const steps = Array.isArray(workflow?.steps) ? workflow.steps : [];
  if (steps.length !== 1) {
    return false;
  }

  const step = asRecord(steps[0]);
  const action = asRecord(step?.action);
  return firstString(workflow?.source) === "chat-tool" && action?.type === "screenshot";
}

function getWorkflowId(output: Record<string, unknown>) {
  return firstString(output.workflowId, getWorkflowRecord(output)?.id);
}

function asDesktopWorkflowLiveState(value: unknown): DesktopWorkflowLiveState | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }

  return record as DesktopWorkflowLiveState;
}

function getLiveWorkflowId(state: DesktopWorkflowLiveState | null) {
  return firstString(state?.workflowId, state?.sessionId);
}

function getWorkflowFailedMessage(state: DesktopWorkflowLiveState | null) {
  if (!state) {
    return "";
  }

  const failedLog = [...(state.logs ?? [])]
    .reverse()
    .find((log) => log.status === "failed" && firstString(log.errorMessage));

  return firstString(state.stopReason, state.error, failedLog?.errorMessage);
}

function getWorkflowScreenshotDataUrl(state: DesktopWorkflowLiveState | null) {
  return normalizeScreenshotDataUrl(state?.screenshotDataUrl) ?? "";
}

function firstNumber(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) {
      return Math.round(value);
    }
  }

  return null;
}

function formatPoint(x: unknown, y: unknown) {
  const nextX = firstNumber(x);
  const nextY = firstNumber(y);
  return nextX !== null && nextY !== null ? `${nextX},${nextY}` : "";
}

function formatWorkflowActionDetail(action: Record<string, unknown> | null) {
  if (!action) {
    return "";
  }

  const actionType = firstString(action.type);
  const point = formatPoint(action.x, action.y);
  const dragFrom = formatPoint(action.fromX, action.fromY);
  const dragTo = formatPoint(action.toX ?? action.x, action.toY ?? action.y);

  if (actionType === "click") {
    const button = firstString(action.button) || "left";
    return [
      point ? `at ${point}` : "",
      button !== "left" ? button : "",
      action.double === true ? "double" : "",
    ].filter(Boolean).join(" ");
  }

  if (actionType === "clickElement") {
    const label = truncateText(firstString(action.text, action.label, action.target) || "element", 80);
    const controlType = firstString(action.controlType);
    const button = firstString(action.button) || "left";
    return [
      `"${label}"`,
      controlType ? `(${controlType})` : "",
      button !== "left" ? button : "",
      action.double === true ? "double" : "",
    ].filter(Boolean).join(" ");
  }

  if (actionType === "moveMouse") {
    return point ? `to ${point}` : "";
  }

  if (actionType === "dragMouse") {
    return [
      dragFrom ? `from ${dragFrom}` : "",
      dragTo ? `to ${dragTo}` : "",
      firstString(action.button) ? `(${firstString(action.button)})` : "",
    ].filter(Boolean).join(" ");
  }

  if (actionType === "mouseDown" || actionType === "mouseUp") {
    return firstString(action.button) || "left";
  }

  if (actionType === "scroll") {
    return [
      firstString(action.direction) || "down",
      firstNumber(action.amount) ?? "",
    ].filter((item) => item !== "").join(" ");
  }

  if (actionType === "setClipboard") {
    return truncateText(firstString(action.text) || "text", 80);
  }

  if (actionType === "getClipboard") {
    return "read clipboard";
  }

  if (actionType === "type") {
    return truncateText(firstString(action.text) || "text", 80);
  }

  if (actionType === "closeWindow") {
    return action.force === true ? "force close" : "close";
  }

  if (actionType === "focusWindow") {
    return firstString(action.windowTitle, action.title, action.name, action.target);
  }

  if (actionType === "listWindows") {
    return "open windows";
  }

  if (actionType === "readVisibleText") {
    const limit = firstString(action.maxTextItems, action.maxElements, action.maxItems);
    return ["visible text", limit ? `limit ${limit}` : ""].filter(Boolean).join(" ");
  }

  if (actionType === "getElementState") {
    const target = firstString(action.text, action.label, action.name, action.target);
    const type = firstString(action.controlType, action.role, action.kind);
    return [target || "element", type ? `(${type})` : ""].filter(Boolean).join(" ");
  }

  if (actionType === "getElementValue") {
    const target = firstString(action.text, action.label, action.name, action.target);
    const type = firstString(action.controlType, action.role, action.kind);
    return [target || "field", type ? `(${type})` : ""].filter(Boolean).join(" ");
  }

  if (actionType === "invokeElement") {
    const target = firstString(action.text, action.label, action.name, action.target);
    const type = firstString(action.controlType, action.role, action.kind);
    return [target || "element", type ? `(${type})` : ""].filter(Boolean).join(" ");
  }

  if (actionType === "listUiElements") {
    const filter = firstString(action.controlType, action.role, action.kind);
    const limit = firstString(action.maxElements, action.maxItems, action.maxEntries);
    return ["visible UI elements", filter ? `(${filter})` : "", limit ? `limit ${limit}` : ""]
      .filter(Boolean)
      .join(" ");
  }

  if (actionType === "typeIntoElement") {
    const target = firstString(action.text, action.label, action.name, action.target);
    const value = firstString(action.value, action.textToType, action.input, action.content);
    return [target ? `${target}` : "field", value ? `(${value.length} chars)` : ""]
      .filter(Boolean)
      .join(" ");
  }

  if (actionType === "setElementValue") {
    const target = firstString(action.text, action.label, action.name, action.target);
    const value = firstString(action.value, action.textToSet, action.input, action.content);
    return [target ? `${target}` : "field", value ? `(${value.length} chars)` : ""]
      .filter(Boolean)
      .join(" ");
  }

  if (actionType === "selectOption") {
    const option = firstString(action.option, action.value, action.optionText, action.selection);
    const target = firstString(action.text, action.label, action.name, action.target);
    return [option ? `"${option}"` : "option", target ? `from ${target}` : ""]
      .filter(Boolean)
      .join(" ");
  }

  if (actionType === "setToggleState") {
    const target = firstString(action.text, action.label, action.name, action.target);
    const state = firstString(action.state, action.checked, action.value, action.mode);
    return [target || "toggle", state ? `-> ${state}` : ""].filter(Boolean).join(" ");
  }

  if (actionType === "waitForElement") {
    const target = firstString(action.text, action.label, action.name, action.target);
    const type = firstString(action.controlType, action.role, action.kind);
    return [target || "element", type ? `(${type})` : ""].filter(Boolean).join(" ");
  }

  if (actionType === "setWindowState") {
    const state = firstString(action.state, action.windowState, action.mode, action.targetState);
    const target = firstString(action.windowTitle, action.title, action.name, action.target);
    return [state, target].filter(Boolean).join(" ");
  }

  if (actionType === "copyPath" || actionType === "movePath") {
    const source = firstString(action.sourcePath, action.fromPath, action.path, action.filePath, action.directoryPath);
    const destination = firstString(action.destinationPath, action.toPath, action.target);
    const flags = [
      action.overwrite === true || action.force === true ? "overwrite" : "",
      action.reveal === true ||
      action.revealAfterCopy === true ||
      action.revealAfterMove === true
        ? "reveal"
        : "",
      action.open === true ||
      action.openAfterCopy === true ||
      action.openAfterMove === true
        ? "open"
        : "",
    ].filter(Boolean);

    return [
      source && destination
        ? `${source} -> ${destination}`
        : source || destination,
      flags.length ? `(${flags.join(", ")})` : "",
    ].filter(Boolean).join(" ");
  }

  if (actionType === "trashPath") {
    return firstString(
      action.path,
      action.filePath,
      action.directoryPath,
      action.target,
      action.sourcePath,
      action.fromPath
    );
  }

  if (actionType === "appendToFile") {
    const target = firstString(action.path, action.filePath, action.target);
    const content = firstString(action.content, action.text, action.append, action.value);
    const flags = [
      action.backup === false ? "no backup" : "",
      action.newline === false || action.appendNewline === false ? "raw" : "newline",
      action.reveal === true ||
      action.revealAfterAppend === true ||
      action.revealAfterWrite === true
        ? "reveal"
        : "",
      action.open === true ||
      action.openAfterAppend === true ||
      action.openAfterWrite === true
        ? "open"
        : "",
    ].filter(Boolean);

    return [
      target,
      content ? `+"${truncateText(content, 40)}"` : "",
      flags.length ? `(${flags.join(", ")})` : "",
    ].filter(Boolean).join(" ");
  }

  if (actionType === "replaceInFile") {
    const target = firstString(action.path, action.filePath, action.target);
    const search = firstString(action.search, action.find, action.oldText, action.fromText);
    const replacement = firstString(action.replacement, action.replaceWith, action.newText, action.toText);
    const flags = [
      action.backup === false ? "no backup" : "",
      action.all === true || action.replaceAll === true ? "all" : "",
      action.reveal === true ||
      action.revealAfterReplace === true ||
      action.revealAfterWrite === true
        ? "reveal"
        : "",
      action.open === true ||
      action.openAfterReplace === true ||
      action.openAfterWrite === true
        ? "open"
        : "",
    ].filter(Boolean);

    return [
      target,
      search ? `"${truncateText(search, 40)}" -> "${truncateText(replacement ?? "", 40)}"` : "",
      flags.length ? `(${flags.join(", ")})` : "",
    ].filter(Boolean).join(" ");
  }

  const primaryDetail = firstString(
    action.appPath,
    action.target,
    action.path,
    action.filePath,
    action.directoryPath,
    action.command,
    action.key,
    action.text
  );
  if (action.type !== "writeFile") {
    return primaryDetail;
  }

  const flags = [
    action.backup === false ? "no backup" : "",
    action.reveal === true || action.revealAfterWrite === true ? "reveal" : "",
    action.open === true || action.openAfterWrite === true ? "open" : "",
  ].filter(Boolean);

  return [primaryDetail, flags.length ? `(${flags.join(", ")})` : ""]
    .filter(Boolean)
    .join(" ");
}

function getWorkflowStepPreviews(workflow: Record<string, unknown> | null): DesktopWorkflowStepPreview[] {
  const steps = Array.isArray(workflow?.steps) ? workflow.steps : [];
  return steps
    .map((step, index): DesktopWorkflowStepPreview | null => {
      const record = asRecord(step);
      const action = asRecord(record?.action);
      const actionType = firstString(action?.type);
      const name = firstString(record?.name) || `Step ${index + 1}`;

      if (!record || !actionType) {
        return null;
      }

      return {
        id: firstString(record.id) || `${actionType}-${index}`,
        name,
        action: actionType,
        detail: formatWorkflowActionDetail(action),
      };
    })
    .filter((step): step is DesktopWorkflowStepPreview => Boolean(step));
}

function getWorkflowStatusCopy(status: string) {
  if (status === "pending-approval") {
    return "Approval needed";
  }

  if (status === "running") {
    return "Working on your desktop";
  }

  if (status === "completed") {
    return "Desktop action completed";
  }

  if (status === "failed") {
    return "Desktop action failed";
  }

  if (status === "rejected") {
    return "Desktop action declined";
  }

  if (status === "stopped") {
    return "Desktop action stopped";
  }

  return "";
}

export function isPendingDesktopWorkflowOutput(toolName: string, output: unknown) {
  if (toolName !== "planWorkflow" && toolName !== "executeWorkflow" && toolName !== "runComputerTask") {
    return false;
  }

  const record = asRecord(output);
  if (!record) {
    return false;
  }

  return (
    firstString(record.status) === "pending_approval" ||
    Boolean(record.workflow && getWorkflowId(record))
  );
}

export function HumanResponseCard({
  toolCallId,
  state,
  input,
  output,
  superseded = false,
  onToolOutput,
}: HumanResponseCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const promptId = useId();
  const [answer, setAnswer] = useState("");
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const ask = useMemo(() => getAskUserInput(input), [input]);
  const outputStatus = getOutputStatus(output);
  const pending = isPendingState(state) && !outputStatus;
  const outputRecord = asRecord(output);
  const isClipApproval = ask.purpose === "clip_video_approval";
  // The question is still streaming in; its options may be incomplete.
  const isQuestionReady = state !== "input-streaming";
  const canRespond =
    Boolean(toolCallId && onToolOutput) && isQuestionReady && !isSubmitting;
  const hasDraft = answer.trim().length > 0 || attachments.length > 0;
  const showReject = ask.kind === "approval" || ask.kind === "sensitive";

  const appendFiles = (files: File[]) => {
    if (files.length === 0) {
      return;
    }

    const { accepted, rejected } = selectChatAttachmentFiles(
      files,
      attachments.length
    );

    const oversized = rejected.find((item) => item.reason === "size");
    if (oversized) {
      toast.error(
        `${oversized.file.name || "Attachment"} is larger than ${formatChatAttachmentSize(MAX_CHAT_ATTACHMENT_SIZE_BYTES)}.`
      );
    }

    if (rejected.some((item) => item.reason === "limit")) {
      toast.error(`Attach up to ${MAX_CHAT_ATTACHMENTS_PER_MESSAGE} files.`);
    }

    const pendingAttachments = accepted.map((file) => ({
        id: `${file.name}-${file.lastModified}-${Math.random().toString(36).slice(2)}`,
        file,
    }));

    if (pendingAttachments.length > 0) {
      setAttachments((current) => [...current, ...pendingAttachments]);
    }
  };

  const submit = async (response: AskUserResponse) => {
    if (!toolCallId || !onToolOutput || !canRespond) {
      return;
    }

    setIsSubmitting(true);
    try {
      await onToolOutput({
        tool: ASK_USER_TOOL_NAME,
        toolCallId,
        output: response,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not send reply.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const chooseOption = (choice: AskUserChoice) =>
    void submit(
      buildAskUserChoiceResponse(choice, {
        note: answer,
        attachments: buildAttachmentMetadata(attachments),
      })
    );

  const sendAnswer = () => {
    if (!hasDraft) {
      return;
    }

    void submit(
      buildAskUserResponse({
        status: "answered",
        answer,
        attachments: buildAttachmentMetadata(attachments),
      })
    );
  };

  const skip = () => void submit(buildAskUserResponse({ status: "skipped" }));

  const reject = () =>
    void submit(
      buildAskUserResponse({
        status: "rejected",
        answer,
        attachments: buildAttachmentMetadata(attachments),
      })
    );

  const respondToClipApproval = (approved: boolean) =>
    void submit(
      buildAskUserResponse({
        status: approved ? "answered" : "rejected",
        choice: approved ? "clip" : "not_now",
      })
    );

  // Number keys pick an option and arrow keys move between options, as long
  // as the user is not typing in the reply field.
  const handleCardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const optionCount = ask.choices.length;
    if (
      optionCount === 0 ||
      isClipApproval ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      isEditableTarget(event.target)
    ) {
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const current = optionRefs.current.findIndex(
        (option) => option !== null && option === event.target
      );
      const next =
        current < 0
          ? step > 0
            ? 0
            : optionCount - 1
          : (current + step + optionCount) % optionCount;
      optionRefs.current[next]?.focus();
      return;
    }

    if (/^[1-9]$/.test(event.key)) {
      const choice = ask.choices[Number(event.key) - 1];
      if (choice) {
        event.preventDefault();
        chooseOption(choice);
      }
    }
  };

  const handleAnswerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      sendAnswer();
    }
  };

  if (pending && superseded) {
    return (
      <div className="w-full max-w-xl rounded-[8px] border border-border/70 bg-card/80 p-4 shadow-sm shadow-slate-950/[0.03]">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-muted text-muted-foreground">
            <CircleHelp className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-foreground">
              No reply recorded
            </div>
            {ask.prompt ? (
              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">
                {ask.prompt}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  if (!pending) {
    const { reply, note } = getReplyDisplay(ask.choices, outputRecord);

    return (
      <div className="w-full max-w-xl rounded-[8px] border border-border/70 bg-card/80 p-4 shadow-sm shadow-slate-950/[0.03]">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-emerald-500/10 text-emerald-600 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-foreground">
              {isClipApproval
                ? outputStatus === "answered"
                  ? "Approved"
                  : "Not started"
                : outputStatus === "skipped"
                  ? "Skipped"
                  : outputStatus === "rejected"
                    ? "Rejected"
                    : "Reply received"}
            </div>
            {isClipApproval ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {outputStatus === "answered"
                  ? "Rearvy will render the clips here in this chat."
                  : "No clip was started."}
              </p>
            ) : (
              <>
                {ask.prompt ? (
                  <p className="mt-1 line-clamp-2 break-words text-xs leading-5 text-muted-foreground">
                    {ask.prompt}
                  </p>
                ) : null}
                {reply ? (
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-foreground">
                    {reply}
                  </p>
                ) : outputStatus === "answered" ? (
                  <p className="mt-1 text-sm text-muted-foreground">
                    Rearvy continued with your response.
                  </p>
                ) : null}
                {note ? (
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">
                    {note}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-labelledby={ask.prompt ? promptId : undefined}
      aria-label={ask.prompt ? undefined : ask.title}
      onKeyDown={handleCardKeyDown}
      className="w-full max-w-xl overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm"
    >
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <span className="truncate text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {ask.title}
        </span>
        {ask.allowSkip ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={skip}
            disabled={!canRespond}
            aria-label="Skip question"
            className="h-7 w-7 rounded-full text-muted-foreground"
          >
            <X className="h-4 w-4" />
          </Button>
        ) : null}
      </div>

      <div className="space-y-4 px-5 pb-5 pt-2">
        {ask.prompt ? (
          <p
            id={promptId}
            className="whitespace-pre-wrap break-words text-[15px] leading-6 text-foreground"
          >
            {ask.prompt}
          </p>
        ) : null}
        {ask.context || ask.requestedAction ? (
          <p className="whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">
            {ask.context || ask.requestedAction}
          </p>
        ) : null}
        {ask.sensitive ? (
          <div className="flex items-start gap-2 rounded-[8px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-800 dark:text-amber-200">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>This reply may contain sensitive information.</span>
          </div>
        ) : null}

        {isClipApproval ? (
          <div
            role="group"
            aria-label="Clip this YouTube video"
            className="flex flex-wrap gap-2 border-t border-border/70 pt-3"
          >
            <Button
              type="button"
              size="sm"
              onClick={() => respondToClipApproval(true)}
              disabled={!canRespond}
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              Approve &amp; clip
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => respondToClipApproval(false)}
              disabled={!canRespond}
            >
              <X className="h-4 w-4" />
              Not now
            </Button>
          </div>
        ) : (
          <>
            {ask.choices.length > 0 ? (
              <div className="grid gap-2">
                {ask.choices.map((choice, index) => (
                  <button
                    key={choice.id}
                    ref={(element) => {
                      optionRefs.current[index] = element;
                    }}
                    type="button"
                    onClick={() => chooseOption(choice)}
                    disabled={!canRespond}
                    aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
                    className="group flex w-full min-w-0 items-center gap-3 rounded-xl border border-border/60 bg-background/40 px-4 py-3 text-left transition-colors hover:border-foreground/30 hover:bg-muted/50 focus-visible:border-foreground/40 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-60"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-foreground">
                        {choice.label}
                      </span>
                      {choice.description ? (
                        <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                          {choice.description}
                        </span>
                      ) : null}
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                  </button>
                ))}
              </div>
            ) : null}

            {attachments.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {attachments.map((attachment) => (
                  <div
                    key={attachment.id}
                    className="inline-flex max-w-full items-center gap-2 rounded-[8px] border border-border/70 bg-background/70 px-2.5 py-1.5 text-xs text-muted-foreground"
                  >
                    <Paperclip className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {attachment.file.name || "attachment"}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((current) =>
                          current.filter((item) => item.id !== attachment.id)
                        )
                      }
                      className="text-muted-foreground hover:text-foreground"
                      aria-label="Remove attachment"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="flex items-end gap-1 rounded-3xl border border-border/60 bg-background/60 py-1 pl-4 pr-1 focus-within:border-foreground/30">
              <div className="flex min-w-0 flex-1 items-center">
                <Textarea
                  value={answer}
                  onChange={(event) => setAnswer(event.target.value)}
                  onKeyDown={handleAnswerKeyDown}
                  placeholder={ask.placeholder}
                  aria-label="Your answer"
                  rows={1}
                  className="min-h-9 max-h-40 flex-1 resize-none rounded-none border-0 bg-transparent px-0 py-1.5 shadow-none focus-visible:ring-0 dark:bg-transparent"
                  disabled={!canRespond}
                />
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  tabIndex={-1}
                  className="sr-only"
                  onChange={(event) => {
                    appendFiles(Array.from(event.target.files ?? []));
                    event.target.value = "";
                  }}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={!canRespond}
                  aria-label="Attach files"
                  className="h-9 w-9 rounded-full text-muted-foreground"
                >
                  <Paperclip className="h-4 w-4" />
                </Button>
                {showReject ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={reject}
                    disabled={!canRespond}
                    className="h-9 rounded-full"
                  >
                    Reject
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="icon-sm"
                  onClick={sendAnswer}
                  disabled={!hasDraft || !canRespond}
                  aria-label="Send answer"
                  className="h-9 w-9 rounded-full"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function ToolApprovalCard({
  toolName,
  state,
  toolCallId,
  input,
  approval,
  onToolApprovalResponse,
}: ToolApprovalCardProps) {
  const [reason, setReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const approvalRecord = asRecord(approval);
  const approvalId = firstString(approvalRecord?.id);
  const approved = approvalRecord?.approved;
  const isResponded = state === "approval-responded" && typeof approved === "boolean";
  const prompt = summarizeValue(input) || `Allow ${toolName} to continue?`;

  const respond = async (nextApproved: boolean) => {
    if (!approvalId || !onToolApprovalResponse || isSubmitting) {
      return;
    }

    setIsSubmitting(true);
    try {
      await onToolApprovalResponse({
        id: approvalId,
        approved: nextApproved,
        reason: reason.trim() || undefined,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit approval.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w-full max-w-xl rounded-[8px] border border-amber-500/30 bg-amber-500/10 p-4 shadow-sm shadow-amber-950/[0.03]">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-amber-500/15 text-amber-700 dark:text-amber-200">
          <ShieldCheck className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-foreground">
            {isResponded
              ? approved
                ? "Approved"
                : "Rejected"
              : toolName === "runComputerTask" || toolName === "runBrowserTask"
                ? "Should I use the computer for this task?"
                : "Approval required"}
          </div>
          <p className="mt-1 break-words text-sm leading-6 text-muted-foreground">
            {prompt}
          </p>

          {toolCallId && isConnectorToolName(toolName) ? (
            <ServiceApprovalCost toolCallId={toolCallId} />
          ) : null}

          {!isResponded ? (
            <div className="mt-3 space-y-3">
              <Textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="Optional note..."
                className="min-h-16 resize-none rounded-[8px] bg-background/80"
                disabled={isSubmitting}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void respond(true)}
                  disabled={!approvalId || isSubmitting}
                  className="rounded-[8px]"
                >
                  {isSubmitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  Approve
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void respond(false)}
                  disabled={!approvalId || isSubmitting}
                  className="rounded-[8px]"
                >
                  <X className="h-4 w-4" />
                  Reject
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function DesktopWorkflowInlineApprovalCard({
  output,
}: DesktopWorkflowInlineApprovalCardProps) {
  const [status, setStatus] = useState<"idle" | "approving" | "rejecting" | "approved" | "rejected">("idle");
  const [error, setError] = useState("");
  const [liveState, setLiveState] = useState<DesktopWorkflowLiveState | null>(null);
  const workflow = getWorkflowRecord(output);
  const workflowId = getWorkflowId(output);
  const isComputerTask = workflow?.source === "agent-s";
  const plannedSteps = getWorkflowStepPreviews(workflow);
  const isScreenshotOnly = isScreenshotOnlyWorkflow(workflow);
  const actionDescription = firstString(workflow?.description, output.description);
  const liveWorkflowStatus = firstString(liveState?.state);
  const effectiveLiveWorkflowStatus =
    isScreenshotOnly && liveWorkflowStatus === "pending-approval"
      ? ""
      : liveWorkflowStatus;
  const requiresApproval =
    !isScreenshotOnly &&
    ((isComputerTask && liveWorkflowStatus === "pending-approval") || liveState?.requiresApproval === true ||
      output.requiresApproval === true ||
      workflow?.requiresApproval === true ||
      firstString(output.status) === "pending_approval");
  const liveWorkflowError = getWorkflowFailedMessage(liveState);
  const screenshotDataUrl = getWorkflowScreenshotDataUrl(liveState);
  const evidenceItems = getWorkflowEvidenceItems(liveState);
  const statusCopy = effectiveLiveWorkflowStatus
    ? getWorkflowStatusCopy(effectiveLiveWorkflowStatus)
    : requiresApproval
      ? "Approval needed"
      : "";
  const isFinished = ["completed", "failed", "rejected", "stopped"].includes(
    effectiveLiveWorkflowStatus
  );
  const displayMessage = isFinished
    ? effectiveLiveWorkflowStatus === "completed"
      ? "Finished. Rearvy will summarize the result in chat."
      : effectiveLiveWorkflowStatus === "rejected"
        ? "This action was declined."
        : effectiveLiveWorkflowStatus === "stopped"
          ? liveWorkflowError || "This action was stopped."
          : "Rearvy could not finish this action."
    : isComputerTask && liveState?.approval?.reason
      ? liveState.approval.reason
      : actionDescription ||
        (isScreenshotOnly
          ? "Capturing your screen."
          : "Review the planned steps before allowing Rearvy to use your desktop.");
  const canActOnLiveWorkflow =
    requiresApproval && effectiveLiveWorkflowStatus === "pending-approval";

  const refreshLiveState = useCallback(async () => {
    if (!workflowId) {
      return;
    }

    const automation = getAutomationBridge();
    if (!automation?.getState) {
      return;
    }

    const nextState = asDesktopWorkflowLiveState(isComputerTask ? await getComputerTaskState() : await automation.getState());
    if (getLiveWorkflowId(nextState) === workflowId) {
      setLiveState(nextState);
    }
  }, [workflowId, isComputerTask]);

  useEffect(() => {
    if (!workflowId || typeof window === "undefined") {
      return;
    }

    const automation = getAutomationBridge();
    void refreshLiveState();

    const unsubscribe = automation?.onStateChange?.((nextState: unknown) => {
      const normalizedState = asDesktopWorkflowLiveState(nextState);
      if (getLiveWorkflowId(normalizedState) === workflowId) {
        setLiveState(normalizedState);
      }
    });

    window.addEventListener("focus", refreshLiveState);

    return () => {
      unsubscribe?.();
      window.removeEventListener("focus", refreshLiveState);
    };
  }, [refreshLiveState, workflowId]);

  useEffect(() => {
    if (isComputerTask && liveState?.approval?.id) setStatus("idle");
  }, [isComputerTask, liveState?.approval?.id]);

  const runAction = async (action: "approve" | "reject") => {
    if (!workflowId) {
      setError("Missing workflow ID.");
      return;
    }

    if (!canActOnLiveWorkflow) {
      setError(
        liveWorkflowError ||
          statusCopy ||
          "This workflow is no longer waiting for approval."
      );
      return;
    }

    const automation = getAutomationBridge();
    if (!automation) {
      setError("Desktop automation bridge is unavailable.");
      return;
    }

    setStatus(action === "approve" ? "approving" : "rejecting");
    setError("");

    try {
      let result: unknown;
      if (isComputerTask) {
        await controlComputerTask({ sessionId: workflowId, approval: liveState?.approval || null }, action);
        result = { success: true };
      } else if (action === "approve") {
        if (!automation.approveWorkflow) {
          throw new Error("Desktop workflow approval is unavailable.");
        }
        result = await automation.approveWorkflow(workflowId);
      } else {
        if (!automation.rejectWorkflow) {
          throw new Error("Desktop workflow rejection is unavailable.");
        }
        result = await automation.rejectWorkflow(workflowId, "Rejected from chat.");
      }

      if (resultFailed(result)) {
        throw new Error(
          getResultError(result, `Failed to ${action} workflow.`)
        );
      }
      setStatus(action === "approve" ? "approved" : "rejected");
      await refreshLiveState();
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : String(nextError));
      setStatus("idle");
      void refreshLiveState();
    }
  };

  return (
    <div className="w-full max-w-xl rounded-[8px] border border-border/80 bg-card/95 px-4 py-3 shadow-sm">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-foreground">
            {statusCopy || (isScreenshotOnly ? "Taking a screenshot" : "Review desktop action")}
          </div>
          <p className="mt-1 break-words text-sm leading-5 text-muted-foreground">{displayMessage}</p>
          {plannedSteps.length > 0 && !isFinished ? (
            <details className="mt-2 text-xs text-muted-foreground">
              <summary className="w-fit cursor-pointer font-medium text-foreground/80 hover:text-foreground">
                Review {plannedSteps.length} {plannedSteps.length === 1 ? "step" : "steps"}
              </summary>
              <ol className="mt-2 max-h-48 list-decimal space-y-2 overflow-auto pl-4">
                {plannedSteps.map((step) => (
                  <li key={step.id} className="break-words pl-1">
                    <span className="font-medium text-foreground">{step.name}</span>
                    <span className="ml-1">({step.action})</span>
                    {step.detail ? <span className="mt-0.5 block break-all font-mono">{step.detail}</span> : null}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
          {screenshotDataUrl ? (
            <div className="mt-3 overflow-hidden rounded-[8px] border border-border bg-background">
              <Image
                src={screenshotDataUrl}
                alt="Desktop screenshot"
                width={960}
                height={540}
                unoptimized
                className="max-h-72 w-full object-contain"
              />
            </div>
          ) : null}
          {liveWorkflowError || evidenceItems.length > 0 ? (
            <details className="mt-2 text-xs text-muted-foreground">
              <summary className="w-fit cursor-pointer font-medium text-foreground/80 hover:text-foreground">
                {liveWorkflowError ? "Error details" : "Result details"}
              </summary>
              {liveWorkflowError ? <p className="mt-2 break-words">{liveWorkflowError}</p> : null}
              {evidenceItems.map((item) => (
                <div key={item.id} className="mt-2">
                  <div className="font-medium text-foreground">{item.title}</div>
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono leading-5">{item.body}</pre>
                </div>
              ))}
            </details>
          ) : null}
          {error ? (
            <div role="alert" className="mt-2 flex items-start gap-2 text-xs text-destructive">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}
          {canActOnLiveWorkflow &&
          (status === "idle" || status === "approving" || status === "rejecting") ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                onClick={() => void runAction("approve")}
                disabled={status !== "idle"}
                className="rounded-[8px]"
              >
                {status === "approving" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                Approve
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void runAction("reject")}
                disabled={status !== "idle"}
                className="rounded-[8px]"
              >
                {status === "rejecting" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <X className="h-4 w-4" />
                )}
                Reject
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
