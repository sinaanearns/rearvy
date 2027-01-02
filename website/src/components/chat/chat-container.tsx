"use client";

import { chatApi } from "@/lib/chat/chat-api";
import { desktopProvider } from "@/lib/chat/desktop-provider";
import {
  getDesktopWorkflowHandoffs,
  isScreenshotOnlyDesktopWorkflow,
} from "@/lib/chat/desktop-workflow-handoff";
import { useChat } from "@ai-sdk/react";
import { type UIMessage } from "ai";
import {
  useState,
  Fragment,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  type KeyboardEvent,
  type WheelEvent,
} from "react";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-provider";
import { ChatComputer } from "./chat-computer";
import { IntegrationSuggestions } from "./integration-suggestions";
import { shouldOfferComputer } from "@/lib/chat/task-recommendations";
import { localDeviceIntent } from "@/lib/desktop/windows-intent";
import { hostedDocumentPrompt, isPdfAttachment } from "@/lib/desktop/chat-perception";
import { ComputerUseBanner } from "./computer-use-banner";
import { getComputerTaskState } from "@/lib/computer-use/client";
import { getIdToken } from "@/lib/firebase/auth";
import { Button } from "@/components/ui/button";
import { MessageBubble } from "./message-bubble";
import type { MotionJob } from "./motion-studio";
import { MotionExports } from "./motion-exports";
import { motionRequest, motionRevision } from "@/lib/motion/brief";
import { staffingRequest } from "./staffing";
import { staffingIntent, resultId } from "@/lib/manpower/routing";
import { ChatInput } from "./chat-input";
import { ChatTemplates } from "./chat-templates";
import { TokenUsageMeter } from "./token-usage-meter";
import { BrowserWorkspacePane } from "./browser-workspace-pane";
import DesktopWorkspacePane from "./desktop-workspace-pane";
import { GlimsWorkspacePane } from "./glims-workspace-pane";
import { PresentationWorkspacePane } from "./presentation-workspace-pane";
import {
  OPEN_GLIMS_PANE_EVENT,
  type OpenGlimsPaneDetail,
} from "@/lib/glims/ecosystem-events";
import {
  normalizeGlimsTab,
  type GlimsTabId,
} from "@/components/apps/glims-embedded-workspace";
import type { ReasoningEffort, ModelSpeed } from "./model-selector-menu";
import {
  readBrowserWorkspacePreference,
  writeBrowserWorkspacePreference,
  BROWSER_WORKSPACE_PREFERENCE_KEY,
} from "@/lib/chat/browser-preferences";
import { isSafeGeneratedMediaMimeType } from "@/lib/chat/generated-media-url";
import { normalizeScreenshotDataUrl } from "@/lib/chat/screenshot-data-url";
import { sanitizeAssistantText } from "@/lib/ai/sanitize";
import { chatCompletionSound } from "@/lib/audio/chat-completion-sound";


import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Monitor,
  Globe,
  ChevronDown,
  ChevronRight,
  FolderKanban,
  FolderPlus,
  Sparkles,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import {
  DEFAULT_CHAT_MODEL_TIER,
  resolveChatProviderModel,
  type ChatModelTier,
} from "@/lib/ai/models";
import {
  DEFAULT_CHAT_MAX_OUTPUT_TOKENS,
  buildChatTokenUsageMetadata,
  isChatTokenUsageMetadata,
  type ChatTokenUsageMetadata,
} from "@/lib/ai/token-usage";
import {
  savePendingChatRouteHandoff,
  type ChatRouteMessage,
} from "@/lib/chat-route-handoff";
import { MEMORY_UPDATED_EVENT } from "@/lib/memory-events";
import {
  getChatSessionKey,
  answerDeviceQuestion,
  getOrCreateChatClientSession,
  hydrateChatClientSessionMessages,
  promoteChatClientSession,
  updateChatClientSessionRequest,
  type PersistentChatMessage,
} from "@/lib/chat/client-chat-sessions";
import { dedupeMessagesForDisplay, replyRequest } from "@/lib/chat/message-dedupe";
import {
  ASK_USER_TOOL_NAME,
  buildTypedAskUserResponse,
  findPendingAskUserQuestion,
} from "@/lib/chat/ask-user-question";
import { ChatScrollFollowController } from "@/lib/chat/scroll-follow";
import { createClientLogger } from "@/lib/client-diagnostics";
import {
  notifySidebarDataChanged,
  resolveFolderProjectForChat,
} from "@/lib/projects/folder-project-client";
import {
  bindProjectWorkspaceFolder,
  resolveProjectWorkspaceScope,
  type DesktopProjectWorkspaceBridge,
} from "@/lib/projects/project-workspace-client";

import { isScreenReadIntent } from "@/lib/screen-intent";
import {
  DEFAULT_DESKTOP_WORKSPACE_SCOPE,
  normalizeDesktopWorkspaceScope,
  loadStoredChatPermissionMode,
  saveStoredChatPermissionMode,
  type ChatPermissionMode,
  type DesktopWorkspaceScope,
} from "@/lib/chat/permissions";

interface ChatContainerProps {
  chatId?: string;
  projectId?: string | null;
  initialMessages?: Array<{
    id: string;
    role: "user" | "assistant";
    content: string;
    parts: UIMessage["parts"];
    metadata?: UIMessage["metadata"];
  }>;
  aiModel?: ChatModelTier;
  /** Text placed in the composer of a new chat (e.g. from Automations); never auto-sent. */
  initialPrompt?: string;
}

type ChatMessage = PersistentChatMessage;
type PendingOutgoingMessage = {
  attachmentText?: string;
  text: string;
  files: File[];
  screenCaptureAttempted?: boolean;
};

const log = createClientLogger("ChatContainer");

const AUTOMATIC_THINKING_MODE = false;
const ACTIVE_DESKTOP_WORKFLOW_STATES = new Set([
  "pending-approval",
  "running",
  "paused",
]);
const FINAL_DESKTOP_WORKFLOW_STATES = new Set([
  "completed",
  "failed",
  "stopped",
  "rejected",
]);
const FINAL_BROWSER_TASK_STATUSES = new Set([
  "completed",
  "success",
  "ready",
  "found",
  "failed",
  "timeout",
  "setup_error",
  "stopped",
]);
const PRODUCT_BUILD_EVIDENCE_PATTERN =
  /\b(?:make|build|create|design|ship|clone|recreate|turn|convert)\b[\s\S]{0,80}\b(?:product|app|website|page|landing\s+page|dashboard|flow|feature|tool|spec|prd|implementation)\b|\bbuild-ready product brief\b|\bfirst implementation steps\b/i;

type DesktopWorkspaceBridge = DesktopProjectWorkspaceBridge & {
  pickFolder?: () => Promise<DesktopWorkspaceScope & { canceled?: boolean }>;
};

function getDesktopWorkspaceBridge() {
  if (typeof window === "undefined") {
    return undefined;
  }

  return (
    window as Window & {
      electron?: {
        workspace?: DesktopWorkspaceBridge;
      };
    }
  ).electron?.workspace;
}

function getDesktopCapabilitiesBridge() {
  if (typeof window === "undefined") {
    return undefined;
  }

  return (
    window as Window & {
      electron?: {
        getCapabilities?: () => Promise<{ platform?: string | null }>;
      };
    }
  ).electron?.getCapabilities;
}


function isTextPart(part: UIMessage["parts"][number]): part is Extract<
  UIMessage["parts"][number],
  { type: "text" }
> {
  return part.type === "text" && typeof part.text === "string";
}

function getMessageContent(message: ChatMessage): string {
  return (message.parts ?? [])
    .filter(isTextPart)
    .map((part) => part.text)
    .join("\n");
}

function getMessageTokenUsage(
  message: ChatMessage
): ChatTokenUsageMetadata | null {
  const metadata = asRecord(message.metadata);
  const tokenUsage = metadata?.tokenUsage;

  return isChatTokenUsageMetadata(tokenUsage) ? tokenUsage : null;
}

function getMessageDurationMs(
  message: ChatMessage
): number | null {
  const metadata = asRecord(message.metadata);
  if (!metadata) {
    return null;
  }

  if (
    typeof metadata.traceDurationMs === "number" &&
    Number.isFinite(metadata.traceDurationMs) &&
    metadata.traceDurationMs > 0
  ) {
    return Math.round(metadata.traceDurationMs);
  }

  const startedAt =
    typeof metadata.traceStartedAt === "string"
      ? Date.parse(metadata.traceStartedAt)
      : null;
  const finishedAt =
    typeof metadata.traceFinishedAt === "string"
      ? Date.parse(metadata.traceFinishedAt)
      : null;

  if (
    startedAt !== null &&
    finishedAt !== null &&
    !Number.isNaN(startedAt) &&
    !Number.isNaN(finishedAt) &&
    finishedAt >= startedAt
  ) {
    return finishedAt - startedAt;
  }

  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

function extractReasoningAndContent(text: string): { reasoning: string | null; content: string } {
  const startTagRegex = /<(?:reasoning|thought|think|thinking)\b[^>]*>/i;
  const endTagRegex = /<\/(?:reasoning|thought|think|thinking)>/i;
  
  const startMatch = text.match(startTagRegex);
  if (!startMatch) {
    return { reasoning: null, content: text };
  }
  
  const startIndex = startMatch.index!;
  const startTagLength = startMatch[0].length;
  
  const endMatch = text.match(endTagRegex);
  if (endMatch) {
    const endIndex = endMatch.index!;
    const endTagLength = endMatch[0].length;
    
    const reasoning = text.slice(startIndex + startTagLength, endIndex).trim();
    const content = (text.slice(0, startIndex) + text.slice(endIndex + endTagLength)).trim();
    return { reasoning, content };
  } else {
    // Open-ended (still streaming)
    const reasoning = text.slice(startIndex + startTagLength).trim();
    const content = text.slice(0, startIndex).trim();
    return { reasoning, content };
  }
}

function firstNonEmptyString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value !== "string") {
      continue;
    }

    const normalized = value.trim();
    if (normalized) {
      return normalized;
    }
  }

  return null;
}

type DynamicToolOutputSubmitter = (args: {
  tool: string;
  toolCallId: string;
  output: unknown;
}) => void | PromiseLike<void>;

function getActiveDesktopWorkflowStateId(value: unknown) {
  const state = asRecord(value);
  if (!state || typeof state.state !== "string") {
    return null;
  }

  if (!ACTIVE_DESKTOP_WORKFLOW_STATES.has(state.state)) {
    return null;
  }

  return firstNonEmptyString(state.workflowId, state.sessionId);
}

function getDesktopWorkflowStateId(value: unknown) {
  const state = asRecord(value);
  if (!state) {
    return null;
  }

  return firstNonEmptyString(state.workflowId, state.sessionId);
}

