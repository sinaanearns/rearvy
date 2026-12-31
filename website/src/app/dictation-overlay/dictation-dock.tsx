"use client";

import { GripVertical, LoaderCircle, Mic, MessageSquare } from "lucide-react";
import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  LOCAL_VOICE_MAX_RECORDING_MS,
  LOCAL_VOICE_MIN_AUDIO_BYTES,
  createAudioRecorder,
  createVoiceRequestId,
  getLocalVoiceFailureMessage,
  LocalVoiceTranscriptionError,
  transcribeWithLocalVoice,
  isWindowsOfflineSpeech,
  type LocalVoiceDebugMetadata,
} from "@/lib/audio/local-transcription";
import {
  enhanceDictatedPrompt,
  getDictationEnhancementFallbackMessage,
} from "@/lib/audio/dictation-enhancement";
import { DEFAULT_CHAT_MODEL_TIER } from "@/lib/ai/models";
import { formatDailyAiUsageAnswer, isDailyAiUsageQuestion } from "@/lib/chat/daily-ai-usage";
import { computerTaskDescriptor, startComputerTask, waitForComputerTask, getComputerTaskState, controlComputerTask } from "@/lib/computer-use/client";
import {
  appendLocalChatExchange,
  getOrCreateChatClientSession,
  updateChatClientSessionRequest,
} from "@/lib/chat/client-chat-sessions";
import { captureScreenFileForRequest } from "@/lib/chat/screenshot-file";
import { getCurrentUser, getIdToken, onAuthChange } from "@/lib/firebase/auth";
import { parseNavigation, VoiceNavigation } from "@/lib/voice/navigation";
import { AssemblyAiVoiceAgentSession, type VoiceAgentState } from "@/lib/voice/assemblyai-voice-agent";
import { cancelMariaSpeech, isMariaSilent, prepareMariaSpeechText, setMariaSilent } from "@/lib/voice/maria-speech";
import { isMariaGoodbyePhrase } from "@/lib/voice/maria-session-commands";
import { getDictationDockInteractionPolicy } from "./dictation-dock-interaction";
import { isScreenReadIntent } from "@/lib/screen-intent";
import {
  extractNotchCards,
  isActionableCard,
  replyNeedsMainChatReview,
  type NotchCard,
  type NotchMessagePart,
} from "@/lib/voice/notch/notch-cards";
import { latestAssistantParts, toNotchAnswer, waitForApprovalOutcome } from "@/lib/voice/notch/notch-chat";
import { isActivityPanelRequest, isPointingRequest, isScreenQuestion, referencesScreen, matchCardVoiceCommand } from "@/lib/voice/notch/notch-intents";
import { buildTour, isTourRequest } from "@/lib/voice/notch/tour";
import { AI_WATCH_INTERVAL_MS, AI_WATCH_MAX_CHECKS, AI_WATCH_QUESTION, isAiAnswerWatchRequest, parseAiWatchVerdict } from "@/lib/voice/notch/ai-watch";
import { getDesktopWorkflowHandoffs } from "@/lib/chat/desktop-workflow-handoff";
import { bareAppNameToLaunchRequest, detectDesktopLaunchIntent, isSafeLaunchAction } from "@/lib/ai/desktop-launch-intent";
import { isTeachRequest } from "@/lib/voice/notch/teach";
import { isDiagramRequest, isOnScreenDiagramQuestion, layoutDiagram, requestDiagram } from "@/lib/voice/notch/diagram";
import { MARIA_REQUEST_DEADLINE_MS, MARIA_STUCK_MESSAGE, MARIA_STUCK_WATCHDOG_MS, withDeadline } from "@/lib/voice/notch/deadline";
import { CIRCLE_NOTHING_DRAWN, CIRCLE_PROMPT, CIRCLE_QUESTION } from "@/lib/voice/notch/circle-ask";
import { findTutorialVideo, videoCard } from "@/lib/voice/notch/tutorial-video";
import { MariaHistoryTab } from "./notch/maria-history-tab";
import { OfflineBubble } from "./notch/offline-bubble";
import { WAKE_MS, nextBubbleStage, type BubbleStage } from "./notch/offline-stage";
import { useOnlineStatus } from "./use-online-status";
import { describeHelpModeResult, helpRequestText, parseHelpModeCommand } from "@/lib/voice/notch/help-mode";
import { askAboutScreen, askAboutScreenGuided } from "@/lib/voice/notch/screen-answer";
import { replyRequestsScreen, screenFollowUpText } from "@/lib/voice/notch/screen-request";
import {
  initialNotchState,
  isNotchInteractive,
  notchReducer,
  pendingCards,
} from "@/lib/voice/notch/notch-state";
import { prepareMariaScreenRequest } from "@/lib/voice/notch/screen-context-request";
import { isPointingActionRequest } from "@/lib/voice/pointer-intent";
import {
  isUrgentMariaActivity,
  mergeActivities,
  scopeActivitiesToAccount,
  selectIslandActivity,
  type IslandActionId,
  type IslandActivity,
} from "@/lib/voice/notch/island/island-activity";
import { routeIslandAction } from "@/lib/voice/notch/island/island-actions";
import { initialIslandUiState, islandUiReducer } from "@/lib/voice/notch/island/island-state";
import {
  approvalAdapter,
  computerTaskAdapter,
  dictationAdapter,
  meetingAdapter,
  reminderAdapter,
  voiceAdapter,
  workAdapter,
} from "@/lib/voice/notch/island/island-sources";
import { executionEventsFromParts, type ExecutionEvent, type ExecutionPart } from "@/lib/ai/execution-events";
import { MariaOrbButton } from "./notch/notch-icons";
import { MariaUsageRing } from "./notch/maria-usage-ring";
import { useDailyAiUsage } from "./use-daily-ai-usage";
import { IslandPanel, type IslandHandlers } from "./notch/island-panel";
import { NotchAccessories, type NotchHandlers } from "./notch/notch-overlay";
import { getIslandBridge, postIslandAction, useIslandClock, useIslandSources } from "./use-island-sources";
import { NotchShell } from "./notch/notch-shell";
import notchStyles from "./notch/notch.module.css";
import { getMicrophoneConstraints, microphoneFailure, needsMicrophoneRecovery } from "@/lib/audio/microphone";
import { requireVoicePermission } from "@/lib/desktop/voice-permissions";
import { MicrophoneRecovery } from "@/components/voice/microphone-recovery";
import { ClipboardDictationButton } from "./clipboard-dictation-button";

type DictationPhase = "idle" | "requesting" | "recording" | "transcribing" | "enhancing" | "done" | "error";
type DictationMode = "paste" | "clipboard";

// Self-contained audio segments keep long sessions within the transcription upload limit.
const CLIPBOARD_SEGMENT_MS = 30_000;
const CLIPBOARD_SEGMENT_TIMEOUT_MS = 90_000;

const AUTO_COLLAPSE_DELAY_MS = 700;
// After the pointer leaves something Maria showed, it closes instead of staying stuck.
const HOVER_CLOSE_DELAY_MS = 600;
const FEEDBACK_DURATION_MS = 2400;
const VOICE_ERROR_DURATION_MS = 8000;
const MARIA_VOICE_CHAT_SESSION_PREFIX = "desktop-dock:maria:";
/** How long an answer or a finished list stays up once Maria stops talking. */
const NOTCH_LINGER_MS = 9000;
const NOTCH_TOAST_MS = 2600;
const REMINDER_REFRESH_MS = 60_000;
const REMINDER_SNOOZE_MINUTES = 10;
/** Room around the notch for its glow, kept inside the clickable region. */
const NOTCH_REGION_MARGIN_PX = 14;
/** A spoken "send it" reaches both the raw transcript and the agent's request; the second is ignored. */
const VOICE_COMMAND_DEDUPE_MS = 8000;
const LOOSE_CONFIRMATION = /\b(?:send|confirm|create|book|schedule|approve|yes|cancel|discard|dismiss)\b/i;

async function getMariaChatUserId(): Promise<string> {
  const token = await getIdToken();
  const userId = getCurrentUser()?.uid;
  if (!token || !userId) throw new Error("Sign in to ask Maria a question.");
  return userId;
}

function getMariaChatAuthHeadersForUser(userId: string) {
  return async (): Promise<Record<string, string>> => {
    const token = await getIdToken();
    if (!token || getCurrentUser()?.uid !== userId) {
      throw new Error("Sign in again to continue this voice chat.");
    }
    return { Authorization: `Bearer ${token}` };
  };
}

