"use client";

import { chatApi } from "@/lib/chat/chat-api";
import { desktopProvider, providerFetch } from "./desktop-provider";
import { Chat } from "@ai-sdk/react";
import { computerTaskDescriptor, initializeComputerUseClient, startComputerTask } from "@/lib/computer-use/client";
import { requireVoicePermission } from "@/lib/desktop/voice-permissions";
import { planScreenFollowUp, replyRequestsScreen, screenFollowUpText } from "@/lib/voice/notch/screen-request";
import { screenshotDataUrlToFile } from "./screenshot-file";
import type { ComputerTaskState } from "@/lib/computer-use/contracts";
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type UIMessage,
} from "ai";
import type { ChatModelTier } from "@/lib/ai/models";
import {
  normalizeChatPermissionMode,
  type ChatPermissionMode,
} from "@/lib/chat/permissions";
import { lastAssistantMessageIsCompleteWithClientToolCalls } from "@/lib/chat/auto-send";
import { shouldPlayChatCompletionSound } from "@/lib/chat/response-completion";
import { chatCompletionSound } from "@/lib/audio/chat-completion-sound";
import { detectDesktopLaunchIntent } from "@/lib/ai/desktop-launch-intent";
import {
  setChatActivityStatus,
  transitionChatActivityStatus,
  type ChatActivityStatus,
} from "@/lib/chat/chat-activity-status";

export type ChatMessageMetadata = {
  chatId?: string;
  assistantName?: string;
  traceStartedAt?: string;
  traceFinishedAt?: string;
  traceDurationMs?: number;
  [key: string]: unknown;
};

export type PersistentChatMessage = UIMessage<ChatMessageMetadata>;

/** Resolve in the originating session even if the user changes chats before IPC completes. */
export async function answerDeviceQuestion(
  chat: Chat<PersistentChatMessage>, question: string, read: () => Promise<string>
) {
  const id = crypto.randomUUID();
  const metadata = { localDevice: true };
  chat.messages = [...chat.messages,
    { id: crypto.randomUUID(), role: "user", metadata, parts: [{ type: "text", text: question }] },
    { id, role: "assistant", metadata, parts: [{ type: "text", text: "Checking this PC…" }] },
  ];
  const result = await read().catch(() => "I couldn’t read that on this PC.");
  chat.messages = chat.messages.map(message => message.id === id
    ? { ...message, parts: [{ type: "text", text: result }] } : message);
}

type SessionRequestState = {
  /** Set for chats that belong to a feature rather than the person's chat list (Maria). */
  surface?: "maria";
  chatId: string | null;
  projectId: string | null;
  aiModel: ChatModelTier;
  chatPermissionMode: ChatPermissionMode;
  thinkingMode: boolean;
  desktopPlatform: string | null;
  getHeaders: () => Promise<Record<string, string>>;
};

type ChatClientSession = {
  key: string;
  chat: Chat<PersistentChatMessage>;
  requestState: SessionRequestState;
  draftInput: string;
  lastTouchedAt: number;
  activityStatus: ChatActivityStatus | null;
  /** What this session last told the sidebar, so it never repeats itself. */
  publishedChatId: string | null;
  publishedActivityStatus: ChatActivityStatus | null;
  unsubscribeFromStatus: () => void;
};

const SESSION_TTL_MS = 30 * 60 * 1000;
const chatSessions = new Map<string, ChatClientSession>();
const DESKTOP_WORKFLOW_TOOL_NAMES = new Set(["planWorkflow", "executeWorkflow", "runComputerTask"]);

/**
 * Tells the sidebar how this chat's run ended. It publishes only when the chat
 * id or the status is new to the sidebar. Repeating a status the reader has
 * already seen would resurrect one they cleared by opening the chat, and it
 * would notify sidebar rows while some other component is rendering.
 */
function publishSessionActivityStatus(session: ChatClientSession) {
  const chatId = session.requestState.chatId?.trim();
  if (!chatId || !session.activityStatus) return;
  if (
    session.publishedChatId === chatId &&
    session.publishedActivityStatus === session.activityStatus
  ) {
    return;
  }
  session.publishedChatId = chatId;
  session.publishedActivityStatus = session.activityStatus;
  setChatActivityStatus(chatId, session.activityStatus);
}