function stringifyDesktopWorkflowResult(result: unknown) {
  if (typeof result === "string") {
    return result.trim();
  }

  const record = asRecord(result);
  if (record) {
    const stdout = firstNonEmptyString(record.stdout);
    const stderr = firstNonEmptyString(record.stderr);
    const exitCode =
      typeof record.exitCode === "number" ? `exit ${record.exitCode}` : null;
    return [exitCode, stdout, stderr ? `stderr: ${stderr}` : null]
      .filter(Boolean)
      .join("\n")
      .trim();
  }

  if (result == null) {
    return "";
  }

  try {
    return JSON.stringify(result);
  } catch {
    return String(result);
  }
}

function truncateWorkflowEvidence(value: string, limit = 1200) {
  const trimmed = value.trim();
  return trimmed.length > limit ? `${trimmed.slice(0, limit - 3)}...` : trimmed;
}

function formatDesktopWorkspaceScopeForPrompt(scope?: DesktopWorkspaceScope | null) {
  if (!scope?.path?.trim()) {
    return "";
  }

  const mode =
    scope.mode === "bypass"
      ? "bypass desktop access"
      : scope.mode === "full-access"
        ? "full desktop access"
        : "scoped folder access";

  return `Desktop workspace target: ${scope.path.trim()} (${mode}).`;
}

function buildDesktopWorkflowEvidencePrompt(
  value: unknown,
  workspaceScope?: DesktopWorkspaceScope | null
) {
  const state = asRecord(value);
  const workflowId = getDesktopWorkflowStateId(value);
  const status = firstNonEmptyString(state?.state);
  if (!state || !workflowId || !status || !FINAL_DESKTOP_WORKFLOW_STATES.has(status)) {
    return null;
  }

  const logs = Array.isArray(state.logs) ? state.logs : [];
  const evidence = logs
    .map((item, index) => {
      const log = asRecord(item);
      if (!log || (log.status !== "success" && log.status !== "completed") || log.result == null) {
        return null;
      }

      const output = stringifyDesktopWorkflowResult(log.result);
      if (!output) {
        return null;
      }

      const title =
        firstNonEmptyString(log.stepName, log.action, log.stepId) ??
        `Step ${index + 1}`;
      return `- ${title}: ${truncateWorkflowEvidence(output, 700)}`;
    })
    .filter(Boolean)
    .slice(-5)
    .join("\n");

  const screenshotNote =
    normalizeScreenshotDataUrl(state.screenshotDataUrl)
      ? "A desktop screenshot was captured and is visible in the workflow card."
      : "";
  const error = firstNonEmptyString(state.error, state.stopReason);
  const task = firstNonEmptyString(state.task, state.description) ?? "Desktop workflow";
  const workspaceScopeNote = formatDesktopWorkspaceScopeForPrompt(workspaceScope);

  const isScreenshotOnly =
    (Boolean(state.workflow) &&
      isScreenshotOnlyDesktopWorkflow(state.workflow as DesktopWorkflow)) ||
    (logs.length === 1 &&
      asRecord(logs[0])?.action === "screenshot") ||
    ((firstNonEmptyString(state.task, state.description)?.toLowerCase().includes("screenshot") ?? false) &&
      logs.length <= 1);

  if (isScreenshotOnly) {
    return [
      `Desktop screenshot workflow ${workflowId} finished with status: ${status}.`,
      `Task: ${task}`,
      error ? `${status === "stopped" ? "Stop reason" : "Error"}: ${error}` : "",
      screenshotNote,
      "Confirm the desktop screenshot was completed cleanly (for example, 'Screenshot completed'). If the user explicitly asked a question about what is visible on the screen, answer their question concisely based on the screenshot evidence. Do NOT generate approval prompts, do NOT ask for approval for unrequested workflows, and do NOT text yourself with extraneous prompts or next-step questions.",
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  return [
    `Desktop workflow ${workflowId} finished with status: ${status}.`,
    `Task: ${task}`,
    error ? `${status === "stopped" ? "Stop reason" : "Error"}: ${error}` : "",
    workspaceScopeNote,
    screenshotNote,
    evidence ? `Evidence:\n${evidence}` : "",
    workspaceScopeNote
      ? "Summarize what was completed, what was found, and the next useful action. If the user stopped the workflow or took control, explain the stop and wait for a new request. Otherwise, if the original app/desktop task is still incomplete and the next step is clear from the screenshot or logs, prepare the next approval-gated desktop workflow with explicit safe steps. If a requested build or artifact step is now clear, prepare an approval-gated desktop workflow that writes, appends, or edits safe local artifacts inside the desktop workspace target using writeFile, appendToFile, replaceInFile, harmless shellCommand, and revealAfterWrite, revealAfterAppend, or revealAfterReplace where useful. If it failed, explain the blocker and the safest next step. Do NOT write text-based 'Approval Required' or 'Would you like me to proceed' prompts into assistant text; the inline chat card handles user approval directly."
      : "Summarize what was completed, what was found, and the next useful action. If the user stopped the workflow or took control, explain the stop and wait for a new request. Otherwise, if the original app/desktop task is still incomplete and the next step is clear from the screenshot or logs, prepare the next approval-gated desktop workflow with explicit safe steps. If it failed, explain the blocker and the safest next step. Do NOT write text-based 'Approval Required' or 'Would you like me to proceed' prompts into assistant text; the inline chat card handles user approval directly.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function getDesktopWorkflowScreenshotDataUrl(value: unknown) {
  const state = asRecord(value);
  const dataUrl = firstNonEmptyString(state?.screenshotDataUrl);
  return normalizeScreenshotDataUrl(dataUrl);
}

function getBrowserTaskEvidenceId(value: unknown) {
  const output = asRecord(value);
  if (!output) {
    return null;
  }

  return firstNonEmptyString(output.browserSessionId, output.sessionId, output.id);
}

function getBrowserTaskScreenshotDataUrl(value: unknown) {
  const output = asRecord(value);
  const dataUrl = firstNonEmptyString(output?.screenshotDataUrl);
  return normalizeScreenshotDataUrl(dataUrl);
}

function getBrowserEvidenceLog(value: unknown) {
  const output = asRecord(value);
  const actionLog = Array.isArray(output?.actionLog) ? output.actionLog : [];
  const evidence = actionLog
    .map((item, index) => {
      const entry = asRecord(item);
      if (!entry) {
        return null;
      }

      const action = firstNonEmptyString(entry.action) || `Action ${index + 1}`;
      const status = firstNonEmptyString(entry.status) || "info";
      const message = firstNonEmptyString(entry.message);
      if (!message) {
        return null;
      }

      return `- [${status}] ${action}: ${truncateWorkflowEvidence(message, 500)}`;
    })
    .filter((item): item is string => Boolean(item))
    .slice(-8)
    .join("\n");

  return evidence;
}

const TERMINAL_BROWSER_SESSION_STATUSES = new Set([
  "completed",
  "finished",
  "done",
  "failed",
  "error",
  "stopped",
  "closed",
  "setup_error",
]);

function buildBrowserTaskEvidencePrompt(
  value: unknown,
  _workspaceScope?: DesktopWorkspaceScope | null
) {
  const session = asRecord(value);
  if (!session) {
    return null;
  }

  const rawStatus = firstNonEmptyString(session.status)?.toLowerCase();
  const isExited = session.exitCode != null || session.exitedAt != null;
  const isTerminal = (rawStatus && TERMINAL_BROWSER_SESSION_STATUSES.has(rawStatus)) || isExited;

  if (!isTerminal) {
    return null;
  }

  const taskId = getBrowserTaskEvidenceId(session) ?? "browser_task";
  const task = firstNonEmptyString(session.task) ?? "Browser task";
  const summary = firstNonEmptyString(session.summary);
  const currentUrl = firstNonEmptyString(session.currentUrl);
  const title = firstNonEmptyString(session.title);
  const setupError = firstNonEmptyString(session.setupError);
  const evidenceLog = getBrowserEvidenceLog(session);
  const screenshotDataUrl = getBrowserTaskScreenshotDataUrl(session);

  return [
    `Browser task ${taskId} finished with status: ${rawStatus || "completed"}.`,
    `Task: ${task}`,
    title ? `Page Title: ${title}` : null,
    currentUrl ? `Current URL: ${currentUrl}` : null,
    summary ? `Summary: ${summary}` : null,
    setupError ? `Error: ${setupError}` : null,
    evidenceLog ? `Execution Log:\n${evidenceLog}` : null,
    screenshotDataUrl ? `A browser screenshot was captured and is attached.` : null,
    "Report the outcome of the browser task to the user. Summarize what was accomplished, what was found, and answer the user's request based on this evidence. Keep the response clear and concise."
  ]
    .filter(Boolean)
    .join("\n\n");
}

function getSummarizedDesktopWorkflowIdsFromMessages(messages: ChatMessage[]) {
  const set = new Set<string>();
  for (const message of messages) {
    const text = getMessageContent(message);
    if (text) {
      for (const match of text.matchAll(/Desktop (?:screenshot )?workflow ([a-zA-Z0-9_-]+) finished with status:/g)) {
        if (match[1]) {
          set.add(match[1]);
        }
      }
    }
  }
  return set;
}

function getSummarizedBrowserTaskIdsFromMessages(messages: ChatMessage[]) {
  const set = new Set<string>();
  for (const message of messages) {
    const text = getMessageContent(message);
    if (text) {
      for (const match of text.matchAll(/Browser workflow ([a-zA-Z0-9_-]+) finished with status:/g)) {
        if (match[1]) {
          set.add(match[1]);
        }
      }
    }
  }
  return set;
}


function formatChatErrorMessage(message: unknown) {
  if (typeof message !== "string") {
    return "The AI service did not return a response.";
  }

  // Try to parse JSON error bodies like { error: "..." }
  try {
    const parsed = JSON.parse(message);
    if (parsed && typeof parsed.error === "string") {
      return parsed.error;
    }
    if (parsed && typeof parsed.message === "string") {
      return parsed.message;
    }
  } catch {
    // not JSON, continue
  }

  // If the server accidentally returned HTML (framework error pages), try to
  // extract a useful title or heading before falling back to a generic message.
  const titleMatch = message.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    return titleMatch[1].trim();
  }

  const h1Match = message.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  if (h1Match && h1Match[1]) {
    return h1Match[1].trim();
  }

  const cleaned = message.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    return "The AI service did not return a response.";
  }

  if (/<!doctype html|<html|<head|<body/i.test(message)) {
    return "The chat request failed before the AI response could stream. Please retry.";
  }

  return cleaned.length > 240 ? `${cleaned.slice(0, 237)}...` : cleaned;
}



function getSavedMemoryIds(messages: ChatMessage[]) {
  const savedIds: string[] = [];

  for (const message of messages) {
    for (const part of message.parts ?? []) {
      const record = asRecord(part);
      if (!record) {
        continue;
      }

      if (record.toolName !== "saveMemory") {
        continue;
      }

      const output = asRecord(record.output);

      if (!output || output.saved !== true) {
        continue;
      }

      if (typeof output.id === "string") {
        savedIds.push(output.id);
      } else if (typeof record.toolCallId === "string") {
        savedIds.push(record.toolCallId);
      }
    }
  }

  return savedIds;
}

function getLatestResolvedChatId(messages: ChatMessage[]) {
  const latestMessageWithChatId = [...messages]
    .reverse()
    .find((message) => {
      const metadata = message.metadata as { chatId?: unknown } | undefined;
      return typeof metadata?.chatId === "string";
    });

  const metadata = latestMessageWithChatId?.metadata as
    | { chatId?: unknown }
    | undefined;

  return typeof metadata?.chatId === "string" ? metadata.chatId : null;
}

function createFileList(files: File[]): FileList {
  const dataTransfer = new DataTransfer();

  for (const file of files) {
    dataTransfer.items.add(file);
  }

  return dataTransfer.files;
}

function hasImageFile(files: File[]) {
  return files.some((file) => isSafeGeneratedMediaMimeType(file.type, "image"));
}

function dataUrlToFile(dataUrl: string | null | undefined, fileName: string) {
  const normalizedDataUrl = normalizeScreenshotDataUrl(dataUrl);

  if (!normalizedDataUrl) {
    return null;
  }

  const match = normalizedDataUrl.match(/^data:([^;,]+)?(;base64)?,(.*)$/);
  if (!match) {
    return null;
  }

  const mimeType = match[1] || "image/png";
  const isBase64 = match[2] === ";base64";
  const payload = match[3] || "";
  const binary = isBase64 ? atob(payload) : decodeURIComponent(payload);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }

  return new File([bytes], fileName, { type: mimeType });
}