function getAssistantReplyText(message: {
  parts: Array<{ type: string; text?: string }>;
}) {
  return message.parts
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text?.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

/** What Maria tells the user to do while a card waits on them, so she never claims it already happened. */
function getCardGuidance(cards: readonly NotchCard[]): string {
  const waiting = cards.find(isActionableCard);
  if (!waiting) return "";
  if (waiting.kind === "email-compose") {
    return waiting.canSend
      ? "The draft is on your screen and has not been sent. Say send it, or press Send."
      : "The draft is on your screen. It can be saved as a draft, but not sent from this account.";
  }
  if (waiting.kind === "calendar-event") {
    return "The event is on your screen and has not been created yet. Say create it, or press Create.";
  }
  return "It is on your screen waiting for your approval.";
}

function getErrorMessage(error: unknown) {
  return microphoneFailure(error);
}

/**
 * Dictate and chat. The same controls sit at the right of the resting toolbar
 * and of the live activity island.
 */
function ToolbarControls({
  usageRing,
  recording,
  processing,
  requesting,
  clipboardActive,
  shortcutLabel,
  withTooltip,
  onMicrophone,
  onClipboardDictation,
  onOpenRearvy,
}: {
  usageRing: ReactNode;
  recording: boolean;
  processing: boolean;
  requesting: boolean;
  clipboardActive: boolean;
  shortcutLabel: string;
  withTooltip: boolean;
  onMicrophone: () => void;
  onClipboardDictation: () => void;
  onOpenRearvy: () => void;
}): ReactNode {
  return (
    <>
      {usageRing}
      <div className="relative">
        <button
          type="button"
          aria-label={recording ? "Stop dictation" : `Dictate ${shortcutLabel}`}
          title={withTooltip ? undefined : recording ? "Stop dictation" : `Dictate ${shortcutLabel}`}
          aria-pressed={recording}
          disabled={processing || requesting}
          onClick={onMicrophone}
          className={`peer flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors disabled:cursor-wait disabled:opacity-70 ${
            recording
              ? "border-red-400/60 bg-red-500/20 text-red-100"
              : "border-transparent bg-white/[0.07] text-white hover:bg-white/15"
          }`}
        >
          {processing || requesting ? (
            <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Mic className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
        <ClipboardDictationButton
          active={clipboardActive}
          pending={requesting && clipboardActive}
          disabled={processing || ((recording || requesting) && !clipboardActive)}
          onToggle={onClipboardDictation}
        />
        {withTooltip && (
          <span
            role="tooltip"
            data-notch-region
            className="pointer-events-none absolute left-1/2 top-full z-20 mt-2 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/10 bg-[#101216] px-4 py-2 text-sm text-white opacity-0 shadow-lg transition-opacity peer-hover:opacity-100"
          >
            {recording ? "Stop dictation" : `Dictate ${shortcutLabel}`}
          </span>
        )}
      </div>

      <div className="relative group">
        <button
          type="button"
          aria-label="Open Rearvy"
          title="Open Rearvy"
          onClick={onOpenRearvy}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#181b20] text-white transition-colors hover:bg-[#262a31]"
        >
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </>
  );
}

export function DictationDock() {
  const [phaseState, setPhaseState] = useState<DictationPhase>("idle");
  const [feedback, setFeedback] = useState("");
  const [shortcutLabel, setShortcutLabel] = useState("Ctrl + Win");
  const shortcutLabelRef = useRef("Ctrl + Win");
  const [shortcutAvailable, setShortcutAvailable] = useState(true);
  const [expanded, setExpanded] = useState(false);
  // Maria's history, as a tab inside the notch: opened by double-clicking it.
  const [historyOpen, setHistoryOpen] = useState(false);
  const [microphoneRecovery, setMicrophoneRecovery] = useState(false);
  const microphoneRecoveryRef = useRef(false);
  microphoneRecoveryRef.current = microphoneRecovery;
  const [voiceAgentState, setVoiceAgentState] = useState<VoiceAgentState>("idle");
  const [notch, dispatchNotch] = useReducer(notchReducer, initialNotchState);
  useEffect(() => {
    notchCardsRef.current = notch.cards;
  }, [notch.cards]);
  const [islandUi, dispatchIslandUi] = useReducer(islandUiReducer, initialIslandUiState);
  const [dictationStartedAt, setDictationStartedAt] = useState<number | null>(null);
  const [dictationMode, setDictationMode] = useState<DictationMode>("paste");
  const [recordingReceivedAt, setRecordingReceivedAt] = useState(() => Date.now());
  const [upcomingReminders, setUpcomingReminders] = useState<Array<{ id: string; text: string; remindAt: string }>>([]);
  const [reminderSkewMs, setReminderSkewMs] = useState(0);
  const [fastClock, setFastClock] = useState(false);
  const [liveWork, setLiveWork] = useState<{ events: ExecutionEvent[]; startedAt: number } | null>(null);
  const islandSources = useIslandSources();
  const { state: dailyUsageState, refresh: refreshDailyUsage } = useDailyAiUsage(islandSources.userId);
  const islandVisibleRef = useRef(false);
  const notchRef = useRef(notch);
  notchRef.current = notch;
  const notchContentRef = useRef<HTMLDivElement | null>(null);
  const busyCardIdsRef = useRef(new Set<string>());
  const dismissedReminderIdsRef = useRef(new Set<string>());
  const notifiedReminderIdsRef = useRef(new Set<string>());
  const voiceCommandHandledAtRef = useRef(0);
  const lastResultAtRef = useRef(0);
  const notchCardsRef = useRef<NotchCard[]>([]);
  const startedWorkflowIdsRef = useRef(new Set<string>());
  const aiWatchRef = useRef<{ stop: () => void } | null>(null);
  const helpRequestRef = useRef<((app: string) => void) | null>(null);
  // Hold Ctrl + Alt, circle something, let go: set below once Maria's pieces exist.
  const circleAnswerRef = useRef<(() => void) | null>(null);
  const phaseRef = useRef<DictationPhase>("idle");
  const voiceAgentStateRef = useRef<VoiceAgentState>("idle");
  const voiceAgentSessionRef = useRef<AssemblyAiVoiceAgentSession | null>(null);
  const mountedRef = useRef(false);
  const pointerInsideRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const dictationSessionRef = useRef<AbortController | null>(null);
  const mariaChatRef = useRef<ReturnType<typeof getOrCreateChatClientSession> | null>(null);
  const mariaChatIdRef = useRef<string | null>(null);
  const mariaUserIdRef = useRef<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const maxDurationTimeoutRef = useRef<number | null>(null);
  const autoCollapseTimeoutRef = useRef<number | null>(null);
  const hoverCloseTimeoutRef = useRef<number | null>(null);
  const feedbackTimeoutRef = useRef<number | null>(null);
  const stopRecordingRef = useRef<() => void>(() => undefined);

  const setPhase = useCallback((phase: DictationPhase) => {
    if (phase === "recording" && phaseRef.current !== "recording") setDictationStartedAt(Date.now());
    phaseRef.current = phase;
    if (mountedRef.current) {
      setPhaseState(phase);
    }
  }, []);

  const setVoiceState = useCallback((state: VoiceAgentState) => {
    voiceAgentStateRef.current = state;
    if (mountedRef.current) {
      setVoiceAgentState(state);
      dispatchNotch({ type: "voice", state });
    }
  }, []);

  const clearTimer = useCallback((timer: { current: number | null }) => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const showFeedback = useCallback((message: string, nextPhase: "done" | "error", durationMs = FEEDBACK_DURATION_MS) => {
    if (!mountedRef.current) return;
    clearTimer(feedbackTimeoutRef);
    setFeedback(message);
    setPhase(nextPhase);
    if (nextPhase === "error" && needsMicrophoneRecovery(message)) {
      setMicrophoneRecovery(true);
      setExpanded(true);
    }
    feedbackTimeoutRef.current = window.setTimeout(() => {
      feedbackTimeoutRef.current = null;
      setFeedback("");
      setPhase("idle");
      if (!microphoneRecoveryRef.current && getDictationDockInteractionPolicy({
        pointerInside: pointerInsideRef.current,
        pointerActive: false,
        phase: phaseRef.current,
        voiceAgentActive: voiceAgentStateRef.current !== "idle",
      }).scheduleAutoCollapse) {
        setExpanded(false);
      }
    }, durationMs);
  }, [clearTimer, setPhase]);

  const stopTracks = useCallback(() => {
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
  }, []);

  // Keeps what Maria said (about a circled thing, a screen question or a lesson) in her conversation,
  // so a spoken follow-up has context.
  const rememberExchange = useCallback(async (userText: string, assistantText: string) => {
    const userId = await getMariaChatUserId();
    if (mariaUserIdRef.current !== userId) {
      mariaUserIdRef.current = userId;
      mariaChatIdRef.current = null;
      mariaChatRef.current = null;
    }
    const session = mariaChatRef.current ?? getOrCreateChatClientSession({
      key: `${MARIA_VOICE_CHAT_SESSION_PREFIX}${userId}`,
      surface: "maria",
      chatId: mariaChatIdRef.current,
      aiModel: DEFAULT_CHAT_MODEL_TIER,
      chatPermissionMode: "approval",
      getHeaders: getMariaChatAuthHeadersForUser(userId),
    });
    mariaChatRef.current = session;
    appendLocalChatExchange(session, { user: userText, assistant: assistantText });
  }, []);

  /** The last few things said in this conversation, for follow-ups that go through the stateless screen route. */
  const readRecentHistory = useCallback(() => {
    const messages = mariaChatRef.current?.chat.messages ?? [];
    return messages
      .filter((message) => message.role === "user" || message.role === "assistant")
      .map((message) => ({
        role: message.role as "user" | "assistant",
        text: message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ").trim(),
      }))
      .filter((turn) => turn.text)
      .slice(-8);
  }, []);

  const askMaria = useCallback(async (spoken: string, options?: { circled?: boolean }) => {
    // A lone app name ("Excel.") means open it; the word "open" is often what speech recognition drops.
    const transcript = bareAppNameToLaunchRequest(spoken) ?? spoken;
    // Read the actual allowance directly, even when no AI requests remain.
    if (isDailyAiUsageQuestion(transcript)) {
      await getMariaChatUserId();
      const usage = await refreshDailyUsage(true);
      if (!usage) throw new Error("Your daily AI usage is temporarily unavailable. Please try again.");
      return { text: formatDailyAiUsageAnswer(usage, Intl.DateTimeFormat().resolvedOptions().timeZone), reviewRequired: false, cards: [] as NotchCard[] };
    }
    // "Open Excel": opening an app by name is not sensitive, so it happens at once, with no approval card.
    if (transcript.trim().split(/\s+/).length <= 6 && window.electron?.dictation?.launchApp) {
      const launch = detectDesktopLaunchIntent(transcript);
      if (launch && isSafeLaunchAction(launch.action) && (launch.action.type === "launchApp" || launch.action.type === "openPath")) {
        const opened = await window.electron.dictation.launchApp(launch.action).catch(() => ({ ok: false }));
        if (opened.ok) {
          void rememberExchange(transcript, `Opening ${launch.label}.`).catch(() => undefined);
          return { text: `Opening ${launch.label}.`, reviewRequired: false, cards: [] as NotchCard[] };
        }
      }
    }
    // "Has the AI's answer come yet?": look at the AI chat on screen, and keep watching until it finishes.
    if (isAiAnswerWatchRequest(transcript) && window.electron?.dictation?.capturePointerContext) {
      const bridge = window.electron.dictation;
      await requireVoicePermission("screenContext");
      const token = await getIdToken();
      if (!token) throw new Error("Sign in to use Maria voice chat.");
      const check = async () => {
        const captured = await prepareMariaScreenRequest(AI_WATCH_QUESTION, bridge.capturePointerContext, { forcePointing: false });
        return parseAiWatchVerdict(await askAboutScreen({ question: AI_WATCH_QUESTION, screenshot: captured.file, token }));
      };
      aiWatchRef.current?.stop();
      const first = await check();
      if (first.state === "none") return { text: "I can't see an AI chat on your screen right now.", reviewRequired: false, cards: [] as NotchCard[] };
      if (first.state === "finished") {
        void bridge.agentNotice?.({ agent: first.agent, state: "finished", detail: first.detail }).catch(() => undefined);
        return { text: `${first.agent} has finished. ${first.detail}`.trim(), reviewRequired: false, cards: [] as NotchCard[] };
      }
      void bridge.agentNotice?.({ agent: first.agent, state: "working" }).catch(() => undefined);
      let stopped = false;
      let timer: number | null = null;
      aiWatchRef.current = { stop: () => { stopped = true; if (timer !== null) window.clearTimeout(timer); } };
      const poll = (remaining: number) => {
        timer = window.setTimeout(async () => {
          if (stopped || !mountedRef.current) return;
          const verdict = await check().catch(() => null);
          if (stopped) return;
          if (verdict?.state === "finished") {
            void bridge.agentNotice?.({ agent: verdict.agent, state: "finished", detail: verdict.detail }).catch(() => undefined);
            dispatchNotch({ type: "result", answer: toNotchAnswer(`${verdict.agent} has finished. ${verdict.detail}`.trim()), cards: [] });
            aiWatchRef.current = null;
          } else if (verdict?.state === "none" || remaining <= 1) {
            aiWatchRef.current = null;
          } else {
            poll(remaining - 1);
          }
        }, AI_WATCH_INTERVAL_MS);
      };
      poll(AI_WATCH_MAX_CHECKS);
      return { text: `${first.agent} is still working. I'll show it in the bar when the answer arrives.`, reviewRequired: false, cards: [] as NotchCard[] };
    }
    // A question about the screen is answered straight from a screenshot and
    // shown in the notch. It does not create a chat or attach the image to one.
    const screenBridge = window.electron?.dictation;
    // A new request ends any walkthrough still on screen.
    void screenBridge?.setPointGuide?.(null).catch(() => undefined);
    // "Show me what you did" opens the activity panel rather than asking the chat.
    if (isActivityPanelRequest(transcript)) {
      setHistoryOpen(true);
      return { text: "Here's your history with me.", reviewRequired: false, cards: [] as NotchCard[] };
    }
    // "Give me a tour": she explains herself and points at her own controls.
    if (isTourRequest(transcript)) {
      const centreOf = (selector: string) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect();
        return rect && rect.width > 0 && rect.height > 0 ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
      };
      const tour = buildTour(shortcutLabelRef.current, {
        dictate: centreOf('button[aria-label^="Dictate"], button[aria-label="Stop dictation"]'),
        memory: centreOf('button[aria-label="Open Rearvy Memory"]'),
        openRearvy: centreOf('button[aria-label="Open Rearvy"]'),
      });
      if (tour.targets.length > 0) void screenBridge?.setPointGuide?.(tour.targets, { space: "dock-window" }).catch(() => undefined);
      return { text: tour.text, reviewRequired: false, cards: [] as NotchCard[] };
    }
    // "Explain it with a diagram": drawn over the desktop from knowledge (and a quick web search), no screen needed.
    if (isDiagramRequest(transcript) && screenBridge?.setPointGuide) {
      const token = await getIdToken();
      if (!token) throw new Error("Sign in to use Maria voice chat.");
      let spec: Awaited<ReturnType<typeof requestDiagram>>;
      try {
        spec = await requestDiagram({ request: transcript, token, history: readRecentHistory() });
      } catch (error) {
        return { text: error instanceof Error ? error.message : "I couldn't make that diagram.", reviewRequired: false, cards: [] as NotchCard[] };
      }
      if (!spec) return { text: "I couldn't put that diagram together just now. Try asking again in a moment.", reviewRequired: false, cards: [] as NotchCard[] };
      const laidOut = layoutDiagram(spec);
      const drawn = await screenBridge.setPointGuide(laidOut.targets, { space: "diagram", ...(spec.backdrop ? { backdrop: true } : {}) }).catch(() => ({ ok: false }));
      const text = drawn.ok ? `${laidOut.text} Press Escape when you want it gone.` : laidOut.text;
      void rememberExchange(transcript, laidOut.text).catch(() => undefined);
      return { text, reviewRequired: false, cards: [] as NotchCard[] };
    }
    // "Teach me this": a short lesson drawn on the real interface, with steps the user tries themselves.
    if ((isTeachRequest(transcript) || isOnScreenDiagramQuestion(transcript)) && screenBridge?.capturePointerContext) {
      await requireVoicePermission("screenContext");
      const captured = await prepareMariaScreenRequest(transcript, screenBridge.capturePointerContext, { forcePointing: options?.circled === true });
      const token = await getIdToken();
      if (!token) throw new Error("Sign in to use Maria voice chat.");
      const lesson = await askAboutScreenGuided({ question: captured.messageText, screenshot: captured.file, token, mode: "teach", history: readRecentHistory() });
      if (lesson.targets.length > 0) void screenBridge.setPointGuide?.(lesson.targets).catch(() => undefined);
      let text = lesson.text;
      const cards: NotchCard[] = [];
      if (lesson.videoQuery) {
        // The software is not on screen (or a tutorial would help): share the best video found.
        const video = await findTutorialVideo({ topic: lesson.videoQuery, token });
        cards.push(videoCard(lesson.videoQuery, video, `video_${Date.now()}`));
        text = `${text} ${video ? "I found a video that should help." : "I put a YouTube search on your screen."}`.trim();
      }
      void rememberExchange(transcript, text).catch(() => undefined);
      return { text, reviewRequired: false, cards };
    }
    // "Help me when I'm stuck in Blender" / "stop helping me": opt-in, per app.
    const helpCommand = parseHelpModeCommand(transcript);
    if (helpCommand) {
      const result = screenBridge?.setHelpMode
        ? await screenBridge
            .setHelpMode(helpCommand.type === "off" ? { action: "off" } : { action: "watch", app: helpCommand.app ?? undefined })
            .catch(() => null)
        : null;
      return { text: describeHelpModeResult(helpCommand, result), reviewRequired: false, cards: [] as NotchCard[] };
    }
    if (isScreenQuestion(transcript) && screenBridge?.capturePointerContext) {
      const pointingAtScreen = isPointingRequest(transcript) || options?.circled === true;
      await requireVoicePermission("screenContext");
      const captured = await prepareMariaScreenRequest(transcript, screenBridge.capturePointerContext, { forcePointing: options?.circled === true });
      if (pointingAtScreen) void screenBridge.setPointerRing?.(true).catch(() => undefined);
      try {
        const token = await getIdToken();
        if (!token) throw new Error("Sign in to use Maria voice chat.");
        const answer = await askAboutScreenGuided({ question: captured.messageText, screenshot: captured.file, token, history: readRecentHistory() });
        // The pointer glides to each control Maria named while she speaks.
        if (answer.targets.length > 0) void screenBridge.setPointGuide?.(answer.targets).catch(() => undefined);
        // This route keeps no conversation of its own, so remember the exchange for the next question.
        void rememberExchange(transcript, answer.text).catch(() => undefined);
        return { text: answer.text, reviewRequired: false, cards: [] as NotchCard[] };
      } finally {
        if (pointingAtScreen) void screenBridge.setPointerRing?.(false).catch(() => undefined);
      }
    }

    // The dock uses Rearvy's existing chat route, so tools and approvals stay
    // attached to a normal chat that the user can open in the main window.
    const userId = await getMariaChatUserId();
    if (mariaUserIdRef.current !== userId) {
      mariaUserIdRef.current = userId;
      mariaChatIdRef.current = null;
      mariaChatRef.current = null;
    }
    const sessionKey = `${MARIA_VOICE_CHAT_SESSION_PREFIX}${userId}`;
    const getHeaders = getMariaChatAuthHeadersForUser(userId);
    const session = mariaChatRef.current ?? getOrCreateChatClientSession({
      key: sessionKey,
      surface: "maria",
      chatId: mariaChatIdRef.current,
      aiModel: DEFAULT_CHAT_MODEL_TIER,
      chatPermissionMode: "approval",
      getHeaders,
    });
    mariaChatRef.current = session;
    if (!mariaChatIdRef.current) {
      mariaChatIdRef.current = [...session.chat.messages]
        .reverse()
        .map((message) => message.metadata?.chatId)
        .find((id): id is string => typeof id === "string" && Boolean(id)) ?? null;
    }
    updateChatClientSessionRequest(sessionKey, {
      surface: "maria",
      chatId: mariaChatIdRef.current,
      aiModel: DEFAULT_CHAT_MODEL_TIER,
      chatPermissionMode: "approval",
      getHeaders,
    });

    // The dock's preload does not expose the main window's screen capture, so
    // screen requests go through the dock's own bridge. A request that leans on
    // what the user is pointing at gets the cursor marked on the screenshot.
    const dockBridge = window.electron?.dictation;
    // Circling something is itself a request about that spot, whatever words were used.
    const pointing = isPointingRequest(transcript) || options?.circled === true;
    let screenshotFile: File | null = null;
    let messageText = transcript;
    if (pointing || ((isScreenReadIntent(transcript) || referencesScreen(transcript)) && dockBridge?.capturePointerContext)) {
      const captured = await prepareMariaScreenRequest(transcript, dockBridge?.capturePointerContext, { forcePointing: options?.circled === true });
      screenshotFile = captured.file;
      messageText = captured.messageText;
    } else {
      screenshotFile = await captureScreenFileForRequest(
        transcript,
        window.electron?.system?.captureScreen
      );
    }

    const previousAssistantIds = new Set(
      session.chat.messages.filter((message) => message.role === "assistant").map((message) => message.id)
    );
    // The blue ring circles the cursor for as long as Maria is looking.
    if (pointing && screenshotFile) void dockBridge?.setPointerRing?.(true).catch(() => undefined);
    // While the reply streams, mirror its tool calls into the island so the
    // owner sees what is really happening, not a spinner.
    const workStartedAt = Date.now();
    const liveWorkTimer = window.setInterval(() => {
      const live = [...session.chat.messages]
        .reverse()
        .find((message) => message.role === "assistant" && !previousAssistantIds.has(message.id));
      const events = live ? executionEventsFromParts(live.parts as ExecutionPart[]) : [];
      setLiveWork(events.length > 0 ? { events, startedAt: workStartedAt } : null);
    }, 600);
    try {
      if (screenshotFile) {
        await requireVoicePermission("screenContext");
        const attachments = new DataTransfer();
        attachments.items.add(screenshotFile);
        await withDeadline(session.chat.sendMessage({ text: messageText, files: attachments.files }), MARIA_REQUEST_DEADLINE_MS, () => void session.chat.stop());
      } else {
        await withDeadline(session.chat.sendMessage({ text: messageText }), MARIA_REQUEST_DEADLINE_MS, () => void session.chat.stop());
      }
      // The model can ask to see the screen itself (the lookAtScreen tool). The
      // dock then takes one screenshot and asks the same request again.
      const firstReply = [...session.chat.messages]
        .reverse()
        .find((message) => message.role === "assistant" && !previousAssistantIds.has(message.id));
      if (!screenshotFile && dockBridge?.capturePointerContext && replyRequestsScreen(firstReply?.parts)) {
        const looked = await prepareMariaScreenRequest(transcript, dockBridge.capturePointerContext);
        await requireVoicePermission("screenContext");
        for (const message of session.chat.messages) previousAssistantIds.add(message.id);
        const lookAttachments = new DataTransfer();
        lookAttachments.items.add(looked.file);
        await withDeadline(session.chat.sendMessage({ text: screenFollowUpText(transcript), files: lookAttachments.files }), MARIA_REQUEST_DEADLINE_MS, () => void session.chat.stop());
      }
    } finally {
      window.clearInterval(liveWorkTimer);
      setLiveWork(null);
      if (pointing) void dockBridge?.setPointerRing?.(false).catch(() => undefined);
      void refreshDailyUsage(true);
    }

    const messages = session.chat.messages;
    const chatId = [...messages]
      .reverse()
      .map((message) => message.metadata?.chatId)
      .find((id): id is string => typeof id === "string" && Boolean(id));
    if (chatId && chatId !== mariaChatIdRef.current) {
      mariaChatIdRef.current = chatId;
      updateChatClientSessionRequest(sessionKey, {
        surface: "maria",
        chatId,
        aiModel: DEFAULT_CHAT_MODEL_TIER,
        chatPermissionMode: "approval",
        getHeaders,
      });
    }

    if (session.chat.error) {
      throw session.chat.error;
    }

    const reply = [...messages]
      .reverse()
      .find((message) => message.role === "assistant" && !previousAssistantIds.has(message.id));
    const computerTask = reply?.parts.map(part => "output" in part ? computerTaskDescriptor(part.output) : null).find(Boolean);
    if (computerTask) {
      await startComputerTask(computerTask);
      const state = await waitForComputerTask(computerTask.sessionId);
      return { text: state.state === "pending-approval" ? state.approval?.reason || "This action needs your review." : state.summary || state.error || "Computer task ended.", reviewRequired: state.state === "pending-approval", cards: [] as NotchCard[] };
    }
    if (!reply) return { text: "", reviewRequired: true, cards: [] as NotchCard[] };
    // Using the mouse and keyboard needs no approval, so Maria starts those workflows herself. The pointer she
    // shows glides to each place; anything that does need approval keeps its card in the main window.
    for (const workflow of getDesktopWorkflowHandoffs([reply])) {
      if (workflow.requiresApproval || startedWorkflowIdsRef.current.has(workflow.id)) continue;
      startedWorkflowIdsRef.current.add(workflow.id);
      void window.electron?.dictation?.runWorkflow?.(workflow).catch(() => undefined);
    }
    const parts = reply.parts as NotchMessagePart[];
    return {
      text: getAssistantReplyText(reply),
      reviewRequired: replyNeedsMainChatReview(parts),
      cards: extractNotchCards(parts),
    };
  }, [readRecentHistory, refreshDailyUsage, rememberExchange]);

  // The user pressed Help on a "Need a hand?" card. The screen is read now, and
  // only now: the same guided screen answer as any "what is this?" question.
  helpRequestRef.current = (app: string) => {
    dispatchNotch({ type: "thinking", pointing: true });
    void askMaria(helpRequestText(app))
      .then((reply) => {
        if (mountedRef.current) dispatchNotch({ type: "result", answer: toNotchAnswer(reply.text), cards: reply.cards });
      })
      .catch((error) => {
        if (!mountedRef.current) return;
        dispatchNotch({ type: "result", answer: "", cards: [] });
        showFeedback(getErrorMessage(error), "error");
      });
  };

  // Presses on a card button, or the spoken "send it" / "create it". Nothing
  // leaves the machine until one of these runs: Maria only ever prepares things.
  const runCardAction = useCallback(async (
    card: NotchCard,
    action: "send" | "draft" | "approve" | "decline"
  ) => {
    if (busyCardIdsRef.current.has(card.id)) return;
    busyCardIdsRef.current.add(card.id);
    dispatchNotch({ type: "card-busy", cardId: card.id });
    try {
      if (card.kind === "email-compose") {
        const mode = action === "draft" ? "draft" : "send";
        const token = await getIdToken();
        if (!token) throw new Error("Sign in to send email.");
        const response = await fetch("/api/integrations/gmail/send", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            action: mode,
            fromEmail: card.fromEmail,
            draft: {
              to: card.to,
              cc: card.cc,
              bcc: card.bcc,
              subject: card.subject,
              body: card.body,
              references: card.references,
              ...(card.threadId ? { threadId: card.threadId } : {}),
              ...(card.inReplyToMessageId ? { inReplyToMessageId: card.inReplyToMessageId } : {}),
            },
          }),
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(
            payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
              ? payload.error
              : "Gmail could not complete that."
          );
        }
        dispatchNotch({
          type: "card-complete",
          cardId: card.id,
          toast: mode === "send"
            ? { kind: "email-sent", label: "Email sent" }
            : { kind: "draft-saved", label: "Draft saved" },
        });
        return;
      }

      if (card.kind === "calendar-event" || card.kind === "approval") {
        const approvalId = card.approvalId;
        const session = mariaChatRef.current;
        if (!approvalId || !session) throw new Error("That request is no longer waiting. Ask Maria again.");
        const approved = action !== "decline";
        await session.chat.addToolApprovalResponse({ id: approvalId, approved });
        if (!approved) {
          dispatchNotch({ type: "cards", cards: notchRef.current.cards.filter((item) => item.id !== card.id) });
          return;
        }

        // The chat resumes by itself once approved; watch the tool for its result.
        const outcome = await waitForApprovalOutcome(() => session.chat.messages, approvalId);
        if (outcome.status === "timeout") {
          throw new Error("That is taking longer than expected. Check Rearvy for the result.");
        }
        const [result] = extractNotchCards([outcome.part]);
        if (result?.kind === "calendar-event" && result.status === "failed") {
          throw new Error(result.message ?? "Calendar could not save this event.");
        }
        if (result?.kind === "approval" && result.status === "failed") {
          throw new Error(result.message ?? "That did not go through.");
        }
        dispatchNotch({
          type: "card-complete",
          cardId: card.id,
          toast: card.kind === "calendar-event"
            ? { kind: "event-created", label: "Event created" }
            : { kind: "done", label: "Done" },
        });
      }
    } catch (error) {
      dispatchNotch({ type: "card-error", cardId: card.id, message: getErrorMessage(error) });
    } finally {
      busyCardIdsRef.current.delete(card.id);
      void refreshDailyUsage(true);
    }
  }, [refreshDailyUsage]);

  /** True when `spoken` answered a card on screen, so it must not also go to the chat. */
  const handleCardVoiceCommand = useCallback((spoken: string): boolean => {
    const command = matchCardVoiceCommand(spoken, notchRef.current.cards);
    if (!command) return false;
    voiceCommandHandledAtRef.current = Date.now();
    if (command.type === "dismiss") {
      dispatchNotch({ type: "dismiss" });
      return true;
    }
    const card = notchRef.current.cards.find((item) => item.id === command.cardId);
    if (card) void runCardAction(card, card.kind === "email-compose" ? "send" : "approve");
    return true;
  }, [runCardAction]);

  const taskOwner = useRef<string | null>(null);
  const stopScreenTask = useCallback(() => {
    if (taskOwner.current) {
      void window.electron?.dictation?.screenTask?.("stop screen task", taskOwner.current).catch(() => undefined);
      taskOwner.current = null;
    }
  }, []);
  useEffect(() => {
    const unsubscribe = onAuthChange((user) => {
      if (user?.uid !== taskOwner.current) stopScreenTask();
    });
    return () => { unsubscribe(); stopScreenTask(); };
  }, [stopScreenTask]);

  const stopVoiceAgent = useCallback(() => {
    stopScreenTask();
    void getComputerTaskState().then(state => {
      if (state && state.chatId === mariaChatIdRef.current && ["starting", "running", "paused", "pending-approval"].includes(state.state)) return controlComputerTask(state, "stop");
    }).catch(() => undefined);
    const session = voiceAgentSessionRef.current;
    cancelMariaSpeech();
    if (!session) {
      setVoiceState("idle");
      return;
    }
    voiceAgentSessionRef.current = null;
    session?.stop("Voice chat stopped");
    setVoiceState("idle");
  }, [setVoiceState, stopScreenTask]);

  // Offline: everything minimises to a floating sky bubble until the connection returns. Nothing
  // that needs the network (voice, dictation, requests) is left running behind it.
  const online = useOnlineStatus();
  const onlineRef = useRef(true);
  onlineRef.current = online;
  // Going offline sends Maria to sleep (pink sky to night); coming back wakes her briefly before the notch returns.
  const [bubbleStage, setBubbleStage] = useState<BubbleStage>("hidden");
  useEffect(() => {
    setBubbleStage((stage) => nextBubbleStage(stage, online));
  }, [online]);
  useEffect(() => {
    if (bubbleStage !== "waking") return;
    const timer = window.setTimeout(() => setBubbleStage("hidden"), WAKE_MS);
    return () => window.clearTimeout(timer);
  }, [bubbleStage]);
  const [offlineNotice, setOfflineNotice] = useState(false);
  const offlineNoticeTimerRef = useRef<number | null>(null);
  const flashOffline = useCallback(() => {
    setOfflineNotice(true);
    if (offlineNoticeTimerRef.current !== null) window.clearTimeout(offlineNoticeTimerRef.current);
    offlineNoticeTimerRef.current = window.setTimeout(() => {
      offlineNoticeTimerRef.current = null;
      setOfflineNotice(false);
    }, 700);
  }, []);
  useEffect(() => {
    if (online) return;
    stopVoiceAgent();
    stopRecordingRef.current();
    void mariaChatRef.current?.chat.stop();
    cancelMariaSpeech();
    setExpanded(false);
    setHistoryOpen(false);
    setMicrophoneRecovery(false);
    setFeedback("");
    dispatchNotch({ type: "dismiss" });
    void window.electron?.dictation?.setPointGuide?.(null).catch(() => undefined);
  }, [online, stopVoiceAgent]);

  // Last resort: if the notch is still "working" long after every request deadline, stop it and say so.
  // A running computer task is excluded, because that is legitimately long.
  const computerTaskActiveRef = useRef(false);
  computerTaskActiveRef.current = Boolean(islandSources.computerTask);
  useEffect(() => {
    if (notch.status !== "thinking") return;
    const timer = window.setTimeout(() => {
      if (computerTaskActiveRef.current || !mountedRef.current) return;
      void mariaChatRef.current?.chat.stop();
      stopVoiceAgent();
      dispatchNotch({ type: "result", answer: MARIA_STUCK_MESSAGE, cards: [] });
    }, MARIA_STUCK_WATCHDOG_MS);
    return () => window.clearTimeout(timer);
  }, [notch.status, stopVoiceAgent]);

  const startVoiceAgent = useCallback(async (options?: { resume?: boolean; say?: string }) => {
    if (!onlineRef.current) {
      flashOffline();
      return;
    }
    if (voiceAgentSessionRef.current || voiceAgentStateRef.current !== "idle") return;
    // The silent meeting copilot is on: Maria stays quiet and deaf until it ends.
    if (isMariaSilent()) return;
    if (phaseRef.current !== "idle" && phaseRef.current !== "done" && phaseRef.current !== "error") return;

    cancelMariaSpeech();
    void window.electron?.dictation?.cancelMainSpeech?.().catch(() => undefined);
    clearTimer(feedbackTimeoutRef);
    setFeedback("");
    setExpanded(true);
    // Resuming after a circle answer keeps that answer on screen and does not greet again.
    if (options?.resume !== true) dispatchNotch({ type: "session-start" });
    setVoiceState("connecting");
    const navigation = new VoiceNavigation();
    const session = new AssemblyAiVoiceAgentSession({
      onNoSpeech: () => {
        if (voiceAgentSessionRef.current === session && mountedRef.current) setMicrophoneRecovery(true);
      },
      onState: (state) => {
        if (voiceAgentSessionRef.current !== session) return;
        setVoiceState(state);
      },
      onError: (message) => {
        if (voiceAgentSessionRef.current !== session) return;
        showFeedback(message, "error", VOICE_ERROR_DURATION_MS);
      },
      onEnded: (reason) => {
        if (voiceAgentSessionRef.current !== session) return;
        voiceAgentSessionRef.current = null;
        setVoiceState("idle");
        if (reason.includes("inactivity")) showFeedback(reason, "done");
        // Clear the last spoken transcript unless an error message is showing.
        else if (mountedRef.current && feedbackTimeoutRef.current === null) setFeedback("");
      },
      // While a draft or event waits for "okay", an acknowledgement is an answer, not a murmur.
      shouldIgnoreFiller: () => !notchCardsRef.current.some(isActionableCard),
      onUserTranscript: (transcript, details) => {
        if (details?.filler) return;
        if (transcript.trim()) setMicrophoneRecovery(false);
        if (isMariaGoodbyePhrase(transcript)) {
          stopVoiceAgent();
          setExpanded(false);
          setFeedback("");
          dispatchNotch({ type: "dismiss" });
          return;
        }
        if (!mountedRef.current) return;
        dispatchNotch({ type: "utterance", text: transcript.slice(0, 160) });
        // "Send it" answers the draft on screen; it is not a new request.
        handleCardVoiceCommand(transcript);
      },
      onAgentTranscript: (spoken) => {
        // What Maria said on her own (a greeting, a clarifying question, a chat answer) belongs on screen as well.
        // An answer that came from a Rearvy request is already shown in full, so it is left alone.
        if (!mountedRef.current || Date.now() - lastResultAtRef.current < 20_000) return;
        dispatchNotch({ type: "result", answer: toNotchAnswer(spoken), cards: [] });
      },
      onRearvyRequest: async (request, finalTranscript) => {
        const screenRequest = /^(?:please )?(?:screen task\b|stop screen task\b|stop watching screen\b)/i;
        if (screenRequest.test(finalTranscript ?? "") || screenRequest.test(request)) {
          const bridge = window.electron?.dictation?.screenTask;
          const uid = await getMariaChatUserId();
          if (voiceAgentSessionRef.current !== session) throw new Error("Voice session ended.");
          let message = "Repeat the screen task in the updated desktop app.";
          if (bridge && finalTranscript && screenRequest.test(finalTranscript)) {
            taskOwner.current = uid;
            message = await bridge(finalTranscript, uid);
          }
          lastResultAtRef.current = Date.now();
          dispatchNotch({ type: "result", answer: toNotchAnswer(message), cards: [] });
          return { status: "answered", message };
        }
        const command = parseNavigation(finalTranscript ?? "");
        if (command || parseNavigation(request)) {
          const run = window.electron?.dictation?.runWorkflow;
          const uid = await getMariaChatUserId();
          if (voiceAgentSessionRef.current !== session) throw new Error("Voice session ended.");
          const message = command && run
            ? await navigation.run(command, uid, run)
            : "Please repeat the navigation command in the Rearvy desktop app.";
          lastResultAtRef.current = Date.now();
          dispatchNotch({ type: "result", answer: toNotchAnswer(message), cards: [] });
          return { status: "answered", message };
        }
        // The agent forwards "send it" too. If the transcript already answered a
        // card, do not act twice.
        if (
          !isPointingActionRequest(request) &&
          Date.now() - voiceCommandHandledAtRef.current < VOICE_COMMAND_DEDUPE_MS &&
          request.length <= 80 &&
          LOOSE_CONFIRMATION.test(request)
        ) {
          return { status: "answered", message: "That is already being handled on your screen." };
        }
        if (handleCardVoiceCommand(request)) {
          return { status: "answered", message: "Okay, handling that on your screen." };
        }

        dispatchNotch({ type: "thinking", pointing: isPointingRequest(request) });
        let reply: Awaited<ReturnType<typeof askMaria>>;
        try {
          reply = await askMaria(request);
        } catch (error) {
          dispatchNotch({ type: "result", answer: "", cards: [] });
          throw error;
        }
        lastResultAtRef.current = Date.now();
        dispatchNotch({ type: "result", answer: toNotchAnswer(reply.text), cards: reply.cards });

        const spokenText = prepareMariaSpeechText(reply.text);
        if (reply.reviewRequired) {
          // Maria never sends the user to the main chat. She says what happened
          // and, because nothing runs without approval, that nothing was done.
          return {
            status: "answered",
            message: spokenText
              ? `${spokenText} I haven't done anything that needs your approval.`
              : "That needs an approval I can't take here, so I haven't done it.",
          };
        }
        const guidance = getCardGuidance(reply.cards);
        if (guidance) {
          return { status: "answered", message: [spokenText, guidance].filter(Boolean).join(" ") };
        }
        if (reply.cards.length > 0) {
          return { status: "answered", message: spokenText || "I've put the result on your screen." };
        }
        return spokenText
          ? { status: "answered", message: spokenText }
          : { status: "answered", message: "I couldn't get an answer for that. Please try asking again." };
      },
    }, { greetOnConnect: options?.resume !== true, greeting: options?.say });
    voiceAgentSessionRef.current = session;

    try {
      if (voiceAgentSessionRef.current !== session) return;
      // Silence may have started while she was connecting.
      if (isMariaSilent()) { stopVoiceAgent(); return; }
      await session.start(async () => {
        const token = await getIdToken();
        if (!token) throw new Error("Sign in to use Maria voice chat.");
        const response = await fetch("/api/audio/voice-agent-token", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        const payload: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(
            payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string"
              ? payload.error
              : "Could not start AssemblyAI voice chat."
          );
        }
        if (!payload || typeof payload !== "object" || !("token" in payload) || typeof payload.token !== "string") {
          throw new Error("AssemblyAI voice token was missing.");
        }
        return payload.token;
      });
    } catch (error) {
      if (voiceAgentSessionRef.current === session) {
        stopVoiceAgent();
        showFeedback(getErrorMessage(error), "error", VOICE_ERROR_DURATION_MS);
      }
    }
  }, [askMaria, clearTimer, flashOffline, handleCardVoiceCommand, setVoiceState, showFeedback, stopVoiceAgent]);

  // Hold Ctrl + Alt, circle something, let go: Maria says what it is, then listens so the user can talk back.
  circleAnswerRef.current = () => {
    dispatchNotch({ type: "thinking", pointing: true });
    void (async () => {
      try {
        // askMaria remembers this exchange, so a follow-up knows what was circled.
        const reply = await askMaria(CIRCLE_QUESTION, { circled: true });
        if (!mountedRef.current) return;
        dispatchNotch({ type: "result", answer: toNotchAnswer(reply.text), cards: reply.cards });
        // She says it in her own voice: the live session opens with the answer as its first words, then listens.
        void startVoiceAgent({ resume: true, say: prepareMariaSpeechText(reply.text) || undefined });
      } catch (error) {
        if (!mountedRef.current) return;
        dispatchNotch({ type: "result", answer: "", cards: [] });
        showFeedback(getErrorMessage(error), "error");
      }
    })();
  };

  const finishRecording = useCallback(async (
    recording: { blob: Blob; metadata: LocalVoiceDebugMetadata; offline: boolean } |
      { segments: Promise<PromiseSettledResult<string>[]> },
    signal: AbortSignal,
  ) => {
    const bridge = window.electron?.dictation;
    if (signal.aborted) return;
    if ("blob" in recording && recording.blob.size < LOCAL_VOICE_MIN_AUDIO_BYTES) {
      await bridge?.setBusy(false).catch(() => undefined);
      showFeedback("I did not catch that.", "error");
      return;
    }

    if (!bridge) {
      showFeedback("Desktop text insertion is unavailable.", "error");
      return;
    }

    setPhase("transcribing");
    const stopped = await bridge.setActive(false).catch(() => ({ ok: false }));
    if (signal.aborted) return;
    if (!stopped.ok) {
      showFeedback("Could not stop microphone capture.", "error");
      return;
    }

    setExpanded(true);
    const busyResult = await bridge.setBusy(true).catch(() => ({ ok: false }));
    if (!busyResult.ok) {
      if (!signal.aborted) showFeedback("Dictation is busy. Try again in a moment.", "error");
      return;
    }

    try {
      if (signal.aborted) return;
      if ("segments" in recording) {
        const segments = await recording.segments;
        if (signal.aborted) return;
        const failure = segments.find((segment) => segment.status === "rejected");
        const transcript = segments.flatMap((segment) => segment.status === "fulfilled" ? [segment.value] : [])
          .filter(Boolean).join(" ");
        if (!transcript) throw failure?.reason ?? new Error("No speech was detected.");
        const result = await bridge.copyText?.(transcript);
        if (!result?.ok) throw new Error(result?.error || "Could not copy the transcript to the clipboard.");
        if (!signal.aborted) {
          showFeedback(failure ? "Partial transcript copied. Some audio could not be transcribed." : "Transcript copied to clipboard.", failure ? "error" : "done");
        }
        return;
      }

      const transcript = await transcribeWithLocalVoice(recording.blob, recording.metadata, { signal, offline: recording.offline });
      if (signal.aborted) return;
      if (!transcript.trim()) {
        throw new Error("No speech was detected.");
      }

      if (recording.offline) {
        const pasted = await bridge.insertText(transcript);
        if (!pasted?.ok) throw new Error(pasted?.error || "Could not paste the transcript into the active app.");
        showFeedback("Offline transcript pasted", "done");
        return;
      }
      setPhase("enhancing");
      const enhancement = await enhanceDictatedPrompt(transcript);
      if (signal.aborted) return;
      const result = await bridge.insertText(enhancement.text);
      if (!result?.ok) {
        throw new Error(result?.error || "Could not paste the transcript into the active app.");
      }
      if (enhancement.enhanced) {
        showFeedback("Enhanced prompt pasted", "done");
      } else {
        showFeedback(getDictationEnhancementFallbackMessage(enhancement.reason), "error");
      }
    } catch (error) {
      if (signal.aborted) return;
      const message = error instanceof LocalVoiceTranscriptionError
        ? getLocalVoiceFailureMessage(error)
        : getErrorMessage(error);
      showFeedback(message, "error");
    } finally {
      await bridge?.setBusy(false).catch(() => undefined);
    }
  }, [setPhase, showFeedback]);

  const startRecording = useCallback(async (mode: DictationMode = "paste") => {
    const offline = isWindowsOfflineSpeech();
    if (!onlineRef.current && !offline) {
      flashOffline();
      return;
    }
    if (phaseRef.current !== "idle" && phaseRef.current !== "done" && phaseRef.current !== "error") {
      return;
    }
    if (voiceAgentStateRef.current !== "idle") return;
    if (mode === "clipboard" && !window.electron?.dictation?.copyText) {
      showFeedback("Update Rearvy Desktop to copy dictation to the clipboard.", "error");
      return;
    }

    const session = new AbortController();
    const userId = getCurrentUser()?.uid;
    if (mode === "clipboard" && !userId) {
      showFeedback("Sign in to use clipboard dictation.", "error");
      return;
    }
    dictationSessionRef.current?.abort();
    dictationSessionRef.current = session;
    const { signal } = session;
    cancelMariaSpeech();
    clearTimer(feedbackTimeoutRef);
    setFeedback("");
    stopRequestedRef.current = false;
    setDictationMode(mode);
    setPhase("requesting");
    setExpanded(true);

    try {
      if (
        typeof navigator.mediaDevices?.getUserMedia !== "function" ||
        typeof MediaRecorder === "undefined"
      ) {
        throw new Error("Microphone recording is not available.");
      }

      await requireVoicePermission("microphone");
      const audio = await getMicrophoneConstraints();
      if (signal.aborted || !mountedRef.current) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio });
      if (signal.aborted || !mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      mediaStreamRef.current = stream;
      const recorder = createAudioRecorder(stream);
      mediaRecorderRef.current = recorder;
      let requestId = createVoiceRequestId();
      let segmentStartedAt = 0;
      let audioChunks: BlobPart[] = [];
      const segments: Promise<PromiseSettledResult<string>>[] = [];
      let rotatingSegment = false;

      const scheduleSegment = () => {
        maxDurationTimeoutRef.current = window.setTimeout(() => {
          maxDurationTimeoutRef.current = null;
          if (signal.aborted || stopRequestedRef.current || recorder.state !== "recording") return;
          rotatingSegment = true;
          recorder.stop();
        }, CLIPBOARD_SEGMENT_MS);
      };

      recorder.ondataavailable = (event) => {
        if (!signal.aborted && event.data.size) audioChunks.push(event.data);
      };

      recorder.onerror = () => {
        session.abort();
        clearTimer(maxDurationTimeoutRef);
        stopTracks();
        mediaRecorderRef.current = null;
        audioChunks = [];
        void window.electron?.dictation?.setActive(false).catch(() => undefined);
        showFeedback("Microphone recording stopped unexpectedly.", "error");
      };

      recorder.onstop = () => {
        if (signal.aborted) return;
        clearTimer(maxDurationTimeoutRef);
        const durationMs = Math.max(0, Math.round(performance.now() - segmentStartedAt));
        const blob = new Blob(audioChunks, {
          type: recorder.mimeType || "audio/webm",
        });
        const metadata: LocalVoiceDebugMetadata = {
          requestId,
          audioBytes: blob.size,
          mimeType: blob.type || recorder.mimeType || "unknown",
          durationMs,
        };

        audioChunks = [];
        if (mode === "clipboard") {
          if (blob.size >= LOCAL_VOICE_MIN_AUDIO_BYTES) {
            const segment = transcribeWithLocalVoice(blob, metadata, {
              offline,
              sampleRate: 16_000,
              signal: AbortSignal.any([signal, AbortSignal.timeout(CLIPBOARD_SEGMENT_TIMEOUT_MS)]),
              getIdToken: async () => {
                const token = await getIdToken();
                return !signal.aborted && getCurrentUser()?.uid === userId ? token : null;
              },
            });
            segments.push(segment.then(
              (value) => ({ status: "fulfilled", value }),
              (reason: unknown) => ({ status: "rejected", reason }),
            ));
          }
          if (rotatingSegment && !stopRequestedRef.current) {
            rotatingSegment = false;
            segmentStartedAt = performance.now();
            requestId = createVoiceRequestId();
            try {
              recorder.start(250);
              scheduleSegment();
              return;
            } catch (reason) {
              segments.push(Promise.resolve({ status: "rejected", reason }));
            }
          }
        }
        mediaRecorderRef.current = null;
        stopTracks();
        void finishRecording(mode === "clipboard" ? { segments: Promise.all(segments) } : { blob, metadata, offline }, signal);
      };

      const stateResult = await window.electron?.dictation?.setActive(true);
      if (signal.aborted) return;
      if (stateResult && !stateResult.ok) {
        stopRequestedRef.current = true;
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        mediaRecorderRef.current = null;
        stopTracks();
        showFeedback("Dictation is busy. Try again in a moment.", "error");
        return;
      }

      segmentStartedAt = performance.now();
      recorder.start(250);
      setPhase("recording");
      if (mode === "clipboard") {
        scheduleSegment();
      } else {
        maxDurationTimeoutRef.current = window.setTimeout(() => {
          stopRecordingRef.current();
        }, LOCAL_VOICE_MAX_RECORDING_MS);
      }
    } catch (error) {
      if (signal.aborted) return;
      session.abort();
      stopTracks();
      mediaRecorderRef.current = null;
      await window.electron?.dictation?.setActive(false).catch(() => undefined);
      showFeedback(getErrorMessage(error), "error");
    }
  }, [clearTimer, finishRecording, flashOffline, setPhase, showFeedback, stopTracks]);

  const stopRecording = useCallback(() => {
    const currentPhase = phaseRef.current;
    if (currentPhase === "requesting") {
      dictationSessionRef.current?.abort();
      stopRequestedRef.current = true;
      mediaRecorderRef.current = null;
      stopTracks();
      setPhase("idle");
      void window.electron?.dictation?.setActive(false).catch(() => undefined);
      return;
    }

    if (currentPhase !== "recording" || stopRequestedRef.current) {
      return;
    }

    stopRequestedRef.current = true;
    clearTimer(maxDurationTimeoutRef);
    void window.electron?.dictation?.setActive(false).catch(() => undefined);
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === "inactive") {
      stopTracks();
      return;
    }

    try {
      recorder.requestData();
      recorder.stop();
    } catch (error) {
      stopTracks();
      showFeedback(getErrorMessage(error), "error");
    }
  }, [clearTimer, setPhase, showFeedback, stopTracks]);

  stopRecordingRef.current = stopRecording;

  const cancelMicrophoneCapture = useCallback(() => {
    dictationSessionRef.current?.abort();
    clearTimer(maxDurationTimeoutRef);
    stopVoiceAgent();
    const recorder = mediaRecorderRef.current;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
    }
    mediaRecorderRef.current = null;
    stopTracks();
    setPhase("idle");
    void window.electron?.dictation?.setActive(false).catch(() => undefined);
  }, [clearTimer, setPhase, stopTracks, stopVoiceAgent]);

  // Closing the help ends the stalled capture and folds the dock away, so it cannot linger or reopen.
  const closeMicrophoneHelp = useCallback(() => {
    cancelMicrophoneCapture();
    setMicrophoneRecovery(false);
    setFeedback("");
    dispatchNotch({ type: "dismiss" });
    setExpanded(false);
  }, [cancelMicrophoneCapture]);

  const islandNow = useIslandClock(fastClock);
  const islandContext = { now: islandNow, userId: islandSources.userId };
  // Every source is reduced to typed activities; the island only chooses and draws.
  const islandActivities = scopeActivitiesToAccount(
    mergeActivities(
      voiceAdapter.derive({
        status: notch.status,
        utterance: notch.utterance,
        answer: notch.answer,
        pointing: notch.pointing,
        hasResultCards: notch.cards.some((card) => !isActionableCard(card)),
      }, islandContext),
      dictationAdapter.derive({ phase: phaseState, startedAt: dictationStartedAt }, islandContext),
      meetingAdapter.derive({ prompt: notch.meeting, recording: notch.recording, recordingReceivedAt }, islandContext),
      approvalAdapter.derive({ cards: notch.cards }, islandContext),
      reminderAdapter.derive({ due: notch.reminders, upcoming: upcomingReminders, skewMs: reminderSkewMs }, islandContext),
      computerTaskAdapter.derive(islandSources.computerTask, islandContext),
      workAdapter.derive(liveWork, islandContext),
      islandSources.cloud,
      islandSources.native
    ),
    islandSources.userId
  );
  const islandSelection = selectIslandActivity(islandActivities, islandUi.pinnedId, islandNow);
  const urgentMariaActivity = [islandSelection.main, ...islandSelection.others]
    .find((activity) => activity && isUrgentMariaActivity(activity, islandNow));
  // Background media is ambient: it never keeps the dock open by itself. Anything
  // else (reminders, approvals, Maria's work, toasts) still counts as attention.
  const islandAmbientOnly = islandSelection.main?.kind === "media" && notch.toast === null;
  const islandVisible = (islandSelection.main !== null && !islandAmbientOnly) || notch.toast !== null;
  islandVisibleRef.current = islandVisible;
  const needsFastClock = islandActivities.some((activity) => activity.clock?.running === true || activity.dueAt !== undefined);
  const islandIds = islandActivities.map((activity) => activity.id).join("|");
  const notchInteractive = isNotchInteractive(notch) || islandVisible || microphoneRecovery || historyOpen;

  useEffect(() => {
    setFastClock(needsFastClock);
  }, [needsFastClock]);

  // A pin for something that finished is forgotten, and an empty island folds.
  useEffect(() => {
    dispatchIslandUi({ type: "sync", ids: islandIds ? islandIds.split("|") : [] });
  }, [islandIds]);

  // A new reply or draft that the user asked for opens the panel once. Background
  // updates (reminders, suggestions, media, downloads) never do.
  const replyKey = `${notch.answer}|${notch.cards.map((card) => card.id).join(",")}`;
  const lastReplyKeyRef = useRef(replyKey);
  useEffect(() => {
    const previous = lastReplyKeyRef.current;
    lastReplyKeyRef.current = replyKey;
    if (previous === replyKey) return;
    const previousCards = new Set(previous.split("|")[1]?.split(",").filter(Boolean));
    const hasNewCard = notch.cards.some((card) => !previousCards.has(card.id));
    const newAnswer = notch.answer !== "" && notch.answer !== previous.split("|")[0];
    if (hasNewCard || newAnswer) dispatchIslandUi({ type: "expand" });
  }, [replyKey, notch.answer, notch.cards]);

  // Signing out or switching accounts clears everything that belonged to the old account.
  const islandUserRef = useRef(islandSources.userId);
  useEffect(() => {
    if (islandUserRef.current === islandSources.userId) return;
    islandUserRef.current = islandSources.userId;
    if (dictationSessionRef.current || voiceAgentStateRef.current !== "idle") cancelMicrophoneCapture();
    dispatchNotch({ type: "dismiss" });
    for (const reminder of notchRef.current.reminders) dispatchNotch({ type: "reminder-clear", id: reminder.id });
    setUpcomingReminders([]);
    dispatchIslandUi({ type: "reset" });
  }, [cancelMicrophoneCapture, islandSources.userId]);

  // The dock never takes keyboard focus on its own. While the user has the island
  // open it does, so Escape and the arrow keys work; a click elsewhere gives it back.
  useEffect(() => {
    const bridge = getIslandBridge();
    if (!bridge) return;
    // The history tab has a search box, so it needs the keyboard too.
    void bridge.setFocus((islandUi.expanded && islandUi.focus && islandVisible) || historyOpen).catch(() => undefined);
  }, [islandUi.expanded, islandUi.focus, islandVisible, historyOpen]);
  useEffect(() => {
    const bridge = getIslandBridge();
    return () => { void bridge?.setFocus(false).catch(() => undefined); };
  }, []);
  useEffect(() => {
    // A click elsewhere gives the keyboard back, which also folds the island and the history tab.
    return getIslandBridge()?.onBlur?.(() => {
      dispatchIslandUi({ type: "collapse" });
      setHistoryOpen(false);
    });
  }, []);

  const pointerGesturesActive = voiceAgentState !== "idle" && voiceAgentState !== "connecting";

  useEffect(() => {
    const bridge = window.electron?.dictation;
    void bridge?.setPointerGestureActive?.(pointerGesturesActive).catch(() => undefined);
    return () => { void bridge?.setPointerGestureActive?.(false).catch(() => undefined); };
  }, [pointerGesturesActive]);

  useEffect(() => {
    const bridge = window.electron?.dictation;
    if (!bridge) return;

    const controlsExpanded = expanded || phaseState !== "idle" || voiceAgentState !== "idle" || notchInteractive;
    void bridge
      // A panel on screen (a prompt, a card, mic help) is always clickable: its measured
      // native shape already limits where clicks land, so hover tracking cannot lose it.
      .setMousePassthrough(!pointerInsideRef.current && !notchInteractive, controlsExpanded)
      .then((result) => {
        if (!result.ok && mountedRef.current) {
          setExpanded(true);
          setFeedback("Rearvy dictation controls are unavailable. Restart Rearvy Desktop.");
        }
      })
      .catch(() => {
        if (mountedRef.current) {
          setExpanded(true);
          setFeedback("Rearvy dictation controls are unavailable. Restart Rearvy Desktop.");
        }
      });
  }, [expanded, notchInteractive, phaseState, voiceAgentState]);

  // Measure each visible surface separately, including the resting handle.
  // The empty space between the notch and its confirmation remains click-through.
  useEffect(() => {
    const bridge = window.electron?.dictation;
    const element = notchContentRef.current;
    if (!bridge?.setShapeRegion) return;
    if (!element) {
      void bridge.setShapeRegion(null).catch(() => undefined);
      return;
    }

    let frame = 0;
    let last = "";
    let observer: ResizeObserver | null = null;
    const observed = new Set<HTMLElement>();
    const report = () => {
      frame = 0;
      const surfaces = Array.from(element.querySelectorAll<HTMLElement>("[data-notch-region]"))
        .filter((surface) => !surface.closest("[inert]"));
      for (const previous of observed) {
        if (!surfaces.includes(previous)) { observer?.unobserve(previous); observed.delete(previous); }
      }
      for (const surface of surfaces) {
        if (!observed.has(surface)) { observer?.observe(surface); observed.add(surface); }
      }
      const regions = surfaces.map((surface) => {
        const rect = surface.getBoundingClientRect();
        const x = Math.max(0, Math.floor(rect.left) - NOTCH_REGION_MARGIN_PX);
        const y = Math.max(0, Math.floor(rect.top) - NOTCH_REGION_MARGIN_PX);
        return {
          x,
          y,
          width: Math.ceil(rect.right) + NOTCH_REGION_MARGIN_PX - x,
          height: Math.ceil(rect.bottom) + NOTCH_REGION_MARGIN_PX - y,
        };
      });
      if (regions.length === 0) return;
      const key = JSON.stringify(regions);
      if (key === last) return;
      last = key;
      void bridge.setShapeRegion?.(regions).catch(() => undefined);
    };
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(report);
    };

    observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    observer?.observe(element);
    report();
    // Portalled tooltips do not resize their host, but need their own native hit region.
    const mutations = typeof MutationObserver === "undefined" ? null : new MutationObserver(schedule);
    mutations?.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "data-state"] });
    return () => {
      observer?.disconnect();
      mutations?.disconnect();
      if (frame !== 0) window.cancelAnimationFrame(frame);
      void bridge.setShapeRegion?.(null).catch(() => undefined);
    };
  }, []);

  // The confirmation toast ("Email sent") fades after a moment.
  useEffect(() => {
    const toast = notch.toast;
    if (!toast) return;
    const timer = window.setTimeout(() => dispatchNotch({ type: "toast-clear", id: toast.id }), NOTCH_TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [notch.toast]);

  // Once Maria has stopped talking, an answer or a finished list stays up for a
  // while and then goes. A draft waiting on the user, or the pointer resting on
  // the notch, keeps it open.
  const lingerKey = `${notch.status}|${notch.answer}|${notch.utterance}|${notch.cards.length}`;
  useEffect(() => {
    const state = notchRef.current;
    if (state.status !== "idle" || pendingCards(state).length > 0) return;
    if (!state.answer && !state.utterance && state.cards.length === 0) return;

    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        const current = notchRef.current;
        if (current.status !== "idle" || pendingCards(current).length > 0) return;
        if (pointerInsideRef.current) schedule();
        else dispatchNotch({ type: "dismiss" });
      }, NOTCH_LINGER_MS);
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [lingerKey]);

  // Reminders: show each one when its time comes, until the user snoozes or
  // dismisses it. The server's clock decides what is due, not this machine's.
  useEffect(() => {
    let cancelled = false;
    const dueTimers = new Map<string, number>();
    let refreshTimer = 0;

    const clearDue = () => {
      dueTimers.forEach((timer) => window.clearTimeout(timer));
      dueTimers.clear();
    };

    const refresh = async () => {
      try {
        const token = await getIdToken();
        const reminderUserId = getCurrentUser()?.uid;
        if (cancelled) return;
        if (token && reminderUserId) {
          const response = await fetch("/api/reminders", {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          });
          if (response.ok && !cancelled && getCurrentUser()?.uid === reminderUserId) {
            const payload = (await response.json()) as {
              now?: string;
              reminders?: Array<{ id: string; text: string; remindAt: string }>;
            };
            const skew = payload.now ? Date.parse(payload.now) - Date.now() : 0;
            setReminderSkewMs(Number.isFinite(skew) ? skew : 0);
            setUpcomingReminders((payload.reminders ?? []).slice(0, 50));
            clearDue();
            for (const reminder of payload.reminders ?? []) {
              const dueIn = Date.parse(reminder.remindAt) - (Date.now() + (Number.isFinite(skew) ? skew : 0));
              const show = () => {
                // Dismissed a moment ago: the server may not have caught up yet.
                if (cancelled || getCurrentUser()?.uid !== reminderUserId || dismissedReminderIdsRef.current.has(reminder.id)) return;
                dispatchNotch({
                  type: "reminder-due",
                  reminder: { id: reminder.id, text: reminder.text, remindIso: reminder.remindAt },
                });
                const notificationKey = `${reminder.id}:${reminder.remindAt}`;
                if (!notifiedReminderIdsRef.current.has(notificationKey)) {
                  notifiedReminderIdsRef.current.add(notificationKey);
                  void window.electron?.notifications?.show("Rearvy reminder", reminder.text).catch(() => undefined);
                }
              };
              if (dueIn <= 0) show();
              // Timers beyond the next refresh are rescheduled by that refresh.
              else if (dueIn < REMINDER_REFRESH_MS * 2) dueTimers.set(reminder.id, window.setTimeout(show, dueIn));
            }
          }
        }
      } catch {
        // Offline or signed out: try again at the next refresh.
      }
      if (!cancelled) refreshTimer = window.setTimeout(() => void refresh(), REMINDER_REFRESH_MS);
    };

    void refresh();
    return () => {
      cancelled = true;
      window.clearTimeout(refreshTimer);
      clearDue();
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const previousHtmlMarker = document.documentElement.dataset.rearvyDictationOverlay;
    const previousBodyMarker = document.body.dataset.rearvyDictationOverlay;
    document.documentElement.dataset.rearvyDictationOverlay = "true";
    document.body.dataset.rearvyDictationOverlay = "true";

    const bridge = window.electron?.dictation;
    if (!bridge) {
      setExpanded(true);
      showFeedback("Desktop dictation is available in Rearvy Desktop.", "error");
      return () => {
        mountedRef.current = false;
        delete document.documentElement.dataset.rearvyDictationOverlay;
        delete document.body.dataset.rearvyDictationOverlay;
      };
    }

    let unsubscribeActive: () => void = () => undefined;
    let unsubscribeBusy: () => void = () => undefined;
    let unsubscribePasteWaiting: () => void = () => undefined;
    let unsubscribeSpeechCancel: () => void = () => undefined;
    let unsubscribeMeeting: () => void = () => undefined;
    let unsubscribeMeetingSilent: () => void = () => undefined;
    let unsubscribeRecording: () => void = () => undefined;
    let unsubscribeHelp: () => void = () => undefined;
    let unsubscribeHold: () => void = () => undefined;
    let unsubscribeHistory: () => void = () => undefined;
    try {
      unsubscribeActive = bridge.onActiveChange((active) => {
        if (active) {
          if (voiceAgentStateRef.current !== "idle") {
            stopVoiceAgent();
          }
          void startRecording();
        } else {
          stopRecording();
        }
      });
      unsubscribeBusy = bridge.onBusyChange((busy) => {
        if (busy) {
          if (phaseRef.current !== "enhancing") setPhase("transcribing");
          setExpanded(true);
        }
      });
      // Rearvy pastes only after the shortcut keys are released, because the
      // paste shortcut combined with a held Win key opens a Windows panel.
      unsubscribePasteWaiting = bridge.onPasteWaiting?.((waiting) => {
        if (!mountedRef.current) return;
        const message = `Release ${shortcutLabelRef.current} to paste`;
        setFeedback((current) => (waiting ? message : current === message ? "" : current));
      }) ?? (() => undefined);
      unsubscribeSpeechCancel = bridge.onAssistantSpeechCancel?.(() => {
        cancelMariaSpeech();
        stopVoiceAgent();
      }) ?? (() => undefined);
      // The desktop app noticed a live meeting; Maria's notch asks whether to take notes.
      unsubscribeMeeting = bridge.onMeetingPrompt?.((app) => {
        if (!mountedRef.current) return;
        dispatchNotch(app ? { type: "meeting-detected", app } : { type: "meeting-clear" });
      }) ?? (() => undefined);
      // The silent meeting copilot is on: end any voice session and keep Maria quiet.
      const applySilent = (active: boolean) => {
        if (!mountedRef.current) return;
        setMariaSilent(active);
        if (active) {
          // Everything Maria could say or do aloud stops, in this window and in the main window.
          stopVoiceAgent();
          aiWatchRef.current?.stop();
          aiWatchRef.current = null;
          void bridge.cancelMainSpeech?.().catch(() => undefined);
        }
      };
      unsubscribeMeetingSilent = bridge.onMeetingSilent?.(applySilent) ?? (() => undefined);
      // The signal may have been sent before this window finished loading: ask for the current state.
      void bridge.getMeetingSilent?.().then((state) => { if (state?.active) applySilent(true); }).catch(() => undefined);
      // The tray item and the shortcut open Maria's history here instead of in a separate panel.
      unsubscribeHistory = bridge.onHistoryOpen?.(({ action }) => {
        if (!mountedRef.current) return;
        setHistoryOpen((open) => (action === "open" ? true : !open));
      }) ?? (() => undefined);
      // Hold Ctrl + Alt and circle something; letting go asks what it is. No recording
      // is involved. During a live voice session the circle goes with the next spoken question instead.
      unsubscribeHold = bridge.onMariaHold?.(({ phase, drew }) => {
        if (!mountedRef.current || voiceAgentStateRef.current !== "idle") return;
        const free = phaseRef.current === "idle" || phaseRef.current === "done" || phaseRef.current === "error";
        if (!free) return;
        if (phase === "start") {
          cancelMariaSpeech();
          showFeedback(CIRCLE_PROMPT, "done", 15_000);
          setExpanded(true);
        } else if (phase === "stop") {
          if (!drew) {
            showFeedback(CIRCLE_NOTHING_DRAWN, "done", 3_500);
            return;
          }
          clearTimer(feedbackTimeoutRef);
          setFeedback("");
          setPhase("idle");
          circleAnswerRef.current?.();
        } else {
          clearTimer(feedbackTimeoutRef);
          setFeedback("");
          setPhase("idle");
        }
      }) ?? (() => undefined);
      // The user pressed Help on a "Need a hand?" card: ask about the screen and point.
      unsubscribeHelp = bridge.onHelpRequest?.(({ app }) => {
        if (mountedRef.current) helpRequestRef.current?.(app);
      }) ?? (() => undefined);
      unsubscribeRecording = bridge.onMeetingRecording?.((recording) => {
        if (!mountedRef.current) return;
        setRecordingReceivedAt(Date.now());
        dispatchNotch({ type: "recording-update", recording });
      }) ?? (() => undefined);
      bridge.ready();
      void bridge.getShortcut().then((shortcut) => {
        if (!mountedRef.current) return;
        shortcutLabelRef.current = shortcut.label || "Ctrl + Win";
        setShortcutLabel(shortcutLabelRef.current);
        setShortcutAvailable(shortcut.available);
        if (!shortcut.available) {
          setFeedback("Shortcut unavailable. Click the microphone to dictate.");
          setExpanded(true);
        }
      }).catch(() => {
        if (!mountedRef.current) return;
        setShortcutAvailable(false);
        setFeedback("Shortcut unavailable. Click the microphone to dictate.");
        setExpanded(true);
      });
    } catch {
      setFeedback("Desktop dictation is unavailable.");
    }

    return () => {
      mountedRef.current = false;
      dictationSessionRef.current?.abort();
      unsubscribeActive();
      unsubscribeBusy();
      unsubscribePasteWaiting();
      unsubscribeSpeechCancel();
      unsubscribeMeeting();
      unsubscribeMeetingSilent();
      unsubscribeRecording();
      unsubscribeHelp();
      unsubscribeHold();
      unsubscribeHistory();
      clearTimer(maxDurationTimeoutRef);
      clearTimer(autoCollapseTimeoutRef);
      clearTimer(feedbackTimeoutRef);
      stopVoiceAgent();
      try {
        const recorder = mediaRecorderRef.current;
        if (recorder && recorder.state !== "inactive") {
          recorder.ondataavailable = null;
          recorder.onstop = null;
          recorder.onerror = null;
          recorder.stop();
        }
      } catch {
        // The window may be closing while Chromium is releasing the capture device.
      }
      stopTracks();
      void bridge.setActive(false).catch(() => undefined);
      void bridge.setBusy(false).catch(() => undefined);
      if (previousHtmlMarker === undefined) {
        delete document.documentElement.dataset.rearvyDictationOverlay;
      } else {
        document.documentElement.dataset.rearvyDictationOverlay = previousHtmlMarker;
      }
      if (previousBodyMarker === undefined) {
        delete document.body.dataset.rearvyDictationOverlay;
      } else {
        document.body.dataset.rearvyDictationOverlay = previousBodyMarker;
      }
    };
  }, [clearTimer, setPhase, showFeedback, startRecording, stopRecording, stopTracks, stopVoiceAgent]);

  useEffect(() => {
    const bridge = window.electron?.voicePermissions;
    if (!bridge) return;
    let deviceId: string | undefined;
    let mounted = true;
    const changed = (state: Awaited<ReturnType<typeof bridge.get>>) => {
      if (!mounted) return;
      const microphoneChanged = deviceId !== undefined && deviceId !== state.preferences.microphoneDeviceId;
      deviceId = state.preferences.microphoneDeviceId;
      if (!state.grants.microphone || microphoneChanged) cancelMicrophoneCapture();
      void window.electron?.dictation?.setPointerGestureActive?.(state.grants.screenContext && state.grants.microphone &&
        voiceAgentStateRef.current !== "idle" && voiceAgentStateRef.current !== "connecting").catch(() => undefined);
    };
    void bridge.get().then(changed).catch(() => undefined);
    const unsubscribe = bridge.onChange(changed);
    return () => { mounted = false; unsubscribe(); };
  }, [cancelMicrophoneCapture, clearTimer]);

  const handleMouseEnter = () => {
    pointerInsideRef.current = true;
    clearTimer(hoverCloseTimeoutRef);
    if (autoCollapseTimeoutRef.current !== null) {
      window.clearTimeout(autoCollapseTimeoutRef.current);
      autoCollapseTimeoutRef.current = null;
    }
    // While the notch panel is up the toolbar is not drawn, so it must not
    // quietly expand underneath and appear when the panel closes.
    if (!islandVisibleRef.current) setExpanded(true);
    // Give hover a chance to refresh an older snapshot before the next poll.
    islandSources.refreshCloudIfStale();
    void window.electron?.dictation?.setMousePassthrough(false, true).catch(() => undefined);
  };

  const handleMouseMove = () => {
    // Forwarded movement can reach Chromium while the Electron window is
    // click-through. Recover the dock's hit target even if mouseenter was lost.
    if (!pointerInsideRef.current) handleMouseEnter();
  };

  const scheduleAutoCollapse = () => {
    clearTimer(autoCollapseTimeoutRef);
    const policy = getDictationDockInteractionPolicy({
      pointerInside: pointerInsideRef.current,
      pointerActive: false,
      phase: phaseRef.current,
      voiceAgentActive: voiceAgentStateRef.current !== "idle",
    });
    if (!policy.scheduleAutoCollapse) return;

    autoCollapseTimeoutRef.current = window.setTimeout(() => {
      autoCollapseTimeoutRef.current = null;
      const currentPolicy = getDictationDockInteractionPolicy({
        pointerInside: pointerInsideRef.current,
        pointerActive: false,
        phase: phaseRef.current,
        voiceAgentActive: voiceAgentStateRef.current !== "idle",
      });
      if (currentPolicy.scheduleAutoCollapse) setExpanded(false);
    }, AUTO_COLLAPSE_DELAY_MS);
  };

  // Whatever Maria showed (an answer, a finished list, the panel) closes once the
  // pointer that hovered it moves away. A draft waiting on the user is never
  // discarded this way, and nothing closes while Maria is still working.
  const scheduleHoverClose = () => {
    clearTimer(hoverCloseTimeoutRef);
    hoverCloseTimeoutRef.current = window.setTimeout(() => {
      hoverCloseTimeoutRef.current = null;
      if (pointerInsideRef.current) return;
      const current = notchRef.current;
      if (current.status === "idle" && pendingCards(current).length === 0 && current.reminders.length === 0) {
        if (current.answer || current.utterance || current.cards.length > 0) dispatchNotch({ type: "dismiss" });
        dispatchIslandUi({ type: "collapse" });
      }
    }, HOVER_CLOSE_DELAY_MS);
  };

  const handleMouseLeave = () => {
    pointerInsideRef.current = false;
    const policy = getDictationDockInteractionPolicy({
      pointerInside: false,
      pointerActive: false,
      phase: phaseRef.current,
      voiceAgentActive: voiceAgentStateRef.current !== "idle",
    });
    const controlsExpanded = expanded || phaseRef.current !== "idle" || voiceAgentStateRef.current !== "idle" || isNotchInteractive(notchRef.current) || islandVisibleRef.current;
    const panelOnScreen = isNotchInteractive(notchRef.current) || islandVisibleRef.current || microphoneRecoveryRef.current;
    void window.electron?.dictation?.setMousePassthrough(policy.ignoreMouseEvents && !panelOnScreen, controlsExpanded)
      .catch(() => undefined);
    if (policy.scheduleAutoCollapse) scheduleAutoCollapse();
    scheduleHoverClose();
  };

  const handleMicrophoneClick = () => {
    if (phaseRef.current === "recording") {
      stopRecording();
    } else {
      if (voiceAgentStateRef.current !== "idle") stopVoiceAgent();
      void startRecording();
    }
  };

  const handleClipboardDictationClick = () => {
    if (phaseRef.current === "requesting" || phaseRef.current === "recording") {
      stopRecording();
      return;
    }
    if (voiceAgentStateRef.current !== "idle") stopVoiceAgent();
    void startRecording("clipboard");
  };

  // Double-click the notch (anywhere outside its buttons and fields) to open or close Maria's history.
  const handleNotchDoubleClick = (event: ReactMouseEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest("button, a, input, textarea, select, [role='button'], [role='slider']")) return;
    setHistoryOpen((open) => !open);
  };

  const handleMariaClick = () => {
    if (voiceAgentStateRef.current === "idle") {
      void startVoiceAgent();
    } else {
      stopVoiceAgent();
      if (phaseRef.current === "idle" || phaseRef.current === "done" || phaseRef.current === "error") {
        showFeedback("Maria is off. Click the blue globe to restart.", "done");
      }
    }
  };

  const reviewUrgentMariaActivity = urgentMariaActivity
    ? () => dispatchIslandUi({ type: "pin", id: urgentMariaActivity.id })
    : undefined;

  const handleOpenRearvyClick = async () => {
    if (voiceAgentStateRef.current !== "idle") stopVoiceAgent();
    const result = await window.electron?.dictation?.openRearvy(mariaChatIdRef.current ?? undefined)
      .catch(() => ({ ok: false }));
    if (!result?.ok) showFeedback("Could not open Rearvy.", "error");
  };

  const answerMeetingPrompt = (action: "start" | "start-copilot" | "snooze" | "dismiss") => {
    dispatchNotch({ type: "meeting-clear" });
    void window.electron?.dictation?.meetingPromptAction?.(action).catch(() => undefined);
  };

  const actOnReminder = async (id: string, body: { action: "snooze"; minutes: number } | { action: "complete" }) => {
    try {
      const token = await getIdToken();
      if (!token) throw new Error("Sign in again to update reminders.");
      const response = await fetch(`/api/reminders/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error("Could not update that reminder.");
      if (body.action === "complete") dismissedReminderIdsRef.current.add(id);
      setUpcomingReminders((list) => list.filter((reminder) => reminder.id !== id));
      dispatchNotch({ type: "reminder-clear", id });
    } catch (error) {
      showFeedback(getErrorMessage(error), "error");
    }
  };

  const notchHandlers: NotchHandlers = {
    onToggleMaria: handleMariaClick,
    onSendEmail: (card) => void runCardAction(card, "send"),
    onSaveDraft: (card) => void runCardAction(card, "draft"),
    onConfirm: (card) => void runCardAction(card, "approve"),
    onDecline: (card) => void runCardAction(card, "decline"),
    onDiscardCard: (cardId) =>
      dispatchNotch({ type: "cards", cards: notchRef.current.cards.filter((card) => card.id !== cardId) }),
    onOpenFile: (item) => {
      const bridge = window.electron?.dictation;
      if (item.path) void bridge?.revealPath?.(item.path).catch(() => undefined);
      else if (item.url) void bridge?.openLink?.(item.url).catch(() => undefined);
    },
    onOpenEmail: (item) => {
      const target = item.threadId ?? item.messageId;
      void window.electron?.dictation
        ?.openLink?.(`https://mail.google.com/mail/u/0/#all/${encodeURIComponent(target)}`)
        .catch(() => undefined);
    },
    onOpenLink: (url) => {
      const bridge = window.electron?.dictation;
      // A path inside Rearvy (such as the integrations page) opens in the main window.
      if (url.startsWith("/")) void bridge?.openRearvy().catch(() => undefined);
      else void bridge?.openLink?.(url).catch(() => undefined);
    },
  };

  /** Opens an in-app path or an https link from the notch, in Rearvy or the browser. */
  const openIslandHref = async (href: string) => {
    const bridge = getIslandBridge();
    const dictation = window.electron?.dictation;
    if (href.startsWith("/")) {
      const result = await bridge?.openPath?.(href).catch(() => ({ ok: false }));
      if (!result?.ok) showFeedback("Could not open that in Rearvy.", "error");
    } else {
      void dictation?.openLink?.(href).catch(() => undefined);
    }
  };

  /** Evidence is opened only after the server confirms the account can still read it. */
  const openEvidence = async (activity: IslandActivity, evidenceId: string) => {
    try {
      const result = await postIslandAction({ action: "open-evidence", activityId: activity.id, evidenceId });
      if (!result.ok || !result.href) {
        showFeedback(result.reason === "revoked" ? "You no longer have access to that record." : result.error ?? "That record is no longer available.", "error");
        islandSources.refreshCloud();
        return;
      }
      await openIslandHref(result.href);
    } catch (error) {
      showFeedback(getErrorMessage(error), "error");
    }
  };

  const runSuggestionAction = async (activity: IslandActivity, action: "dismiss" | "later" | "start") => {
    try {
      const result = await postIslandAction({ action, activityId: activity.id });
      if (!result.ok) {
        showFeedback(result.error ?? "That could not be completed.", "error");
        islandSources.refreshCloud();
        return;
      }
      islandSources.dropCloud(activity.id);
      dispatchIslandUi({ type: "unpin" });
      if (action === "start") dispatchNotch({ type: "toast", kind: "done", label: "Added to your tasks" });
      islandSources.refreshCloud();
    } catch (error) {
      showFeedback(getErrorMessage(error), "error");
    }
  };

  /** Routes an action a user pressed on an activity to the system that owns it. */
  const handleIslandAction = (activity: IslandActivity, action: IslandActionId) => {
    const dictationBridge = window.electron?.dictation;
    routeIslandAction(activity, action, {
      voice: {
        stop: () => { if (voiceAgentStateRef.current !== "idle") stopVoiceAgent(); },
        dismiss: () => dispatchNotch({ type: "dismiss" }),
      },
      dictation: { stop: stopRecording },
      meeting: {
        start: () => answerMeetingPrompt("start"),
        startCopilot: () => answerMeetingPrompt("start-copilot"),
        snooze: () => answerMeetingPrompt("snooze"),
        stopAndSave: () => void dictationBridge?.meetingPromptAction?.("stop").catch(() => undefined),
        openNotes: () => void dictationBridge?.meetingPromptAction?.("open").catch(() => undefined),
      },
      reminder: {
        snooze: (id) => void actOnReminder(id, { action: "snooze", minutes: REMINDER_SNOOZE_MINUTES }),
        complete: (id) => void actOnReminder(id, { action: "complete" }),
      },
      computerTask: {
        control: (control) => {
          const task = islandSources.computerTask;
          if (task) void controlComputerTask({ sessionId: task.sessionId, approval: null }, control).catch((error) => showFeedback(getErrorMessage(error), "error"));
        },
        openReview: () => void dictationBridge?.openRearvy(islandSources.computerTask?.chatId).catch(() => undefined),
      },
      evidence: { open: (target, evidenceId) => void openEvidence(target, evidenceId) },
      suggestion: { resolve: (target, resolution) => void runSuggestionAction(target, resolution) },
      native: {
        run: (activityId, nativeAction) => {
          void getIslandBridge()?.action(activityId, nativeAction)
            .then((result) => { if (!result.ok) showFeedback("That is not available right now.", "error"); })
            .catch(() => showFeedback("That is not available right now.", "error"));
        },
      },
    });
  };
  const islandHandlers: IslandHandlers = { onAction: handleIslandAction, onOpenEvidence: (activity, id) => void openEvidence(activity, id) };
  // Ambient media appears only while the dock is hovered open.
  const notchPanelVisible = online && (islandVisible || (islandAmbientOnly && expanded));
  const mariaDisabled = phaseState === "requesting" || phaseState === "recording" ||
    phaseState === "transcribing" || phaseState === "enhancing";

  const voiceStatusLabel = {
    idle: "",
    connecting: "Connecting to Maria",
    listening: "Maria is listening. Say Bye Maria or click the blue globe to end.",
    speaking: "Maria is speaking",
    working: "Maria is working in Rearvy",
  }[voiceAgentState];
  const processingDictation = phaseState === "transcribing" || phaseState === "enhancing";
  const clipboardActive = dictationMode === "clipboard" && (phaseState === "requesting" || phaseState === "recording");
  const statusLabel = phaseState === "requesting"
    ? "Requesting microphone"
    : phaseState === "recording"
      ? clipboardActive ? "Listening. Click the red dot to stop and copy." : `Listening. Release ${shortcutLabel}, or press it again, to stop.`
      : phaseState === "transcribing"
        ? "Transcribing speech with AssemblyAI"
        : phaseState === "enhancing"
          ? feedback || "Enhancing your prompt"
          : voiceStatusLabel || feedback || (shortcutAvailable ? "Dictate" : "Click the microphone to dictate");

  return (
    <div className="flex h-screen w-screen items-start justify-center">
      <div
        ref={notchContentRef}
        data-maria-usage-tooltip-host
        className="relative flex max-w-full flex-col items-center"
        onDoubleClick={handleNotchDoubleClick}
        onMouseEnter={handleMouseEnter}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
      >
        {bubbleStage !== "hidden" ? (
          <OfflineBubble stage={bubbleStage} notice={offlineNotice} />
        ) : historyOpen ? (
          <MariaHistoryTab onClose={() => setHistoryOpen(false)} />
        ) : notchPanelVisible ? (
          <IslandPanel
            selection={islandSelection}
            ui={islandUi}
            dispatchUi={dispatchIslandUi}
            now={islandNow}
            notch={notch}
            handlers={notchHandlers}
            island={islandHandlers}
            shortcutLabel={shortcutLabel}
            mariaActive={voiceAgentState !== "idle"}
            mariaDisabled={mariaDisabled}
            onUrgentMariaClick={reviewUrgentMariaActivity}
            restingLabel="Ready when you are."
            controls={
              <ToolbarControls
                usageRing={<MariaUsageRing state={dailyUsageState} onRefresh={() => { void refreshDailyUsage(); }} />}
                recording={phaseState === "recording"}
                processing={processingDictation}
                requesting={phaseState === "requesting"}
                clipboardActive={clipboardActive}
                shortcutLabel={shortcutLabel}
                withTooltip={false}
                onMicrophone={handleMicrophoneClick}
                onClipboardDictation={handleClipboardDictationClick}
                onOpenRearvy={() => void handleOpenRearvyClick()}
              />
            }
          />
        ) : (
        /* A quiet black tab at rest; the same curved silhouette opens for controls. */
        <NotchShell
          width={expanded ? 390 : 216}
          collapsed={!expanded}
          className={notchStyles.toolbarShell}
        >
          <div
            role="toolbar"
            inert={!expanded}
            aria-label="Rearvy voice and assistant controls."
            className={`absolute inset-0 flex flex-row items-center gap-2 px-5 text-white transition-opacity duration-300 ${
              expanded ? "opacity-100 delay-150" : "pointer-events-none opacity-0"
            }`}
          >
            <MariaOrbButton active={voiceAgentState !== "idle"} disabled={mariaDisabled} state={notch.status} onClick={handleMariaClick} />
            <span className="min-w-0 flex-1 truncate px-2 text-[13px] text-white/60" aria-hidden="true">Ready when you are.</span>
            <ToolbarControls
              usageRing={<MariaUsageRing state={dailyUsageState} onRefresh={() => { void refreshDailyUsage(); }} />}
              recording={phaseState === "recording"}
              processing={processingDictation}
              requesting={phaseState === "requesting"}
              clipboardActive={clipboardActive}
              shortcutLabel={shortcutLabel}
              withTooltip
              onMicrophone={handleMicrophoneClick}
              onClipboardDictation={handleClipboardDictationClick}
              onOpenRearvy={() => void handleOpenRearvyClick()}
            />
            <span className="sr-only" role="status" aria-live="polite">{statusLabel}</span>
          </div>
          <button
            type="button"
            tabIndex={expanded ? -1 : 0}
            aria-label={`Click to expand Rearvy dictation controls. Dictate with ${shortcutLabel}.`}
            title={`Click to dictate ${shortcutLabel}`}
            onClick={() => {
              pointerInsideRef.current = true;
              setExpanded(true);
              void window.electron?.dictation?.setMousePassthrough(false, true).catch(() => undefined);
            }}
            className={`absolute inset-0 flex items-center justify-center rounded-b-[6px] transition-opacity duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
              expanded ? "pointer-events-none opacity-0" : "opacity-100 delay-150"
            }`}
          >
            <span className="sr-only" role="status" aria-live="polite">{statusLabel}</span>
          </button>
        </NotchShell>
        )}

        {notchPanelVisible && (phaseState === "error" || (dictationMode === "clipboard" && phaseState === "done")) && feedback && (
          <p
            role="status"
            aria-live="polite"
            data-notch-region
            className={`mt-3 max-w-[320px] rounded-[10px] border bg-[#101216] px-3 py-2 text-xs shadow-lg ${phaseState === "error" ? "border-amber-400/25 text-amber-100" : "border-white/10 text-white"}`}
          >
            {feedback}
          </p>
        )}
        {online && !historyOpen && <NotchAccessories state={notch} />}

        {!notchPanelVisible && expanded && feedback && (
          <div
            role="status"
            aria-live="polite"
            data-notch-region
            className={`pointer-events-none absolute left-1/2 top-full z-20 mt-2 w-max max-w-[220px] -translate-x-1/2 rounded-[10px] border px-3 py-2 text-xs shadow-lg ${
              phaseState === "error"
                ? "border-amber-400/25 bg-[#101216] text-amber-100"
                : "border-white/10 bg-[#101216] text-white"
            }`}
          >
            {feedback}
          </div>
        )}
        {microphoneRecovery && <div data-notch-region><MicrophoneRecovery
          onStop={cancelMicrophoneCapture}
          onClose={closeMicrophoneHelp}
          onRetry={() => { cancelMicrophoneCapture(); setMicrophoneRecovery(false); void startVoiceAgent(); }}
        /></div>}
      </div>
    </div>
  );
}