function disposeChatClientSession(session: ChatClientSession) {
  session.unsubscribeFromStatus();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getMessageParts(message: unknown): unknown[] {
  if (!isRecord(message)) {
    return [];
  }

  const parts = message.parts;
  return Array.isArray(parts) ? parts : [];
}

function getToolNameFromPart(part: unknown) {
  if (!isRecord(part)) {
    return "";
  }

  if (typeof part.toolName === "string" && part.toolName.trim()) {
    return part.toolName.trim();
  }

  if (typeof part.type === "string" && part.type.startsWith("tool-")) {
    return part.type.replace("tool-", "");
  }

  return "";
}

function lastAssistantMessageIsDesktopWorkflowHandoff(messages: unknown[]) {
  const lastMessage = messages[messages.length - 1];
  if (!isRecord(lastMessage)) {
    return false;
  }

  if (lastMessage.role !== "assistant") {
    return false;
  }

  return getMessageParts(lastMessage).some((part) =>
    DESKTOP_WORKFLOW_TOOL_NAMES.has(getToolNameFromPart(part))
  );
}

export function shouldContinueChatAutomatically(messages: PersistentChatMessage[]) {
  // A look-at-screen request is answered by the surface attaching ONE screenshot and asking
  // again. Re-sending the same messages here would call the tool again with no picture, forever.
  if (replyRequestsScreen(messages.at(-1)?.role === "assistant" ? messages.at(-1)?.parts : undefined)) return false;
  return !lastAssistantMessageIsDesktopWorkflowHandoff(messages) &&
    (lastAssistantMessageIsCompleteWithClientToolCalls({ messages }) ||
      lastAssistantMessageIsCompleteWithApprovalResponses({ messages }));
}

function extractLatestUserTextFromMessages(messages: unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!isRecord(message)) {
      continue;
    }

    if (message.role !== "user") {
      continue;
    }

    if (typeof message.content === "string" && message.content.trim()) {
      return message.content.trim();
    }

    const parts = Array.isArray(message.parts) ? message.parts : [];
    const text = parts
      .filter((part): part is Record<string, unknown> & { text: string } =>
        isRecord(part) &&
        part.type === "text" &&
        typeof part.text === "string"
      )
      .map((part) => part.text.trim())
      .filter(Boolean)
      .join("\n")
      .trim();

    if (text) {
      return text;
    }
  }

  return "";
}

function extractLatestUserTextFromRequest(
  messages: unknown[],
  body: unknown
): string {
  const textFromMessages = extractLatestUserTextFromMessages(messages);
  if (textFromMessages) {
    return textFromMessages;
  }

  if (!isRecord(body)) {
    return "";
  }

  return typeof body.text === "string" && body.text.trim()
    ? body.text.trim()
    : "";
}

function pruneExpiredSessions() {
  const now = Date.now();

  for (const [key, session] of chatSessions.entries()) {
    if (session.chat.status === "submitted" || session.chat.status === "streaming") {
      continue;
    }

    if (now - session.lastTouchedAt > SESSION_TTL_MS) {
      disposeChatClientSession(session);
      chatSessions.delete(key);
    }
  }
}

export function getChatSessionKey(params: {
  chatId?: string | null;
  projectId?: string | null;
}) {
  const chatSegment = params.chatId?.trim() || "__new__";
  return params.projectId
    ? `project:${params.projectId}:chat:${chatSegment}`
    : `chat:${chatSegment}`;
}