async function captureScreenFileForChat() {
  const captureScreen = window.electron?.system?.captureScreen;
  if (typeof captureScreen !== "function") {
    return null;
  }

  const dataUrl = await captureScreen();
  return dataUrlToFile(
    dataUrl,
    `rearvy-screen-${new Date().toISOString().replace(/[:.]/g, "-")}.png`
  );
}

async function attachScreenCaptureIfRequested(
  message: PendingOutgoingMessage
): Promise<PendingOutgoingMessage> {
  const trimmedText = message.text.trim();
  if (
    message.screenCaptureAttempted ||
    !trimmedText ||
    !isScreenReadIntent(trimmedText) ||
    message.files.some(file => file.name === "Rearvy-voice-note") ||
    hasImageFile(message.files)
  ) {
    return message;
  }

  if (typeof window === "undefined" || !window.electron) {
    toast.error("Screen reading requires the Rearvy desktop app.");
    return { ...message, screenCaptureAttempted: true };
  }

  if (typeof window.electron.system?.captureScreen !== "function") {
    toast.error("Direct screen capture is unavailable. Trying the Desktop Workspace fallback.");
    return { ...message, screenCaptureAttempted: true };
  }

  try {
    const screenshotFile = await captureScreenFileForChat();
    if (!screenshotFile) {
      toast.error("Screen capture returned no image. Trying the Desktop Workspace fallback.");
      return { ...message, screenCaptureAttempted: true };
    }

    return {
      ...message,
      files: [...message.files, screenshotFile],
      screenCaptureAttempted: true,
    };
  } catch (error) {
    log.error("Failed to capture screen for chat:", error);
    toast.error("Could not capture the screen. Trying the Desktop Workspace fallback.");
    return { ...message, screenCaptureAttempted: true };
  }
}

export function ChatContainer({
  chatId,
  projectId: routeProjectId,
  initialMessages = [],
  aiModel = DEFAULT_CHAT_MODEL_TIER,
  initialPrompt,
}: ChatContainerProps) {
  const [isClient, setIsClient] = useState(false);

  useEffect(() => {
    setIsClient(true);
  }, []);


  const pathname = usePathname();
  const router = useRouter();
  const [computerTask, setComputerTask] = useState<{ session: string; text: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollFollow] = useState(() => new ChatScrollFollowController());
  const pendingRouteChatIdRef = useRef<string | null>(null);
  const hasRecoveredMissingChatRef = useRef(false);
  // Prefilled text is only placed in the composer; the user still sends it.
  const [input, setInput] = useState(() => (initialPrompt ?? "").slice(0, 4000));
  const [activeChatId, setActiveChatId] = useState(chatId);
  const [queuedMessages, setQueuedMessages] = useState<PendingOutgoingMessage[]>([]);
  const [permissionMode, setPermissionMode] =
    useState<ChatPermissionMode>(loadStoredChatPermissionMode);
  const [selectedModel, setSelectedModel] = useState<ChatModelTier>(
    aiModel || DEFAULT_CHAT_MODEL_TIER
  );
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>("medium");
  const [modelSpeed, setModelSpeed] = useState<ModelSpeed>("standard");
  const thinkingMode =
    selectedModel === "rearvy-expert-2.7" ||
    reasoningEffort === "high" ||
    reasoningEffort === "extra-high" ||
    reasoningEffort === "max" ||
    reasoningEffort === "ultra";
  const [desktopScope, setDesktopScope] =
    useState<DesktopWorkspaceScope>(DEFAULT_DESKTOP_WORKSPACE_SCOPE);
  const [desktopPlatform, setDesktopPlatform] = useState<string | null>(null);
  const [assignedWorkspaceProjectId, setAssignedWorkspaceProjectId] =
    useState<string | null>(null);
  const projectId = assignedWorkspaceProjectId ?? routeProjectId ?? null;
  const { user } = useAuth();
  const messagesRef = useRef<ChatMessage[]>(initialMessages as ChatMessage[]);
  const seenMemorySaveIdsRef = useRef<Set<string>>(new Set());
  const emptyTurnRecoveryAttemptedRef = useRef<Set<string>>(new Set());
  const queuedMessagesRef = useRef<PendingOutgoingMessage[]>([]);
  const startedDesktopWorkflowIdsRef = useRef<Set<string>>(
    new Set(
      getDesktopWorkflowHandoffs(initialMessages as ChatMessage[]).map(
        (workflow) => workflow.id
      )
    )
  );
  const summarizedDesktopWorkflowIdsRef = useRef<Set<string>>(
    getSummarizedDesktopWorkflowIdsFromMessages(initialMessages as ChatMessage[])
  );
  const summarizedBrowserTaskIdsRef = useRef<Set<string>>(
    getSummarizedBrowserTaskIdsFromMessages(initialMessages as ChatMessage[])
  );
  const activeDesktopWorkflowIdRef = useRef<string | null>(null);
  const [isBrowserPaneOpen, setIsBrowserPaneOpen] = useState(false);
  const [hiddenSession, setHiddenSession] = useState<string | null>(null);
  const [isGlimsPaneOpen, setIsGlimsPaneOpen] = useState(false);
  const [glimsPaneTab, setGlimsPaneTab] = useState<GlimsTabId>("");
  const [hasActiveDesktopWorkflow, setHasActiveDesktopWorkflow] = useState(false);
  const [isDesktopWorkspaceOpen, setIsDesktopWorkspaceOpen] = useState(false);
  const [isBrowserDriving, setIsBrowserDriving] = useState(false);
  const [browserDriveStep, setBrowserDriveStep] = useState<string | null>(null);
  const [isBrowserChipExpanded, setIsBrowserChipExpanded] = useState(true);
  const browserWorkspaceStorageKey = BROWSER_WORKSPACE_PREFERENCE_KEY;
  const effectiveModel = selectedModel;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const glimsParam = params.get("glims");
    if (glimsParam) {
      setIsGlimsPaneOpen(true);
      setGlimsPaneTab(normalizeGlimsTab(glimsParam === "1" ? "" : glimsParam));
    }

    const handleToggleGlimsPane = (event: Event) => {
      const detail = (event as CustomEvent<OpenGlimsPaneDetail | undefined>).detail;
      if (detail?.path !== undefined) {
        setGlimsPaneTab(normalizeGlimsTab(detail.path));
      }
      if (typeof detail?.open === "boolean") {
        setIsGlimsPaneOpen(detail.open);
      } else {
        setIsGlimsPaneOpen((prev) => !prev);
      }
    };

    window.addEventListener(OPEN_GLIMS_PANE_EVENT, handleToggleGlimsPane);
    return () => window.removeEventListener(OPEN_GLIMS_PANE_EVENT, handleToggleGlimsPane);
  }, []);

  useEffect(() => {
    const prepareSound = () => chatCompletionSound.prepare();
    document.addEventListener("pointerdown", prepareSound, { capture: true, passive: true });
    document.addEventListener("keydown", prepareSound, { capture: true });
    return () => {
      document.removeEventListener("pointerdown", prepareSound, true);
      document.removeEventListener("keydown", prepareSound, true);
      // Keep the unlocked context for sessions completing after navigation.
    };
  }, []);

  const handlePermissionModeChange = useCallback(
    (newMode: ChatPermissionMode) => {
      setPermissionMode(newMode);
      saveStoredChatPermissionMode(newMode);

      const workspace = getDesktopWorkspaceBridge();
      if (workspace?.setScope) {
        void workspace
          .setScope({
            mode: newMode === "full-access" ? "full-access" : "folder",
            path: desktopScope.path || "",
          })
          .catch((error) => {
            log.warn("Failed to sync scope mode to desktop workspace:", error);
          });
      }
    },
    [desktopScope.path]
  );

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const storedMode = loadStoredChatPermissionMode();
    setPermissionMode(storedMode);

    const workspace = getDesktopWorkspaceBridge();
    const getCapabilities = getDesktopCapabilitiesBridge();
    if (!workspace?.getScope) {
      setDesktopPlatform(null);
      return;
    }

    let isActive = true;

    void Promise.allSettled([
      resolveProjectWorkspaceScope({
        workspace,
        userId: user?.uid ?? null,
        projectId: routeProjectId,
      }),
      getCapabilities ? getCapabilities() : Promise.resolve(null),
    ])
      .then(([scopeResult, capabilitiesResult]) => {
        if (!isActive) {
          return;
        }

        if (scopeResult.status === "fulfilled") {
          setDesktopScope(scopeResult.value.scope);
        } else {
          log.warn("Failed to read desktop workspace scope:", scopeResult.reason);
          if (routeProjectId) {
            setDesktopScope(DEFAULT_DESKTOP_WORKSPACE_SCOPE);
          }
        }

        if (capabilitiesResult.status === "fulfilled") {
          const platform =
            typeof capabilitiesResult.value?.platform === "string" &&
            capabilitiesResult.value.platform.trim()
              ? capabilitiesResult.value.platform.trim().toLowerCase()
              : null;
          setDesktopPlatform(platform);
        } else {
          log.warn("Failed to read desktop capabilities:", capabilitiesResult.reason);
          setDesktopPlatform(null);
        }
      })
      .catch((error) => {
        log.warn("Failed to read desktop workspace context:", error);
      });

    return () => {
      isActive = false;
    };
  }, [routeProjectId, user?.uid]);

  useEffect(() => {
    setActiveChatId(chatId);
  }, [chatId]);

  useEffect(() => {
    if (routeProjectId && routeProjectId === assignedWorkspaceProjectId) {
      setAssignedWorkspaceProjectId(null);
    }
  }, [assignedWorkspaceProjectId, routeProjectId]);

  useEffect(() => {
    queuedMessagesRef.current = queuedMessages;
  }, [queuedMessages]);

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    if (user) {
      const freshToken = await getIdToken();
      if (freshToken) {
        return { Authorization: `Bearer ${freshToken}` };
      }
    }

    return {} as Record<string, string>;
  }, [user]);

  const sessionKey = useMemo(
    () => getChatSessionKey({ chatId, projectId }),
    [chatId, projectId]
  );


  const chatSession = useMemo(
    () =>
      getOrCreateChatClientSession({
        key: sessionKey,
        chatId: chatId ?? null,
        projectId: projectId ?? null,
        aiModel: effectiveModel,
        chatPermissionMode: permissionMode,
        thinkingMode,
        desktopPlatform,
        getHeaders: getAuthHeaders,
        initialMessages: initialMessages as PersistentChatMessage[],
      }),
    [
      chatId,
      effectiveModel,
      getAuthHeaders,
      thinkingMode,
      desktopPlatform,
      projectId,
      sessionKey,
    ]
  );

  useEffect(() => {
    hydrateChatClientSessionMessages(
      sessionKey,
      initialMessages as PersistentChatMessage[]
    );
  }, [initialMessages, sessionKey]);

  useEffect(() => {
    updateChatClientSessionRequest(sessionKey, {
      chatId: activeChatId ?? chatId ?? null,
      projectId: projectId ?? null,
      aiModel: effectiveModel,
      chatPermissionMode: permissionMode,
      thinkingMode,
      desktopPlatform,
      getHeaders: getAuthHeaders,
    });
  }, [
    activeChatId,
    chatId,
    effectiveModel,
    getAuthHeaders,
    permissionMode,
    thinkingMode,
    desktopPlatform,
    projectId,
    sessionKey,
  ]);

  const buildRouteHandoffMessages = useCallback(
    (finalAssistantMessage?: ChatMessage): ChatRouteMessage[] => {
      const snapshot = [...messagesRef.current];

      if (finalAssistantMessage) {
        const existingIndex = snapshot.findIndex(
          (message) => message.id === finalAssistantMessage.id
        );

        if (existingIndex >= 0) {
          snapshot[existingIndex] = finalAssistantMessage;
        } else {
          snapshot.push(finalAssistantMessage);
        }
      }

      return snapshot
        .filter(
          (
            message
          ): message is ChatMessage & { role: "user" | "assistant" } =>
            (message.role === "user" || message.role === "assistant") &&
            Array.isArray(message.parts)
        )
        .map((message) => ({
          id: message.id,
          role: message.role,
          content: getMessageContent(message),
          parts: message.parts as UIMessage["parts"],
          metadata: message.metadata as PersistentChatMessage["metadata"] | undefined,
        }));
    },
    []
  );

  const persistPendingRouteHandoff = useCallback(() => {
    const resolvedChatId =
      getLatestResolvedChatId(messagesRef.current) ??
      pendingRouteChatIdRef.current ??
      activeChatId ??
      chatId ??
      null;

    if (!resolvedChatId) {
      return;
    }

    const handoffMessages = buildRouteHandoffMessages();
    if (handoffMessages.length === 0) {
      return;
    }

    savePendingChatRouteHandoff({
      chatId: resolvedChatId,
      projectId,
      messages: handoffMessages,
    });
  }, [activeChatId, buildRouteHandoffMessages, chatId, projectId]);

  const updateAutoScrollPreference = useCallback(() => {
    const container = scrollRef.current;
    if (!container) {
      return;
    }

    scrollFollow.observeViewport(container);
  }, [scrollFollow]);

  const scrollToBottom = useCallback(() => {
    const container = scrollRef.current;
    if (!container) {
      return;
    }

    container.scrollTop = container.scrollHeight;
  }, []);

  const handleWheelCapture = useCallback(
    (event: WheelEvent<HTMLDivElement>) => {
      if (event.deltaY < 0) {
        scrollFollow.pause();
        return;
      }

      updateAutoScrollPreference();
    },
    [scrollFollow, updateAutoScrollPreference]
  );

  const pauseAutoScroll = useCallback(() => {
    scrollFollow.pause();
  }, [scrollFollow]);

  const handleScrollKeyCapture = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const isUpwardScrollKey =
        event.key === "ArrowUp" ||
        event.key === "PageUp" ||
        event.key === "Home" ||
        (event.key === " " && event.shiftKey);

      if (isUpwardScrollKey) {
        pauseAutoScroll();
      }
    },
    [pauseAutoScroll]
  );

  const navigateToChat = useCallback(
    (nextChatId: string, handoffMessages?: ChatRouteMessage[]) => {
      const targetPath = projectId
        ? `/projects/${projectId}/chat/${nextChatId}`
        : `/chat/${nextChatId}`;

      if (pathname === targetPath) {
        return;
      }

      const messagesForRoute = handoffMessages ?? buildRouteHandoffMessages();
      if (messagesForRoute.length > 0) {
        savePendingChatRouteHandoff({
          chatId: nextChatId,
          projectId,
          messages: messagesForRoute,
        });
      }

      router.replace(targetPath);
    },
    [buildRouteHandoffMessages, pathname, projectId, router]
  );

  const activateChatId = useCallback(
    (nextChatId: string | null, handoffMessages?: ChatRouteMessage[]) => {
      if (!nextChatId) {
        return;
      }

      if (nextChatId !== activeChatId) {
        setActiveChatId(nextChatId);
      }

      if (queuedMessagesRef.current.length > 0) {
        pendingRouteChatIdRef.current = nextChatId;
        return;
      }

      pendingRouteChatIdRef.current = null;
      navigateToChat(nextChatId, handoffMessages);
    },
    [activeChatId, navigateToChat]
  );

  const handlePickWorkspaceFolder = useCallback(async () => {
    const workspace = getDesktopWorkspaceBridge();
    if (!workspace?.pickFolder) {
      toast.error("Folder scope is available only in the Rearvy desktop app.");
      return;
    }

    try {
      const pickerResult = await workspace.pickFolder();
      if ("canceled" in pickerResult && pickerResult.canceled === true) {
        return;
      }

      const nextScope = normalizeDesktopWorkspaceScope(pickerResult);
      if (!nextScope.path) {
        throw new Error("No workspace folder was selected");
      }

      setDesktopScope(nextScope);
      const nextMode = nextScope.mode === "bypass" ? "bypass" : "full-access";
      setPermissionMode(nextMode);

      const currentChatId = activeChatId ?? chatId ?? null;
      const resolvedProject = await resolveFolderProjectForChat({
        folderPath: nextScope.path,
        chatId: currentChatId,
        getToken: async () => user?.getIdToken() ?? null,
      });
      if (!user?.uid) {
        throw new Error("Sign in again before assigning this Project folder");
      }
      const projectWorkspace = await bindProjectWorkspaceFolder({
        workspace,
        userId: user.uid,
        projectId: resolvedProject.id,
        path: nextScope.path,
      });
      setDesktopScope(projectWorkspace.scope);
      setAssignedWorkspaceProjectId(resolvedProject.id);
      notifySidebarDataChanged();

      if (currentChatId) {
        const targetSessionKey = getChatSessionKey({
          chatId: currentChatId,
          projectId: resolvedProject.id,
        });
        promoteChatClientSession({
          fromKey: sessionKey,
          toKey: targetSessionKey,
          chatId: currentChatId,
          projectId: resolvedProject.id,
          aiModel: effectiveModel,
          chatPermissionMode: permissionMode,
          thinkingMode,
          desktopPlatform,
          getHeaders: getAuthHeaders,
        });

        const handoffMessages = buildRouteHandoffMessages();
        if (handoffMessages.length > 0) {
          savePendingChatRouteHandoff({
            chatId: currentChatId,
            projectId: resolvedProject.id,
            messages: handoffMessages,
          });
        }

        router.replace(
          `/projects/${encodeURIComponent(resolvedProject.id)}/chat/${encodeURIComponent(currentChatId)}`
        );
      }

      toast.success(
        resolvedProject.created
          ? `Added ${resolvedProject.name} to Projects.`
          : `Using existing project ${resolvedProject.name}.`
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to choose a workspace folder."
      );
    }
  }, [
    activeChatId,
    buildRouteHandoffMessages,
    chatId,
    desktopPlatform,
    effectiveModel,
    getAuthHeaders,
    permissionMode,
    router,
    sessionKey,
    thinkingMode,
    user,
  ]);

  const {
    messages,
    setMessages,
    sendMessage,
    stop,
    status,
    error,
    regenerate,
    addToolOutput,
    addToolApprovalResponse,
  } = useChat<ChatMessage>({
    chat: chatSession.chat,
  });

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const displayMessages = useMemo(
    () => dedupeMessagesForDisplay(messages),
    [messages]
  );
  const assistantReactionsByUserId = useMemo(() => {
    const reactions = new Map<string, string>();
    let latestUserId: string | null = null;
    for (const msg of displayMessages) {
      const meta = asRecord(msg.metadata);
      if (msg.role === "user") {
        latestUserId = msg.id;
        if (typeof meta?.assistantReaction === "string" && meta.assistantReaction.trim()) {
          reactions.set(msg.id, meta.assistantReaction);
        }
      } else if (msg.role === "assistant") {
        const reaction = typeof meta?.userMessageReaction === "string" ? meta.userMessageReaction : null;
        if (reaction) {
          const targetId =
            typeof meta?.userMessageId === "string" && meta.userMessageId.trim()
              ? meta.userMessageId
              : latestUserId;
          if (targetId) {
            reactions.set(targetId, reaction);
          }
        }
      }
    }
    return reactions;
  }, [displayMessages]);
  // What this user already sent in the open chat, for Up-arrow recall in the composer.
  const sentHistory = useMemo(
    () =>
      messages
        .filter((message) => message.role === "user")
        .map((message) => getMessageContent(message as ChatMessage).trim())
        .filter((text, index, all) => text !== "" && text !== all[index - 1]),
    [messages]
  );

  const tokenUsage = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message?.role !== "assistant") {
        continue;
      }

      const messageTokenUsage = getMessageTokenUsage(message);
      if (messageTokenUsage) {
        return messageTokenUsage;
      }
    }

    return buildChatTokenUsageMetadata({
      providerModel: resolveChatProviderModel(effectiveModel),
      maxOutputTokens: DEFAULT_CHAT_MAX_OUTPUT_TOKENS,
    });
  }, [effectiveModel, messages]);

  const lastTurnDurationMs = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message?.role !== "assistant") {
        continue;
      }

      const duration = getMessageDurationMs(message);
      if (duration !== null) {
        return duration;
      }
    }

    return null;
  }, [messages]);

  const latestBrowserToolOutput = useMemo(() => {
    const allParts = messages.flatMap((m) => m.parts ?? []);
    const browserParts = allParts.filter((p) => {
      const part = asRecord(p);
      if (!part || typeof part.type !== "string") return false;
      const type = part.type;
      if (!type.startsWith("tool-") && type !== "dynamic-tool") return false;
      const name = typeof part.toolName === "string" ? part.toolName : type.replace("tool-", "");
      return name === "runBrowserTask" || name === "controlBrowserSession";
    });
    if (browserParts.length === 0) return null;
    const lastPart = asRecord(browserParts[browserParts.length - 1]);
    return asRecord(lastPart?.output) ?? asRecord(lastPart?.result);
  }, [messages]);

  const activeBrowserSessionId =
    typeof latestBrowserToolOutput?.browserSessionId === "string"
      ? latestBrowserToolOutput.browserSessionId
      : undefined;

  useEffect(() => {
    if (!latestBrowserToolOutput) {
      return;
    }

    const evidenceId = getBrowserTaskEvidenceId(latestBrowserToolOutput);
    const evidencePrompt = buildBrowserTaskEvidencePrompt(
      latestBrowserToolOutput,
      desktopScope
    );
    if (
      !evidenceId ||
      !evidencePrompt ||
      summarizedBrowserTaskIdsRef.current.has(evidenceId)
    ) {
      return;
    }

    summarizedBrowserTaskIdsRef.current.add(evidenceId);
    const screenshotFile = dataUrlToFile(
      getBrowserTaskScreenshotDataUrl(latestBrowserToolOutput),
      `rearvy-browser-${evidenceId}.png`
    );
    void sendMessage(
      screenshotFile
        ? { text: evidencePrompt, files: createFileList([screenshotFile]) }
        : { text: evidencePrompt }
    );
  }, [desktopScope, latestBrowserToolOutput, sendMessage]);

  useEffect(() => {
    if (!activeBrowserSessionId) {
      return;
    }

    let isActive = true;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const fetchBrowserSessionEvidence = async () => {
      if (summarizedBrowserTaskIdsRef.current.has(activeBrowserSessionId)) {
        if (intervalId) {
          clearInterval(intervalId);
          intervalId = null;
        }
        return;
      }

      try {
        const token = await getIdToken();
        if (!isActive || !token) {
          return;
        }

        const response = await fetch(`/api/browser/sessions/${activeBrowserSessionId}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (!isActive || !response.ok) {
          return;
        }

        const session = asRecord(await response.json().catch(() => null));
        if (!session) {
          return;
        }

        const evidenceId = getBrowserTaskEvidenceId(session) ?? activeBrowserSessionId;
        const evidencePrompt = buildBrowserTaskEvidencePrompt({
          ...session,
          browserSessionId: evidenceId,
        }, desktopScope);
        if (!evidencePrompt || summarizedBrowserTaskIdsRef.current.has(evidenceId)) {
          return;
        }

        summarizedBrowserTaskIdsRef.current.add(evidenceId);
        const screenshotFile = dataUrlToFile(
          getBrowserTaskScreenshotDataUrl(session),
          `rearvy-browser-${evidenceId}.png`
        );
        void sendMessage(
          screenshotFile
            ? { text: evidencePrompt, files: createFileList([screenshotFile]) }
            : { text: evidencePrompt }
        );
        if (intervalId) {
          clearInterval(intervalId);
          intervalId = null;
        }
      } catch (error) {
        log.warn("Failed to fetch browser evidence:", error);
      }
    };

    void fetchBrowserSessionEvidence();
    intervalId = setInterval(() => {
      void fetchBrowserSessionEvidence();
    }, 2500);

    return () => {
      isActive = false;
      if (intervalId) {
        clearInterval(intervalId);
      }
    };
  }, [activeBrowserSessionId, desktopScope, sendMessage]);

  const syncDesktopAutomationState = useCallback((nextState: unknown) => {
    const computer = asRecord(nextState);
    if (computer?.source === "agent-s") {
      if (computer.chatId !== (activeChatId || chatId)) return;
      const active = ["starting", "running", "paused", "pending-approval"].includes(String(computer.state));
      setHasActiveDesktopWorkflow(active);
      if (active && activeDesktopWorkflowIdRef.current !== computer.workflowId) {
        activeDesktopWorkflowIdRef.current = String(computer.workflowId);
      }
      return;
    }
    const workflowId = getDesktopWorkflowStateId(nextState);
    const evidencePrompt = buildDesktopWorkflowEvidencePrompt(nextState, desktopScope);
    const isWorkflowFromThisChat = Boolean(
      workflowId && startedDesktopWorkflowIdsRef.current.has(workflowId)
    );

    if (
      workflowId &&
      evidencePrompt &&
      isWorkflowFromThisChat &&
      !summarizedDesktopWorkflowIdsRef.current.has(workflowId)
    ) {
      summarizedDesktopWorkflowIdsRef.current.add(workflowId);
      const screenshotFile = dataUrlToFile(
        getDesktopWorkflowScreenshotDataUrl(nextState),
        `rearvy-workflow-${workflowId}.png`
      );
      void sendMessage(
        screenshotFile
          ? { text: evidencePrompt, files: createFileList([screenshotFile]) }
          : { text: evidencePrompt }
      );
    }

    const activeWorkflowId = getActiveDesktopWorkflowStateId(nextState);
    const isActiveWorkflowFromThisChat = Boolean(
      activeWorkflowId && startedDesktopWorkflowIdsRef.current.has(activeWorkflowId)
    );
    setHasActiveDesktopWorkflow(isActiveWorkflowFromThisChat);

    if (!activeWorkflowId || !isActiveWorkflowFromThisChat) {
      activeDesktopWorkflowIdRef.current = null;
      return;
    }

    if (activeDesktopWorkflowIdRef.current !== activeWorkflowId) {
      activeDesktopWorkflowIdRef.current = activeWorkflowId;
    }
  }, [desktopScope, sendMessage, activeChatId, chatId]);

  useEffect(() => {
    const pref = readBrowserWorkspacePreference(browserWorkspaceStorageKey);
    if (pref && latestBrowserToolOutput) {
      setIsBrowserPaneOpen(true);
    }
  }, [latestBrowserToolOutput, browserWorkspaceStorageKey]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    let isActive = true;
    let unsubscribeStateChange: (() => void) | undefined;

    const checkAutomationBridge = () => {
      const automation = window.electron?.automation;

      unsubscribeStateChange?.();
      unsubscribeStateChange = automation?.onStateChange?.((nextState: unknown) => {
        if (isActive) {
          syncDesktopAutomationState(nextState);
        }
      });

      if (!automation?.getState) {
        syncDesktopAutomationState(null);
        return;
      }

      void getComputerTaskState().then(computer => computer || automation.getState())
        .then((nextState) => {
          if (isActive) {
            syncDesktopAutomationState(nextState);
          }
        })
        .catch((error) => {
          log.warn("Failed to read desktop automation state:", error);
        });
    };

    checkAutomationBridge();
    window.addEventListener("rearvy-electron-ready", checkAutomationBridge as EventListener);
    window.addEventListener("focus", checkAutomationBridge);

    return () => {
      isActive = false;
      unsubscribeStateChange?.();
      window.removeEventListener("rearvy-electron-ready", checkAutomationBridge as EventListener);
      window.removeEventListener("focus", checkAutomationBridge);
    };
  }, [syncDesktopAutomationState]);


  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const automation = window.electron?.automation;
    if (!automation?.startWorkflow) {
      return;
    }

    const workflows = getDesktopWorkflowHandoffs(messages);
    if (workflows.length === 0) {
      return;
    }

    for (const workflow of workflows) {
      if (startedDesktopWorkflowIdsRef.current.has(workflow.id)) {
        continue;
      }

      startedDesktopWorkflowIdsRef.current.add(workflow.id);
      activeDesktopWorkflowIdRef.current = workflow.id;
      setHasActiveDesktopWorkflow(true);

      void automation.startWorkflow(workflow)
        .then((result) => {
          if (result?.state) {
            syncDesktopAutomationState(result.state);
          }

          if (result?.success === false || result?.ok === false) {
            const errorMessage: string = result.error || result.reason || "";

            // If the executor wasn't ready yet (e.g. bridge still initialising),
            // un-track this workflow ID so the effect can retry it the next time
            // the bridge fires rearvy-electron-ready or messages change.
            const isExecutorNotReady =
              errorMessage.toLowerCase().includes("executor not initialized") ||
              errorMessage.toLowerCase().includes("not initialized");

            if (isExecutorNotReady) {
              startedDesktopWorkflowIdsRef.current.delete(workflow.id);
              // Don't toast — the retry will happen silently on reconnect.
              return;
            }

            if (!result.state) {
              syncDesktopAutomationState(null);
            }
            toast.error(errorMessage || "Desktop workflow could not be started.");
            return;
          }

          toast.success(
            workflow.requiresApproval
              ? `${workflow.name} is ready for approval.`
              : `${workflow.name} started.`
          );
        })
        .catch((error) => {
          // On a hard IPC failure (bridge crash, Electron not available) also
          // un-track so the next bridge-ready event will retry.
          startedDesktopWorkflowIdsRef.current.delete(workflow.id);
          syncDesktopAutomationState(null);
          toast.error(error instanceof Error ? error.message : String(error));
        });
    }
  }, [messages, syncDesktopAutomationState]);


  useEffect(() => {
    if (!error) {
      hasRecoveredMissingChatRef.current = false;
      return;
    }

    const errorMessage = error.message.toLowerCase();
    if (!errorMessage.includes("chat not found")) {
      return;
    }

    if (hasRecoveredMissingChatRef.current) {
      return;
    }

    hasRecoveredMissingChatRef.current = true;
    persistPendingRouteHandoff();
    setActiveChatId(undefined);

    const fallbackPath = projectId
      ? `/projects/${projectId}`
      : `/chat/new?fresh=${Date.now()}`;
    router.replace(fallbackPath);
  }, [error, persistPendingRouteHandoff, projectId, router]);

  useEffect(() => {
    return () => {
      if (status !== "submitted" && status !== "streaming") {
        return;
      }

      persistPendingRouteHandoff();
    };
  }, [persistPendingRouteHandoff, status]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const handleBeforeUnload = () => {
      if (status !== "submitted" && status !== "streaming") {
        return;
      }

      persistPendingRouteHandoff();
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [persistPendingRouteHandoff, status]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    let shouldNotify = false;
    for (const id of getSavedMemoryIds(messages)) {
      if (seenMemorySaveIdsRef.current.has(id)) {
        continue;
      }

      seenMemorySaveIdsRef.current.add(id);
      shouldNotify = true;
    }

    if (shouldNotify) {
      window.dispatchEvent(new CustomEvent(MEMORY_UPDATED_EVENT));
    }
  }, [messages]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    let shouldNotify = false;
    for (const message of messages) {
      const metadata = message.metadata as
        | { autoSavedMemoryId?: unknown }
        | undefined;

      if (typeof metadata?.autoSavedMemoryId !== "string") {
        continue;
      }

      if (seenMemorySaveIdsRef.current.has(metadata.autoSavedMemoryId)) {
        continue;
      }

      seenMemorySaveIdsRef.current.add(metadata.autoSavedMemoryId);
      shouldNotify = true;
    }

    if (shouldNotify) {
      window.dispatchEvent(new CustomEvent(MEMORY_UPDATED_EVENT));
    }
  }, [messages]);

  const isLoading = status === "submitted" || status === "streaming";
  const latestMessage = messages[messages.length - 1];
  const hasLatestAssistantReasoning = latestMessage?.role === "assistant" &&
    (latestMessage.parts ?? []).some((part) => {
      if (part.type === "reasoning") {
        const reasoningPart = asRecord(part);
        const reasoning = reasoningPart?.text || reasoningPart?.reasoning;
        return typeof reasoning === "string" && Boolean(reasoning.trim());
      }

      return isTextPart(part) &&
        Boolean(extractReasoningAndContent(sanitizeAssistantText(part.text)).reasoning);
    });
  const showProcessingStatus = isLoading && !hasLatestAssistantReasoning;

  // Track browser drive loop state via CustomEvents dispatched by BrowserLiveViewer
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleDriveStep = (event: Event) => {
      const detail = (event as CustomEvent<{ status: string; action?: string }>).detail;
      if (!detail) return;

      if (detail.status === "running" || detail.status === "approval_required") {
        setIsBrowserDriving(true);
        setBrowserDriveStep(detail.action ?? "Working on browser");
      } else if (detail.status === "done") {
        setIsBrowserDriving(false);
        setBrowserDriveStep(null);
      }
    };

    window.addEventListener("rearvy:browser-drive-step", handleDriveStep);
    return () => window.removeEventListener("rearvy:browser-drive-step", handleDriveStep);
  }, []);

  // When browser session goes away (new task), reset drive state
  useEffect(() => {
    if (!activeBrowserSessionId) {
      setIsBrowserDriving(false);
      setBrowserDriveStep(null);
    }
  }, [activeBrowserSessionId]);

  // A guess at the user's next message, shown as the composer placeholder. One
  // small request per finished reply; never while a reply is streaming or failed.
  const [nextSuggestion, setNextSuggestion] = useState<{ forId: string; text: string } | null>(null);
  const lastMessageId = messages[messages.length - 1]?.id;
  const lastMessageRole = messages[messages.length - 1]?.role;
  useEffect(() => {
    if (desktopProvider(effectiveModel) || !user || !lastMessageId || lastMessageRole !== "assistant" || isLoading || error) return;
    const turns = messages
      .filter((message) => message.role === "user" || message.role === "assistant")
      .slice(-4)
      .map((message) => ({
        role: message.role as "user" | "assistant",
        text: getMessageContent(message as ChatMessage).trim().slice(0, 2800),
      }))
      .filter((turn) => turn.text !== "");
    if (turns.length < 2 || turns[turns.length - 1].role !== "assistant") return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const token = await getIdToken();
        if (!token) return;
        const response = await fetch("/api/ai/suggest-next", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ turns }),
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = (await response.json()) as { suggestion?: unknown };
        if (typeof data.suggestion === "string" && data.suggestion) {
          setNextSuggestion({ forId: lastMessageId, text: data.suggestion });
        }
      } catch {
        // A missing suggestion is fine; the default placeholder stays.
      }
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // Keyed on the finished reply only; `messages` is read when it fires.
  }, [lastMessageId, lastMessageRole, isLoading, error, user, effectiveModel]);
  const activeSuggestion =
    nextSuggestion && nextSuggestion.forId === lastMessageId && !isLoading && !error
      ? nextSuggestion.text
      : undefined;
  const staffingPaused = useRef(false);
  const [paused, setPaused] = useState(false);
  const staffingTask = useRef<AbortController | null>(null);
  const [staffingStatus, setStaffingStatus] = useState("");
  useEffect(() => () => { staffingTask.current?.abort(); }, [chatId, user?.uid]);
  const effectiveIsLoading = isLoading || isBrowserDriving || !!staffingStatus;
  const pendingQuestion = useMemo(
    () => (isLoading ? null : findPendingAskUserQuestion(messages)),
    [isLoading, messages]
  );

  const handleToolOutput = useCallback(
    async (params: { tool: string; toolCallId: string; output: unknown }) => {
      const submitToolOutput = addToolOutput as DynamicToolOutputSubmitter;
      await submitToolOutput({
        tool: params.tool,
        toolCallId: params.toolCallId,
        output: params.output,
      });
    },
    [addToolOutput]
  );

  const handleToolApprovalResponse = useCallback(
    async (params: { id: string; approved: boolean; reason?: string }) => {
      await addToolApprovalResponse(params);
    },
    [addToolApprovalResponse]
  );

  const dispatchMessage = useCallback(
    async (message: PendingOutgoingMessage) => {
      const last = messages.at(-1);
      const previous = last?.role === "assistant" ? resultId(last.parts.filter(p => p.type === "text").map(p => p.text).join("")) : undefined;
      if (staffingIntent(message.text,previous)) {
        if (staffingTask.current) return;
        const task = new AbortController();
        staffingTask.current = task;
        try {
          const text = await staffingRequest(message.text, message.files, previous, task.signal, setStaffingStatus, async () => {
            while (staffingPaused.current && !task.signal.aborted) await new Promise(resolve => setTimeout(resolve, 200));
          });
          if (!task.signal.aborted) await sendMessage({text});
        } catch (err) {
          if (!task.signal.aborted) {
            toast.error(err instanceof Error ? err.message : "Staffing unavailable.");
            setInput(message.text);
          }
        } finally {
          staffingPaused.current = false;
          setPaused(false);
          staffingTask.current = null;
          setStaffingStatus("");
        }
        return;
      }
      const preparedMessage = await attachScreenCaptureIfRequested(message);
      const trimmedText = preparedMessage.text.trim();
      const pdf = !!preparedMessage.attachmentText && preparedMessage.files.some(isPdfAttachment);
      const outgoingFiles = pdf ? preparedMessage.files.filter(file => !isPdfAttachment(file)) : preparedMessage.files;

      const hasFiles = outgoingFiles.length > 0;
      const files = hasFiles ? createFileList(outgoingFiles) : null;

      scrollFollow.resume();

      if (files || pdf) {
        const attachmentText = preparedMessage.attachmentText;
        const hosted = process.env.NEXT_PUBLIC_DESKTOP_BUILD === "true" || process.env.NEXT_PUBLIC_REARVY_EDGE_CHAT === "1";
        const text = hosted && pdf && attachmentText ? hostedDocumentPrompt(trimmedText, attachmentText)
          : trimmedText || (attachmentText ? "Read the attached document." : undefined);
        sendMessage(files ? { files, text } : { text: text || "Read the attached document." },
          attachmentText && !hosted ? { body: { attachmentText } } : undefined);
        return;
      }

      sendMessage({
        text: trimmedText,
      });
    },
    [scrollFollow, sendMessage, messages]
  );

  useEffect(() => {
    const handlePromptEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string; files?: File[] }>).detail;
      if (detail?.text) {
        void dispatchMessage({
          text: detail.text,
          files: detail.files || [],
        });
      }
    };

    window.addEventListener("rearvy:send-chat-prompt", handlePromptEvent);
    return () => {
      window.removeEventListener("rearvy:send-chat-prompt", handlePromptEvent);
    };
  }, [dispatchMessage]);

  useEffect(() => {
    const nextChatId = getLatestResolvedChatId(messages);
    if (!nextChatId) {
      return;
    }

    if (nextChatId && !chatId) {
      const targetSessionKey = getChatSessionKey({
        chatId: nextChatId,
        projectId: projectId ?? null,
      });

      promoteChatClientSession({
        fromKey: sessionKey,
        toKey: targetSessionKey,
        chatId: nextChatId,
        projectId: projectId ?? null,
        aiModel: effectiveModel,
        chatPermissionMode: permissionMode,
        thinkingMode,
        desktopPlatform,
        getHeaders: getAuthHeaders,
      });
    }

    activateChatId(nextChatId);
  }, [
    activateChatId,
    chatId,
    effectiveModel,
    getAuthHeaders,
    messages,
    permissionMode,
    thinkingMode,
    desktopPlatform,
    projectId,
    sessionKey,
  ]);

  useEffect(() => {
    if (isLoading || queuedMessages.length === 0) {
      return;
    }

    const [nextMessage] = queuedMessages;
    if (!nextMessage) {
      return;
    }

    setQueuedMessages((currentQueue) => currentQueue.slice(1));
    void dispatchMessage(nextMessage);
  }, [dispatchMessage, isLoading, queuedMessages]);

  useEffect(() => {
    if (isLoading || queuedMessages.length > 0) {
      return;
    }

    const pendingRouteChatId = pendingRouteChatIdRef.current;
    if (!pendingRouteChatId) {
      return;
    }

    pendingRouteChatIdRef.current = null;
    navigateToChat(pendingRouteChatId);
  }, [isLoading, navigateToChat, queuedMessages.length]);

  useEffect(() => {
    if (isLoading || error || queuedMessages.length > 0 || messages.length === 0) {
      return;
    }

    const lastMessage = messages[messages.length - 1];
    if (!lastMessage || lastMessage.role !== "user") {
      return;
    }

    const recoveryKey = lastMessage.id || "latest-user-message";
    if (emptyTurnRecoveryAttemptedRef.current.has(recoveryKey)) {
      return;
    }

    emptyTurnRecoveryAttemptedRef.current.add(recoveryKey);
    log.warn("Detected empty assistant turn; retrying once", {
      messageId: lastMessage.id,
      chatId: activeChatId ?? chatId ?? null,
    });
    regenerate();
  }, [
    activeChatId,
    chatId,
    error,
    isLoading,
    messages,
    queuedMessages.length,
    regenerate,
  ]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) {
      return;
    }

    if (messages.length === 0) {
      container.scrollTop = 0;
      scrollFollow.resume();
      return;
    }

    if (scrollFollow.shouldFollowOutput()) {
      scrollToBottom();
    }
  }, [messages, scrollFollow, scrollToBottom]);

  useEffect(() => {
    scrollFollow.resume();
  }, [activeChatId, scrollFollow]);

  // Continue chat as project states
  const [isContinueProjectOpen, setIsContinueProjectOpen] = useState(false);
  const [continueProjectName, setContinueProjectName] = useState("");
  const [continueProjectDesc, setContinueProjectDesc] = useState("");
  const [isCreatingProject, setIsCreatingProject] = useState(false);

  const triggerContinueProject = useCallback(
    (initialName?: string) => {
      const firstUserMessage = messages.find((message) => message.role === "user");
      const firstUserMsg = firstUserMessage ? getMessageContent(firstUserMessage) : "";
      const cleanFirstMsg = firstUserMsg
        .slice(0, 40)
        .replace(/[^a-zA-Z0-9\s_-]/g, "")
        .trim();
      const defaultName =
        initialName ||
        cleanFirstMsg ||
        `Project ${new Date().toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
        })}`;
      setContinueProjectName(defaultName);
      setContinueProjectDesc(`Project created from Rearvy conversation context.`);
      setIsContinueProjectOpen(true);
    },
    [messages]
  );

  const executeCreateProject = useCallback(async () => {
    const projectName = continueProjectName.trim() || "New Project";
    setIsCreatingProject(true);
    try {
      let createdPath = "";
      let isLocalSuccess = false;

      // 1. Try Local Project Creation on Computer if on Desktop
      if (typeof window !== "undefined" && window.electron?.workspace?.createProject) {
        try {
          const localResult = await window.electron.workspace.createProject({
            projectName,
            description: continueProjectDesc || `Project created from Rearvy chat.`,
          });
          if (localResult?.ok) {
            createdPath = localResult.path;
            isLocalSuccess = true;
            window.dispatchEvent(new CustomEvent("rearvy:workspace:refresh"));
          }
        } catch (localErr) {
          log.warn("Local project creation skipped or failed:", localErr);
        }
      }

      // 2. Cloud Project creation in Firestore if logged in
      let newProjectId = projectId || "";
      if (user) {
        try {
          const token = await user.getIdToken();
          const response = await fetch(chatApi("/api/dashboard/projects"), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              name: projectName,
              description: continueProjectDesc || null,
            }),
          });
          const data = await response.json().catch(() => null);
          if (response.ok && data?.id) {
            newProjectId = data.id;
            const currentChatId = activeChatId ?? chatId;
            if (currentChatId) {
              await fetch(chatApi(`/api/dashboard/chats/${encodeURIComponent(currentChatId)}`), {
                method: "PATCH",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ action: "move", projectId: newProjectId }),
              });
            }
          }
        } catch (cloudErr) {
          log.warn("Cloud project creation fallback error:", cloudErr);
        }
      }

      setIsContinueProjectOpen(false);

      if (isLocalSuccess) {
        toast.success(`Created local project on computer: ${createdPath}`);
      } else {
        toast.success(`Created project "${projectName}" in workspace.`);
      }

      // Send a follow-up prompt into the conversation to let AI and user know
      const projectLocationText = isLocalSuccess ? `local directory "${createdPath}"` : "workspace";
      const followUpPrompt = `[System Notice: The user has continued this conversation as a new project named "${projectName}" located at ${projectLocationText}. Please acknowledge the new project context, summarize the goals discussed so far, and outline the first concrete execution steps for this project.]`;

      void sendMessage({
        text: followUpPrompt,
      });

      // If new project ID created and not in it, navigate to project chat route
      if (newProjectId && (!projectId || projectId !== newProjectId)) {
        const currentChatId = activeChatId ?? chatId;
        if (currentChatId) {
          router.push(`/projects/${encodeURIComponent(newProjectId)}/chat/${encodeURIComponent(currentChatId)}`);
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create project");
    } finally {
      setIsCreatingProject(false);
    }
  }, [
    continueProjectName,
    continueProjectDesc,
    user,
    projectId,
    activeChatId,
    chatId,
    router,
    sendMessage,
  ]);

  const [motion, setMotion] = useState<MotionJob | null>(null);
  const motionSession = JSON.stringify([sessionKey, user?.uid]);
  const currentComputer = computerTask?.session === motionSession ? computerTask : null;
  const inlineSession = activeBrowserSessionId && !currentComputer && !isBrowserPaneOpen &&
    hiddenSession !== activeBrowserSessionId && latestBrowserToolOutput?.status !== "closed" &&
    latestBrowserToolOutput?.status !== "failed" ? activeBrowserSessionId : null;
  useEffect(() => {
    if (computerTask && !currentComputer) setComputerTask(null);
  }, [computerTask, currentComputer]);
  const currentMotion = motion?.session === motionSession ? motion : null;
  useEffect(() => {
    if (motion && !currentMotion) setMotion(null);
  }, [motion, currentMotion]);

  const handleSend = useCallback(
    async (text: string, files?: File[], attachmentText?: string) => {
      const trimmedText = text.trim();
      const normalizedFiles = files?.length ? files : [];
      const hasFiles = normalizedFiles.length > 0;
      if (!trimmedText && !hasFiles) return;

      if (currentMotion && !hasFiles && !pendingQuestion && motionRevision(trimmedText)) {
        setMotion({...currentMotion,revision:{id:crypto.randomUUID(),text:trimmedText}});
        setInput("");
        scrollFollow.resume();
        requestAnimationFrame(scrollToBottom);
        return;
      }
      if (!pendingQuestion && motionRequest(trimmedText)) {
        setMotion({ id: crypto.randomUUID(), session: motionSession, text: trimmedText, files: normalizedFiles });
        setInput("");
        scrollFollow.resume();
        requestAnimationFrame(scrollToBottom);
        return;
      }

      if (desktopProvider(effectiveModel)) {
        if (hasFiles || attachmentText) return void toast.error("Connected models support text only.");
        if (isLoading) return void toast.error("Wait for the current reply to finish.");
        setInput("");
        scrollFollow.resume();
        await sendMessage({ text: trimmedText });
        return;
      }

      if (!isLoading && staffingIntent(trimmedText)) {
        if (staffingTask.current) return;
        setInput("");
        scrollFollow.resume();
        void dispatchMessage({ text: trimmedText, files: normalizedFiles, attachmentText });
        return;
      }

      const answer = window.electron?.system?.deviceFact;
      const fact = !hasFiles && !pendingQuestion && !isLoading && answer && localDeviceIntent(trimmedText);
      if (fact && answer) {
        void answerDeviceQuestion(chatSession.chat, trimmedText, () => answer(fact));
        setInput("");
        scrollFollow.resume();
        requestAnimationFrame(scrollToBottom);
        return;
      }

      // Detect "continue this as a new project" intent
      const projectIntentMatch = trimmedText.match(
        /(?:continue\s+(?:this\s+)?as\s+(?:a\s+)?new\s+project|make\s+(?:this\s+)?(?:into\s+)?(?:a\s+)?(?:new\s+)?project|convert\s+(?:this\s+)?(?:chat\s+)?(?:to\s+|into\s+)?(?:a\s+)?(?:new\s+)?project|create\s+(?:a\s+)?(?:new\s+)?project\s+from\s+this)(?:\s+(?:called|named)\s+["']?([^"'\n\r.]+)["']?)?/i
      );

      if (projectIntentMatch && !hasFiles) {
        const customName = projectIntentMatch[1]?.trim();
        triggerContinueProject(customName);
        setInput("");
        return;
      }

      if (!hasFiles && !pendingQuestion && !isLoading && shouldOfferComputer(trimmedText)) {
        if (currentComputer) {
          toast.message("Use the open computer or close it before starting another task.");
          return;
        }
        setComputerTask({ session: motionSession, text: trimmedText });
        setInput("");
        scrollFollow.resume();
        requestAnimationFrame(scrollToBottom);
        return;
      }

      const nextMessage = await attachScreenCaptureIfRequested({
        text: trimmedText,
        files: normalizedFiles,
        attachmentText,
      });

      if (isLoading) {
        setQueuedMessages((currentQueue) => [...currentQueue, nextMessage]);
        setInput("");
        return;
      }

      // While Rearvy waits on a question, text typed in the chat box is the
      // reply to it. Messages with files still go out as a new turn.
      if (pendingQuestion && nextMessage.files.length === 0) {
        setInput("");
        scrollFollow.resume();
        try {
          await handleToolOutput({
            tool: ASK_USER_TOOL_NAME,
            toolCallId: pendingQuestion.toolCallId,
            output: buildTypedAskUserResponse(
              trimmedText,
              pendingQuestion.choices
            ),
          });
        } catch (error) {
          setInput(text);
          toast.error(
            error instanceof Error ? error.message : "Could not send reply."
          );
        }
        return;
      }

      void dispatchMessage(nextMessage);
      setInput("");
    },
    [
      dispatchMessage,
      handleToolOutput,
      effectiveModel,
      sendMessage,
      chatSession,
      isLoading,
      currentComputer,
      currentMotion,
      pendingQuestion,
      scrollFollow,
      triggerContinueProject,
      motionSession,
      scrollToBottom,
    ]
  );

  const handleTemplateClick = (prompt: string) => {
    handleSend(prompt);
  };

  const resolvedMessageChatId = activeChatId ?? chatId;

  const handleReactMessage = useCallback(
    async (messageId: string, reaction: string | null) => {
      setMessages((currentMessages) =>
        currentMessages.map((msg) => {
          if (msg.id !== messageId) return msg;
          const existingMeta = asRecord(msg.metadata) ?? {};
          const nextMeta = { ...existingMeta };
          if (reaction) {
            nextMeta.userReaction = reaction;
          } else {
            delete nextMeta.userReaction;
          }
          return {
            ...msg,
            metadata: nextMeta as ChatMessage["metadata"],
          };
        })
      );

      if (!resolvedMessageChatId || !user) return;
      try {
        const token = await user.getIdToken();
        if (!token) return;
        await fetch(chatApi(`/api/dashboard/chats/${encodeURIComponent(resolvedMessageChatId)}`), {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            action: "react",
            messageId,
            reaction,
          }),
        });
      } catch (err) {
        log.warn("Could not persist message reaction:", err);
      }
    },
    [resolvedMessageChatId, setMessages, user]
  );

  return (
    <>
      {/* Fixed top banner shown when Rearvy is autonomously controlling the desktop or browser */}
      <ComputerUseBanner
        isDesktopActive={hasActiveDesktopWorkflow}
        isBrowserActive={isBrowserDriving}
        stepLabel={isBrowserDriving ? browserDriveStep : null}
        onStop={stop}
      />

      <div
        className={
          "flex flex-1 min-h-0 flex-col overflow-hidden lg:flex-row"
        }
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Messages */}
          <div
            ref={scrollRef}
            onWheelCapture={handleWheelCapture}
            onTouchStartCapture={pauseAutoScroll}
            onKeyDownCapture={handleScrollKeyCapture}
            onScroll={updateAutoScrollPreference}
            className="custom-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            <div className="mx-auto flex w-full max-w-[90rem] flex-col gap-8 px-3 pb-10 pt-8 sm:px-6 sm:pt-10 lg:px-8 xl:px-10">
              {messages.length > 1 && !projectId ? (
                <div className="-mb-4 flex items-center justify-between border-b border-border/40 pb-2">
                  <div className="text-xs text-muted-foreground">
                    General conversation
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => triggerContinueProject()}
                    className="h-7 gap-1.5 rounded-[8px] text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <FolderKanban className="h-3.5 w-3.5 text-primary" />
                    <span>Continue as new project</span>
                  </Button>
                </div>
              ) : null}

              {latestBrowserToolOutput && !isBrowserPaneOpen && !inlineSession && !currentComputer ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-border/70 bg-card/70 px-4 py-3 shadow-sm">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                      <Image
                        src="/favicon.png?v=20260529a"
                        alt="Rearvy"
                        width={16}
                        height={16}
                        className="h-4 w-4 rounded object-cover"
                      />
                      <span>App browser activity is available</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      View the browser stream Rearvy used for this workflow.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setIsBrowserPaneOpen(true);
                      writeBrowserWorkspacePreference(
                        browserWorkspaceStorageKey,
                        true
                      );
                    }}
                  >
                    Show activity
                  </Button>
                </div>
              ) : null}

              {hasActiveDesktopWorkflow && !isDesktopWorkspaceOpen ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-violet-500/30 bg-violet-500/10 px-4 py-3 shadow-sm">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                      <Monitor className="h-4 w-4 text-violet-400" />
                      <span>Desktop workspace is hidden</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Reopen the live desktop automation stream when you need it.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsDesktopWorkspaceOpen(true)}
                  >
                    Show desktop workspace
                  </Button>
                </div>
              ) : null}

              {messages.length === 0 && !currentMotion && !currentComputer ? (
                <ChatTemplates
                  onSelect={handleTemplateClick}
                />
              ) : (
                displayMessages.map((message, index) => {
                  const meta = asRecord(message.metadata);
                  const userReaction =
                    typeof meta?.userReaction === "string" ? meta.userReaction : null;
                  const assistantReaction =
                    message.role === "user"
                      ? assistantReactionsByUserId.get(message.id) ?? null
                      : null;
                  return (
                    <Fragment key={`${user?.uid ?? "signed-out"}:${message.id}`}>
                      <MessageBubble
                        message={message}
                        requestText={replyRequest(displayMessages, index)}
                        isLoading={isLoading && message.id === messages[messages.length - 1]?.id}
                        isLatestMessage={message.id === messages[messages.length - 1]?.id}
                        chatId={resolvedMessageChatId}
                        browserCardMode={latestBrowserToolOutput && isBrowserPaneOpen ? "details" : "full"}
                        userReaction={userReaction}
                        assistantReaction={assistantReaction}
                        onReact={handleReactMessage}
                        onToolOutput={handleToolOutput}
                        onToolApprovalResponse={handleToolApprovalResponse}
                      />
                    </Fragment>
                  );
                })
              )}

              {!isLoading && !currentComputer && !desktopProvider(effectiveModel) && lastMessageRole === "assistant" && sentHistory.length > 0 && (
                <IntegrationSuggestions key={motionSession + lastMessageId} question={sentHistory.at(-1) ?? ""}
                  reply={getMessageContent(messages[messages.length - 1] as ChatMessage)} />
              )}
              {currentComputer && <ChatComputer key={motionSession} task={currentComputer.text} close={() => setComputerTask(null)} />}
              {!currentComputer && !inlineSession && !isLoading && lastMessageRole === "assistant" &&
                !desktopProvider(effectiveModel) && sentHistory.length > 0 &&
                /\b(?:should i|may i|can i|would you like me to) use (?:your |the |a )?(?:cloud )?(?:computer|browser)\b/i.test(getMessageContent(messages[messages.length - 1] as ChatMessage)) &&
                <Button size="sm" variant="outline" className="self-start" onClick={() => {
                  setComputerTask({ session: motionSession, text: sentHistory.at(-1)! });
                  requestAnimationFrame(scrollToBottom);
                }}>Review computer use</Button>}
              {inlineSession && <ChatComputer key={inlineSession} existingSession={inlineSession} task="" close={() => setHiddenSession(inlineSession)} />}
              <MotionExports key={user?.uid} uid={user?.uid} job={currentMotion} close={() => setMotion(null)} />
              {isLoading && messages.length > 0 && messages[messages.length - 1].role === "user" && (
                <MessageBubble
                  key="pending-assistant"
                  message={{ id: "pending", role: "assistant" } as ChatMessage}
                  isLoading={true}
                  chatId={resolvedMessageChatId}
                  browserCardMode={latestBrowserToolOutput && isBrowserPaneOpen ? "details" : "full"}
                  onToolOutput={handleToolOutput}
                  onToolApprovalResponse={handleToolApprovalResponse}
                />
              )}

              {error && (
                <p role="alert" className="break-words text-[15px] leading-relaxed text-red-500">
                  {formatChatErrorMessage(error.message)}{" "}
                  <button
                    type="button"
                    onClick={() => regenerate()}
                    className="underline underline-offset-2 hover:opacity-80"
                  >
                    Retry
                  </button>
                </p>
              )}

              {(showProcessingStatus || isBrowserDriving) && (
                <div className="flex flex-col gap-2 rounded-[8px] border border-border/60 bg-card/70 p-3.5 shadow-sm backdrop-blur-sm">
                  {/* Standard AI processing row */}
                  {showProcessingStatus && (
                    <div className="flex items-center gap-2 text-sm text-foreground font-medium">
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                      <span>Processing</span>
                      {(() => {
                        const lastMessage = messages[messages.length - 1];
                        if (!lastMessage?.parts) return null;
                        const lastPart = lastMessage.parts[lastMessage.parts.length - 1];
                        const part = asRecord(lastPart);
                        if (part?.type === "tool-call" && typeof part.toolName === "string") {
                          return <span className="text-muted-foreground text-xs font-normal">— Using {part.toolName}</span>;
                        }
                        if (part?.type === "tool-result" && typeof part.toolName === "string") {
                          return <span className="text-muted-foreground text-xs font-normal">— {part.toolName} completed</span>;
                        }
                        return <span className="text-muted-foreground text-xs font-normal">— Thinking...</span>;
                      })()}
                    </div>
                  )}

                  {/* Browser drive loop live step indicator */}
                  {isBrowserDriving && (
                    <div className={showProcessingStatus ? "border-t border-border/40 pt-2" : ""}>
                      <button
                        type="button"
                        onClick={() => setIsBrowserChipExpanded((prev) => !prev)}
                        className="flex w-full items-center gap-2 text-left text-sm font-medium text-foreground hover:text-foreground/80 transition-colors"
                      >
                        <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15">
                          <Globe className="h-3 w-3 text-emerald-500 animate-pulse" />
                        </div>
                        <span className="flex-1 truncate text-xs text-emerald-400 font-semibold">
                          AI is working on the browser
                        </span>
                        {isBrowserChipExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        )}
                      </button>
                      {isBrowserChipExpanded && browserDriveStep && (
                        <p className="mt-1.5 pl-7 text-xs leading-5 text-muted-foreground truncate">
                          {browserDriveStep}
                        </p>
                      )}
                    </div>
                  )}

                </div>
              )}
            </div>
          </div>

          {/* Input */}
          <div className="shrink-0 border-t border-border/70 bg-background/85 px-3 pb-5 pt-4 backdrop-blur-xl sm:px-6">
            <TokenUsageMeter
              usage={tokenUsage}
              durationMs={lastTurnDurationMs}
              className="mb-2.5"
            />
            {staffingStatus && <div role="status" className="text-sm text-muted-foreground">{staffingStatus} {staffingStatus.startsWith("Processing") && <button type="button" className="underline" onClick={()=>{
              staffingPaused.current = !staffingPaused.current;
              setPaused(staffingPaused.current);
            }}>{paused ? "Resume" : "Pause after file"}</button>} <button type="button" className="underline" onClick={()=>staffingTask.current?.abort()}>Cancel</button></div>}
            <ChatInput
              key={motionSession}
              sentHistory={sentHistory}
              suggestion={activeSuggestion}
              input={input}
              setInput={setInput}
              onSend={handleSend}
              isLoading={effectiveIsLoading}
              queuedMessageCount={queuedMessages.length}
              onStop={stop}
              workspaceScope={desktopScope}
              onPickWorkspaceFolder={
                isClient && getDesktopWorkspaceBridge()?.pickFolder
                  ? handlePickWorkspaceFolder
                  : undefined
              }
              permissionMode={permissionMode}
              onPermissionModeChange={handlePermissionModeChange}
              placeholder={
                pendingQuestion
                  ? "Type your answer to the question above..."
                  : undefined
              }
              model={selectedModel}
              onModelChange={setSelectedModel}
              effort={reasoningEffort}
              onEffortChange={setReasoningEffort}
              speed={modelSpeed}
              onSpeedChange={setModelSpeed}
            />
          </div>
        </div>

        {isBrowserPaneOpen && activeBrowserSessionId && (

          <BrowserWorkspacePane
            sessionId={activeBrowserSessionId}
            isOpen={isBrowserPaneOpen}
            onClose={() => {
              setIsBrowserPaneOpen(false);
              writeBrowserWorkspacePreference(browserWorkspaceStorageKey, false);
            }}
          />
        )}

        {/* Presentation pane: slides appear here as they are written */}
        <PresentationWorkspacePane />

        {/* Desktop automation pane */}
        {hasActiveDesktopWorkflow && isDesktopWorkspaceOpen && (
          <DesktopWorkspacePane
            sessionId={"desktop"}
            isOpen={isDesktopWorkspaceOpen}
            onClose={() => setIsDesktopWorkspaceOpen(false)}
          />
        )}

        {/* Glims social sub-app pane */}
        {isGlimsPaneOpen && (
          <GlimsWorkspacePane
            isOpen={isGlimsPaneOpen}
            initialTab={glimsPaneTab}
            onClose={() => setIsGlimsPaneOpen(false)}
            onShareToChat={(sharedPrompt) => {
              setInput((prev) =>
                prev.trim() ? `${prev.trim()}\n\n${sharedPrompt}` : sharedPrompt
              );
            }}
          />
        )}
      </div>

      {/* Continue as New Project Dialog */}
      <Dialog open={isContinueProjectOpen} onOpenChange={setIsContinueProjectOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <FolderKanban className="h-5 w-5 text-primary" />
              Continue as New Project
            </DialogTitle>
            <DialogDescription className="text-xs">
              {typeof window !== "undefined" && window.electron?.workspace?.createProject
                ? "This will create a new project directory on your computer, initialize starter files, and open the live IDE file explorer."
                : "This will create a new project workspace, link this conversation, and organize your project files."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="continue-project-name" className="text-xs">Project Name</Label>
              <Input
                id="continue-project-name"
                value={continueProjectName}
                onChange={(e) => setContinueProjectName(e.target.value)}
                placeholder="e.g., Marketing Campaign or Next.js App"
                maxLength={100}
                className="text-xs"
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="continue-project-desc" className="text-xs">Description (Optional)</Label>
              <Input
                id="continue-project-desc"
                value={continueProjectDesc}
                onChange={(e) => setContinueProjectDesc(e.target.value)}
                placeholder="Goals, architecture, or notes from this chat..."
                maxLength={200}
                className="text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsContinueProjectOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => void executeCreateProject()}
              disabled={isCreatingProject || !continueProjectName.trim()}
            >
              {isCreatingProject ? (
                <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
              ) : (
                <FolderPlus className="mr-2 h-3.5 w-3.5" />
              )}
              Create Project
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