async function followUpWithScreen(chat: Chat<PersistentChatMessage>, messages: readonly PersistentChatMessage[]) {
  const original = planScreenFollowUp(messages);
  if (!original || typeof window === "undefined" || !window.electron) return;
  const say = (text: string) => {
    chat.messages = [...chat.messages, { id: `screen_look_${Date.now()}`, role: "assistant", parts: [{ type: "text", text }] }];
  };
  try {
    await requireVoicePermission("screenContext");
    const capture = window.electron.system?.captureScreen;
    if (typeof capture !== "function") return say("I can't capture the screen from here.");
    const file = screenshotDataUrlToFile(await capture(), `rearvy-screen-${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
    if (!file) return say("I couldn't capture a readable screenshot. Please try again.");
    const attachments = new DataTransfer();
    attachments.items.add(file);
    await chat.sendMessage({ text: screenFollowUpText(original), files: attachments.files });
  } catch (error) {
    say(error instanceof Error ? error.message : "I couldn't look at your screen.");
  }
}

/**
 * Adds messages to a session's conversation on this device only, for exchanges
 * that happened outside the chat route (Maria's circle answers) but that a
 * follow-up question needs as context. The next request carries them.
 */
export function appendLocalChatExchange(
  session: Pick<ChatClientSession, "chat">,
  exchange: { user: string; assistant: string },
  now: number = Date.now()
) {
  session.chat.messages = [
    ...session.chat.messages,
    { id: `local_user_${now}`, role: "user", parts: [{ type: "text", text: exchange.user }] },
    { id: `local_assistant_${now}`, role: "assistant", parts: [{ type: "text", text: exchange.assistant }] },
  ];
}

export function getOrCreateChatClientSession(params: {
  key: string;
  surface?: "maria";
  chatId?: string | null;
  projectId?: string | null;
  aiModel: ChatModelTier;
  chatPermissionMode?: ChatPermissionMode;
  thinkingMode?: boolean;
  desktopPlatform?: string | null;
  getHeaders: () => Promise<Record<string, string>>;
  initialMessages?: PersistentChatMessage[];
}) {
  pruneExpiredSessions();

  const existing = chatSessions.get(params.key);
  if (existing) {
    existing.requestState.surface = params.surface;
    existing.requestState.chatId = params.chatId ?? null;
    existing.requestState.projectId = params.projectId ?? null;
    existing.requestState.aiModel = params.aiModel;
    existing.requestState.chatPermissionMode = normalizeChatPermissionMode(
      params.chatPermissionMode
    );
    existing.requestState.thinkingMode = params.thinkingMode === true;
    existing.requestState.desktopPlatform = params.desktopPlatform ?? null;
    existing.requestState.getHeaders = params.getHeaders;
    existing.lastTouchedAt = Date.now();
    // No publish here: React calls this while rendering ChatContainer, and
    // notifying a sidebar row from inside another component's render is a
    // setState-in-render error. The request-update effect publishes instead.

    if (
      existing.chat.messages.length === 0 &&
      params.initialMessages &&
      params.initialMessages.length > 0
    ) {
      existing.chat.messages = params.initialMessages;
    }

    return existing;
  }

  const requestState: SessionRequestState = {
    surface: params.surface,
    chatId: params.chatId ?? null,
    projectId: params.projectId ?? null,
    aiModel: params.aiModel,
    chatPermissionMode: normalizeChatPermissionMode(params.chatPermissionMode),
    thinkingMode: params.thinkingMode === true,
    desktopPlatform: params.desktopPlatform ?? null,
    getHeaders: params.getHeaders,
  };

  const chat = new Chat<PersistentChatMessage>({
    messages: params.initialMessages ?? [],
    sendAutomaticallyWhen: ({ messages }) => shouldContinueChatAutomatically(messages),
    onFinish: (event) => {
      if (shouldPlayChatCompletionSound(event, shouldContinueChatAutomatically(event.messages))) {
        chatCompletionSound.play();
      }
      // The model can ask to look at the screen (lookAtScreen). Maria's dock waits
      // for its reply and does this itself; every other chat does it here.
      if (!desktopProvider(requestState.aiModel) && params.surface !== "maria") void followUpWithScreen(chat, event.messages);
    },
    transport: new DefaultChatTransport<PersistentChatMessage>({
      api: chatApi("/api/chat"),
      fetch: providerFetch,
      prepareSendMessagesRequest: async ({
        api,
        id,
        messages: history,
        body,
        trigger,
        messageId,
      }) => {
        const messages = history.filter(message => !message.metadata?.localDevice);
        const provider = desktopProvider(requestState.aiModel);
        if (provider) {
          return { api: "rearvy-provider:" + provider, body: { messages } };
        }
        const safeBody = isRecord(body) ? body : {};
        const fallbackUserText = extractLatestUserTextFromRequest(
          messages,
          safeBody
        );
        const headers = await requestState.getHeaders();

        if (typeof window !== "undefined" && window.electron) {
          headers["x-rearvy-desktop"] = "1";
          if (window.electron.computerUse) {
            const health = await window.electron.computerUse.health().catch(() => null);
            if (health?.enabled) headers["x-rearvy-computer-use"] = "1";
          }
        }

        // Probe app availability before sending. Only runs in Electron.
        const appAvailability: Record<string, boolean> = {};
        if (typeof window !== "undefined" && window.electron?.automation?.checkAppInstalled) {
          // Extract text to detect if this turn targets a named native app
          const textToCheck = fallbackUserText ||
            extractLatestUserTextFromMessages(messages);
          if (textToCheck) {
            const launchIntent = detectDesktopLaunchIntent(textToCheck);
            const appPath =
              launchIntent?.action?.type === "launchApp"
                ? launchIntent.action.appPath
                : null;
            if (appPath && !(appPath in appAvailability)) {
              try {
                const result = await window.electron.automation.checkAppInstalled(appPath);
                appAvailability[appPath] = result.installed;
              } catch {
                // IPC failure — omit key so server defaults to allowing desktop workflow
              }
            }
          }
        }

        return {
          api,
          body: {
            id,
            messages: messages.map((message, index) => index === messages.length - 1 ? message : {
              ...message, parts: message.parts.filter(part => part.type !== "file" || part.filename !== "Rearvy-voice-note"),
            }),
            trigger,
            messageId,
            ...safeBody,
            ...(requestState.surface ? { surface: requestState.surface } : {}),
            chatId: requestState.chatId,
            projectId: requestState.projectId,
            aiModel: requestState.aiModel,
            computerApprovalUI: requestState.surface !== "maria",
            chatPermissionMode: requestState.chatPermissionMode,
            thinkingMode: requestState.thinkingMode,
            desktopPlatform: requestState.desktopPlatform,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            ...(Object.keys(appAvailability).length > 0 ? { appAvailability } : {}),
            ...(fallbackUserText ? { text: fallbackUserText } : {}),
            ...(fallbackUserText
              ? {
                  message: {
                    role: "user",
                    content: fallbackUserText,
                    parts: [{ type: "text", text: fallbackUserText }],
                  },
                }
              : {}),
          },
          headers,
        };
      },
    }),
  });

  const session: ChatClientSession = {
    key: params.key,
    chat,
    requestState,
    draftInput: "",
    lastTouchedAt: Date.now(),
    activityStatus: null,
    publishedChatId: null,
    publishedActivityStatus: null,
    unsubscribeFromStatus: () => undefined,
  };

  session.unsubscribeFromStatus = chat["~registerStatusCallback"](() => {
    const nextActivityStatus = transitionChatActivityStatus(
      session.activityStatus,
      chat.status
    );

    if (nextActivityStatus === session.activityStatus) {
      return;
    }

    session.activityStatus = nextActivityStatus;
    publishSessionActivityStatus(session);
  });

  chatSessions.set(params.key, session);
  if (typeof window !== "undefined" && window.electron?.computerUse) {
    initializeComputerUseClient();
    const observed = new Set<string>();
    const unsubscribeMessages = chat["~registerMessagesCallback"](() => {
      if (chat.status !== "streaming" && chat.status !== "submitted") return;
      const lastUserIndex = chat.messages.findLastIndex(message => message.role === "user");
      if (lastUserIndex < 0) return;
      for (const message of chat.messages.slice(lastUserIndex + 1)) for (const part of message.parts) {
        if (!("output" in part)) continue;
        const descriptor = computerTaskDescriptor(part.output);
        if (!descriptor || observed.has(descriptor.sessionId)) continue;
        observed.add(descriptor.sessionId);
        void startComputerTask(descriptor).catch(error => {
          const id = `computer_error_${descriptor.sessionId}`;
          if (!chat.messages.some(message => message.id === id)) chat.messages = [...chat.messages, { id, role: "assistant", parts: [{ type: "text", text: error instanceof Error ? error.message : "Computer task could not start." }] }];
        });
      }
    });
    const receiveResult = (event: Event) => {
      const state = (event as CustomEvent<ComputerTaskState>).detail;
      if (!observed.has(state.sessionId) || !["completed", "failed", "stopped"].includes(state.state)) return;
      const id = `computer_${state.sessionId}`;
      if (!chat.messages.some(message => message.id === id)) chat.messages = [...chat.messages, { id, role: "assistant", parts: [{ type: "text", text: state.summary || state.error || "Computer task ended." }], metadata: { chatId: state.chatId, computerSessionId: state.sessionId } }];
    };
    window.addEventListener("rearvy:computer-use-state", receiveResult);
    const unsubscribeStatus = session.unsubscribeFromStatus;
    session.unsubscribeFromStatus = () => { unsubscribeStatus(); unsubscribeMessages(); window.removeEventListener("rearvy:computer-use-state", receiveResult); };
  }
  return session;
}

export function getChatClientSessionDraft(key: string) {
  return chatSessions.get(key)?.draftInput ?? "";
}

export function updateChatClientSessionDraft(key: string, draftInput: string) {
  const session = chatSessions.get(key);
  if (!session) {
    return;
  }

  session.draftInput = draftInput;
  session.lastTouchedAt = Date.now();
}

export function hydrateChatClientSessionMessages(
  key: string,
  messages: PersistentChatMessage[]
) {
  if (messages.length === 0) {
    return;
  }

  const session = chatSessions.get(key);
  if (!session || session.chat.messages.length > 0) {
    return;
  }

  session.chat.messages = messages;
  session.lastTouchedAt = Date.now();
}

export function updateChatClientSessionRequest(
  key: string,
  params: {
    surface?: "maria";
    chatId?: string | null;
    projectId?: string | null;
    aiModel: ChatModelTier;
    chatPermissionMode?: ChatPermissionMode;
    thinkingMode?: boolean;
    desktopPlatform?: string | null;
    getHeaders: () => Promise<Record<string, string>>;
  }
) {
  const session = chatSessions.get(key);
  if (!session) {
    return;
  }

  if (params.surface) session.requestState.surface = params.surface;
  session.requestState.chatId = params.chatId ?? null;
  session.requestState.projectId = params.projectId ?? null;
  session.requestState.aiModel = params.aiModel;
  session.requestState.chatPermissionMode = normalizeChatPermissionMode(
    params.chatPermissionMode
  );
  session.requestState.thinkingMode = params.thinkingMode === true;
  session.requestState.desktopPlatform = params.desktopPlatform ?? null;
  session.requestState.getHeaders = params.getHeaders;
  session.lastTouchedAt = Date.now();
  publishSessionActivityStatus(session);
}

export function promoteChatClientSession(params: {
  fromKey: string;
  toKey: string;
  chatId: string;
  projectId?: string | null;
  aiModel: ChatModelTier;
  chatPermissionMode?: ChatPermissionMode;
  thinkingMode?: boolean;
  desktopPlatform?: string | null;
  getHeaders: () => Promise<Record<string, string>>;
}) {
  if (params.fromKey === params.toKey) {
    updateChatClientSessionRequest(params.toKey, {
      chatId: params.chatId,
      projectId: params.projectId ?? null,
      aiModel: params.aiModel,
      chatPermissionMode: params.chatPermissionMode,
      thinkingMode: params.thinkingMode,
      desktopPlatform: params.desktopPlatform ?? null,
      getHeaders: params.getHeaders,
    });
    return chatSessions.get(params.toKey) ?? null;
  }

  const session = chatSessions.get(params.fromKey);
  if (!session) {
    return null;
  }

  const replacedSession = chatSessions.get(params.toKey);
  if (replacedSession && replacedSession !== session) {
    disposeChatClientSession(replacedSession);
  }

  chatSessions.delete(params.fromKey);
  session.key = params.toKey;
  session.requestState.chatId = params.chatId;
  session.requestState.projectId = params.projectId ?? null;
  session.requestState.aiModel = params.aiModel;
  session.requestState.chatPermissionMode = normalizeChatPermissionMode(
    params.chatPermissionMode
  );
  session.requestState.thinkingMode = params.thinkingMode === true;
  session.requestState.desktopPlatform = params.desktopPlatform ?? null;
  session.requestState.getHeaders = params.getHeaders;
  session.lastTouchedAt = Date.now();
  chatSessions.set(params.toKey, session);
  publishSessionActivityStatus(session);

  return session;
}

/**
 * Evicts any cached "new chat" sessions so clicking "+ New Chat" always
 * starts with a genuinely blank conversation rather than replaying the
 * previous unsaved session.
 */
export function clearNewChatClientSession(projectId?: string | null) {
  const standaloneKey = getChatSessionKey({ chatId: null, projectId: null });
  const standaloneSession = chatSessions.get(standaloneKey);
  if (standaloneSession) {
    disposeChatClientSession(standaloneSession);
  }
  chatSessions.delete(standaloneKey);

  if (projectId) {
    const projectKey = getChatSessionKey({ chatId: null, projectId });
    const projectSession = chatSessions.get(projectKey);
    if (projectSession) {
      disposeChatClientSession(projectSession);
    }
    chatSessions.delete(projectKey);
  }
}
