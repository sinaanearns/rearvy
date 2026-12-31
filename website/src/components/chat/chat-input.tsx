"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useRef, useEffect, useState } from "react";
import { VoiceNoteBubble } from "./voice-note-bubble";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MAX_VOICE_NOTE_BYTES } from "@/lib/chat/voice-note";
import { Textarea } from "@/components/ui/textarea";
import {
  ArrowUp,
  Plus,
  Square,
  X,
  Mic,
  FolderOpen,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { staffingIntent } from "@/lib/manpower/routing";
import { selectChatAttachmentFiles } from "@/lib/chat/attachment-intake";
import {
  MAX_CHAT_ATTACHMENTS_PER_MESSAGE,
  MAX_CHAT_ATTACHMENT_SIZE_BYTES,
  formatChatAttachmentSize,
} from "@/lib/chat/attachments";
import { isSafeGeneratedMediaMimeType } from "@/lib/chat/generated-media-url";
import {
  createLiveTranscriptState,
  mergeFinalTranscript,
  mergeLiveTranscript,
  type LiveTranscriptState,
} from "@/lib/chat/live-transcript";
import type { ChatPermissionMode, DesktopWorkspaceScope } from "@/lib/chat/permissions";
import type { ChatModelTier } from "@/lib/ai/models";
import {
  ModelSelectorMenu,
  type ReasoningEffort,
  type ModelSpeed,
} from "./model-selector-menu";
import {
  LOCAL_VOICE_MAX_RECORDING_MS,
  LOCAL_VOICE_MIN_AUDIO_BYTES,
  createAudioRecorder,
  createVoiceRequestId,
  getLocalVoiceFailureMessage,
  hasLocalVoiceCapturePrimitives,
  transcribeWithLocalVoice,
  isWindowsOfflineSpeech,
  type LocalVoiceDebugMetadata,
} from "@/lib/audio/local-transcription";
import { AssemblyAiLiveTranscriptSession } from "@/lib/voice/assemblyai-live-transcript";
import { createClientLogger } from "@/lib/client-diagnostics";
import { toast } from "sonner";
import { useWindowsVision } from "./windows-vision";
import { hostedDocumentPrompt, isPdfAttachment, readAttachmentText } from "@/lib/desktop/chat-perception";
import { useAuth } from "@/components/auth-provider";
import { useDailyAiUsage } from "@/app/dictation-overlay/use-daily-ai-usage";
import { MariaUsageRing } from "@/app/dictation-overlay/notch/maria-usage-ring";

interface ChatInputProps {
  /** A predicted next message shown as the placeholder; Tab fills it in. */
  suggestion?: string;
  /** Messages the user already sent in this chat, oldest first; the Up arrow recalls them. */
  sentHistory?: string[];
  input: string;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  onSend: (text: string, files?: File[], attachmentText?: string) => void;
  isLoading: boolean;
  queuedMessageCount: number;
  onStop: () => void;
  workspaceScope?: DesktopWorkspaceScope;
  onPickWorkspaceFolder?: () => void;
  placeholder?: string | null;
  permissionMode?: ChatPermissionMode;
  onPermissionModeChange?: (mode: ChatPermissionMode) => void;
  model?: ChatModelTier;
  onModelChange?: (model: ChatModelTier) => void;
  effort?: ReasoningEffort;
  onEffortChange?: (effort: ReasoningEffort) => void;
  speed?: ModelSpeed;
  onSpeedChange?: (speed: ModelSpeed) => void;
}

type PendingFile = {
  file: File;
  id: string;
  preview: string;
};

type SpeechRecognitionResultLike = {
  isFinal: boolean;
  0: {
    transcript: string;
  };
};

type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
};

type SpeechRecognitionErrorEventLike = {
  error?: string;
  message?: string;
  type?: string;
};

type SpeechRecognitionInstance = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

type BrowserFileSystemEntry = BrowserFileSystemFileEntry | BrowserFileSystemDirectoryEntry;

type BrowserFileSystemFileEntry = {
  isFile: true;
  isDirectory: false;
  name: string;
  file: (success: (file: File) => void, failure?: (error: DOMException) => void) => void;
};

type BrowserFileSystemDirectoryEntry = {
  isFile: false;
  isDirectory: true;
  name: string;
  createReader: () => BrowserFileSystemDirectoryReader;
};

function ignoreExpectedChatInputBrowserError(error: unknown) {
  void error;
}

type BrowserFileSystemDirectoryReader = {
  readEntries: (
    success: (entries: BrowserFileSystemEntry[]) => void,
    failure?: (error: DOMException) => void
  ) => void;
};

const log = createClientLogger("ChatInput");

type DataTransferItemWithEntry = {
  webkitGetAsEntry?: () => unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isBrowserFileSystemEntry(value: unknown): value is BrowserFileSystemEntry {
  if (!isRecord(value) || typeof value.name !== "string") {
    return false;
  }

  if (value.isFile === true) {
    return value.isDirectory === false && typeof value.file === "function";
  }

  if (value.isDirectory === true) {
    return value.isFile === false && typeof value.createReader === "function";
  }

  return false;
}

function getDataTransferItemEntry(item: DataTransferItem): BrowserFileSystemEntry | null {
  const entryGetter = (item as DataTransferItemWithEntry).webkitGetAsEntry;
  if (typeof entryGetter !== "function") {
    return null;
  }

  const entry = entryGetter.call(item);
  return isBrowserFileSystemEntry(entry) ? entry : null;
}

function RecordedNoteDraft({ file, transcript }: { file: File; transcript: string }) {
  const load = useCallback(async () => file, [file]);
  return <VoiceNoteBubble load={load} transcript={transcript} />;
}

function createPendingFile(file: File): PendingFile {
  const hasImagePreview = isSafeGeneratedMediaMimeType(file.type, "image");

  return {
    file,
    id: Math.random().toString(36).substring(7),
    preview: hasImagePreview ? URL.createObjectURL(file) : "",
  };
}

function normalizePastedImage(file: File, index: number) {
  if (file.name) {
    return file;
  }

  const extension = file.type.split("/")[1] || "png";

  return new File([file], `pasted-image-${Date.now()}-${index}.${extension}`, {
    type: file.type || "image/png",
    lastModified: Date.now(),
  });
}

function revokePendingFilePreview(file: PendingFile) {
  if (file.preview) {
    URL.revokeObjectURL(file.preview);
  }
}

function getWorkspaceScopeLabel(scope?: DesktopWorkspaceScope) {
  const path = scope?.path?.trim();
  if (!path) {
    return "Work in a Folder";
  }

  const basename = path
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean)
    .pop();

  return basename ? `Working in ${basename}` : "Work in a Folder";
}

function getSpeechRecognitionConstructor() {
  if (typeof window === "undefined") {
    return null;
  }

  const speechRecognitionWindow = window as Window & {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };

  return speechRecognitionWindow.SpeechRecognition || speechRecognitionWindow.webkitSpeechRecognition || null;
}

function getSpeechRecognitionErrorCode(error: unknown) {
  if (isRecord(error)) {
    const errorCode = typeof error.error === "string" ? error.error : "";
    const message = typeof error.message === "string" ? error.message : "";
    const type = typeof error.type === "string" ? error.type : "";

    return errorCode || message || type || "unknown";
  }

  return "unknown";
}

function getSpeechRecognitionTranscript(event: SpeechRecognitionEventLike) {
  const transcriptParts: string[] = [];

  for (let index = 0; index < event.results.length; index += 1) {
    const transcript = event.results[index]?.[0]?.transcript?.trim();
    if (transcript) {
      transcriptParts.push(transcript);
    }
  }

  return transcriptParts.join(" ");
}

function getVoiceListeningStatus(hasLiveTranscript: boolean) {
  return hasLiveTranscript
    ? "Listening... Live transcript appears in the message box."
    : "Listening...";
}

export function ChatInput({
  suggestion,
  sentHistory,
  input,
  setInput,
  onSend,
  isLoading,
  queuedMessageCount,
  onStop,
  workspaceScope,
  onPickWorkspaceFolder,
  placeholder,
  permissionMode = "approval",
  onPermissionModeChange,
  model,
  onModelChange,
  effort,
  onEffortChange,
  speed,
  onSpeedChange,
}: ChatInputProps) {
  const { user } = useAuth();
  const imagePicker = useRef<HTMLInputElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const { state: dailyUsageState, refresh: refreshDailyUsage } = useDailyAiUsage(user?.uid ?? null);
  const wasLoadingRef = useRef(isLoading);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // The usage ring refreshes slowly in the background; a finished reply is when the balance changes.
  useEffect(() => {
    if (wasLoadingRef.current && !isLoading) void refreshDailyUsage(true);
    wasLoadingRef.current = isLoading;
  }, [isLoading, refreshDailyUsage]);
  const selectedFilesRef = useRef<PendingFile[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<PendingFile[]>([]);

  // Voice to text state
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeechSupported, setIsSpeechSupported] = useState(false);
  const [isAudioCaptureSupported, setIsAudioCaptureSupported] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const recordingNote = useRef(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const recordingTimeoutRef = useRef<number | null>(null);
  const recordingStartedAtRef = useRef<number | null>(null);
  const voiceRecordingRequestIdRef = useRef("");
  const inputValueRef = useRef(input);
  const liveTranscriptRef = useRef<LiveTranscriptState | null>(null);
  const liveSpeechShouldRunRef = useRef(false);
  const speechRecognitionRestartTimeoutRef = useRef<number | null>(null);
  const localCaptureActiveRef = useRef(false);
  const captureSessionRef = useRef<symbol | null>(null);
  // Web Speech preview is not always available (Electron/runtimes without the
  // service); AssemblyAI streaming is the live preview fallback for a recording.
  const liveFallbackSessionRef = useRef<AssemblyAiLiveTranscriptSession | null>(null);

  const stopLiveFallbackSession = useCallback(() => {
    liveFallbackSessionRef.current?.stop();
    liveFallbackSessionRef.current = null;
  }, []);

  // Keep a synchronous copy so rapid recognition events and user edits are
  // merged against the latest composer value before React re-renders.
  inputValueRef.current = input;

  const clearSpeechRecognitionRestart = useCallback(() => {
    if (speechRecognitionRestartTimeoutRef.current !== null) {
      window.clearTimeout(speechRecognitionRestartTimeoutRef.current);
      speechRecognitionRestartTimeoutRef.current = null;
    }
  }, []);

  const startLiveSpeechRecognition = useCallback(() => {
    const recognition = recognitionRef.current;
    if (!recognition) {
      return false;
    }

    clearSpeechRecognitionRestart();
    liveSpeechShouldRunRef.current = true;

    try {
      recognition.start();
      return true;
    } catch (error) {
      liveSpeechShouldRunRef.current = false;
      log.debug("Live speech recognition could not start:", error);
      return false;
    }
  }, [clearSpeechRecognitionRestart]);

  const stopLiveSpeechRecognition = useCallback(() => {
    liveSpeechShouldRunRef.current = false;
    clearSpeechRecognitionRestart();

    try {
      recognitionRef.current?.stop();
    } catch (error) {
      ignoreExpectedChatInputBrowserError(error);
    }
  }, [clearSpeechRecognitionRestart]);

    const beginLiveTranscript = useCallback(() => {
    liveTranscriptRef.current = createLiveTranscriptState(inputValueRef.current);
  }, []);

  const applyLiveTranscript = useCallback(
    (nextRecognizedText: string) => {
      if (!nextRecognizedText.trim() || !liveTranscriptRef.current) {
        return;
      }

      const merged = mergeLiveTranscript(
        liveTranscriptRef.current,
        inputValueRef.current,
        nextRecognizedText
      );
      liveTranscriptRef.current = merged.state;
      inputValueRef.current = merged.input;
      setInput(merged.input);
      setVoiceError(null);
    },
    [setInput]
  );

  /**
   * Starts the AssemblyAI streaming fallback so a recording still previews live
   * text when Web Speech is missing or fails mid-recording. The final text from
   * the transcription endpoint still replaces this preview on Stop, and the
   * live merge keeps treating the preview as interim text.
   */
  const startLiveFallbackTranscript = useCallback(
    (stream: MediaStream | null) => {
      if (!stream || liveFallbackSessionRef.current || !hasLocalVoiceCapturePrimitives()) {
        return;
      }

      const session = new AssemblyAiLiveTranscriptSession({
        stream,
        onTranscript: (transcript) => {
          if (liveSpeechShouldRunRef.current) {
            return;
          }
          setVoiceStatus(getVoiceListeningStatus(Boolean(transcript)));
          applyLiveTranscript(transcript);
        },
        onError: () => {
          liveFallbackSessionRef.current = null;
        },
      });
      liveFallbackSessionRef.current = session;
      void session.start();
    },
    [applyLiveTranscript]
  );

  const applyFinalTranscript = useCallback(
    (finalTranscript: string) => {
      if (!finalTranscript.trim() || !liveTranscriptRef.current) {
        return;
      }

      const merged = mergeFinalTranscript(
        liveTranscriptRef.current,
        inputValueRef.current,
        finalTranscript
      );
      liveTranscriptRef.current = null;
      inputValueRef.current = merged.input;
      setInput(merged.input);
    },
    [setInput]
  );

  // Use SpeechRecognition as a live preview in both hosted web and desktop
  // capture modes. Recorded audio goes to the shared transcription endpoint
  // after Stop, and its final text replaces the preview without overwriting edits.
  useEffect(() => {
    if (typeof window === "undefined") return;

    // Both hosted web and desktop capture use the authenticated web endpoint.
    // A desktop bridge or a reachable localhost service is not required.
    setIsAudioCaptureSupported(hasLocalVoiceCapturePrimitives());
    const SpeechRecognition = getSpeechRecognitionConstructor();
    setIsSpeechSupported(Boolean(SpeechRecognition));

    if (!SpeechRecognition) {
      recognitionRef.current = null;
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";
    recognitionRef.current = recognition;

    recognition.onresult = (event) => {
      applyLiveTranscript(getSpeechRecognitionTranscript(event));
    };
    recognition.onerror = (event) => {
      const errorCode = getSpeechRecognitionErrorCode(event);
      if (errorCode === "aborted" || errorCode === "no-speech") {
        return;
      }

      liveSpeechShouldRunRef.current = false;
      clearSpeechRecognitionRestart();

      if (localCaptureActiveRef.current) {
        setVoiceStatus(getVoiceListeningStatus(false));
        // Web Speech failed mid-recording; stream to AssemblyAI so the live
        // preview keeps working instead of falling back to silence.
        startLiveFallbackTranscript(mediaStreamRef.current);
        return;
      }

      setVoiceStatus(null);
      setVoiceError("Browser voice input failed. Check microphone permissions and try again.");
      setIsRecording(false);
      liveTranscriptRef.current = null;
    };
    recognition.onend = () => {
      if (liveSpeechShouldRunRef.current) {
        if (speechRecognitionRestartTimeoutRef.current === null) {
          speechRecognitionRestartTimeoutRef.current = window.setTimeout(() => {
            speechRecognitionRestartTimeoutRef.current = null;
            if (!liveSpeechShouldRunRef.current) {
              return;
            }

            try {
              recognition.start();
            } catch (error) {
              liveSpeechShouldRunRef.current = false;
              log.debug("Live speech recognition could not restart:", error);
              if (localCaptureActiveRef.current) {
                setVoiceStatus(getVoiceListeningStatus(false));
                // Restart failed; keep the live preview via AssemblyAI streaming.
                startLiveFallbackTranscript(mediaStreamRef.current);
              } else {
                setVoiceStatus(null);
                setIsRecording(false);
                setVoiceError("Browser voice input stopped. Check microphone permissions and try again.");
                liveTranscriptRef.current = null;
              }
            }
          }, 150);
        }
        return;
      }

      if (localCaptureActiveRef.current) {
        return;
      }

      setVoiceStatus(null);
      setIsRecording(false);
      liveTranscriptRef.current = null;
    };

    return () => {
      liveSpeechShouldRunRef.current = false;
      clearSpeechRecognitionRestart();
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.stop();
      } catch (error) {
        ignoreExpectedChatInputBrowserError(error);
      }
      if (recognitionRef.current === recognition) {
        recognitionRef.current = null;
      }
    };
  }, [applyLiveTranscript, clearSpeechRecognitionRestart]);

  const clearRecordingTimeout = useCallback(() => {
    if (recordingTimeoutRef.current !== null) {
      window.clearTimeout(recordingTimeoutRef.current);
      recordingTimeoutRef.current = null;
    }
  }, []);

  const stopRecordingTracks = useCallback(() => {
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
  }, []);

  const finishLocalVoiceRecording = useCallback(async (blob: Blob, metadata: LocalVoiceDebugMetadata, offline: boolean) => {
    const captureSession = captureSessionRef.current;
    if (!captureSession) return;
    if (!blob.size || blob.size < LOCAL_VOICE_MIN_AUDIO_BYTES) {
      captureSessionRef.current = null;
      localCaptureActiveRef.current = false;
      liveTranscriptRef.current = null;
      setVoiceStatus(null);
      setVoiceError("I did not catch that.");
      return;
    }

    setIsTranscribing(true);
    setVoiceStatus("Transcribing...");
    setVoiceError(null);

    try {
      const transcript = await transcribeWithLocalVoice(
        blob,
        {
          ...metadata,
          audioBytes: blob.size,
          mimeType: blob.type || metadata.mimeType,
        },
        { offline }
      );

      if (captureSessionRef.current !== captureSession) return;
      if (!transcript) {
        setVoiceStatus(null);
        setVoiceError("I did not catch that.");
        return;
      }

      if (recordingNote.current) {
        const type = blob.type.split(";")[0].toLowerCase();
        if (blob.size > MAX_VOICE_NOTE_BYTES || !["audio/webm", "audio/ogg", "audio/mp4"].includes(type)) {
          setVoiceStatus(null);
          setVoiceError("Couldn’t attach this recording. Try a shorter voice note.");
          return;
        }
        setSelectedFiles([createPendingFile(new File([blob], "Rearvy-voice-note", {type}))]);
      }
      applyFinalTranscript(transcript);
      setVoiceStatus(null);
      setVoiceError(null);
      textareaRef.current?.focus();
    } catch (error) {
      if (captureSessionRef.current !== captureSession) return;
      log.warn("Chat voice transcription failed:", error);
      setVoiceStatus(null);
      setVoiceError(getLocalVoiceFailureMessage(error));
    } finally {
      if (captureSessionRef.current === captureSession) {
        captureSessionRef.current = null;
        localCaptureActiveRef.current = false;
        liveTranscriptRef.current = null;
        setIsTranscribing(false);
      }
    }
  }, [applyFinalTranscript]);

  const stopLocalVoiceRecording = () => {
    clearRecordingTimeout();
    stopLiveSpeechRecognition();
    stopLiveFallbackSession();
    const recorder = mediaRecorderRef.current;
    if (!recorder) {
      captureSessionRef.current = null;
      localCaptureActiveRef.current = false;
      liveTranscriptRef.current = null;
      setIsRecording(false);
      setVoiceStatus(null);
      stopRecordingTracks();
      return;
    }

    if (recorder.state !== "inactive") {
      try {
        recorder.requestData();
      } catch (error) {
        ignoreExpectedChatInputBrowserError(error);
      }
      recorder.stop();
    }
  };

  const startLocalVoiceRecording = async (asNote = false) => {
    recordingNote.current = asNote;
    if (typeof navigator.mediaDevices?.getUserMedia !== "function" || typeof MediaRecorder === "undefined") {
      setVoiceStatus(null);
      setVoiceError("Microphone recording is not available.");
      return;
    }

    const captureRequest = Symbol("voice-capture");
    captureSessionRef.current = captureRequest;
    try {
      setIsRecording(true);
      setVoiceStatus("Waiting for microphone permission…");
      setVoiceError(null);
      beginLiveTranscript();
      localCaptureActiveRef.current = true;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // Stop or navigation may happen while the browser's permission prompt is open.
      if (captureSessionRef.current !== captureRequest) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      mediaStreamRef.current = stream;
      const recorder = createAudioRecorder(stream);
      const offline = isWindowsOfflineSpeech();
      const hasLiveTranscript = !offline && startLiveSpeechRecognition();
      const requestId = createVoiceRequestId();
      audioChunksRef.current = [];
      mediaRecorderRef.current = recorder;
      recordingStartedAtRef.current = performance.now();
      voiceRecordingRequestIdRef.current = requestId;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size) {
          audioChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        clearRecordingTimeout();
        stopLiveSpeechRecognition();
        const durationMs =
          recordingStartedAtRef.current === null
            ? 0
            : Math.max(0, Math.round(performance.now() - recordingStartedAtRef.current));
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        const metadata: LocalVoiceDebugMetadata = {
          requestId: voiceRecordingRequestIdRef.current || createVoiceRequestId(),
          audioBytes: blob.size,
          mimeType: blob.type || recorder.mimeType || "unknown",
          durationMs,
        };

        audioChunksRef.current = [];
        mediaRecorderRef.current = null;
        recordingStartedAtRef.current = null;
        voiceRecordingRequestIdRef.current = "";
        setIsRecording(false);
        stopRecordingTracks();
        void finishLocalVoiceRecording(blob, metadata, offline);
      };

      recorder.start();
      setIsRecording(true);
      setVoiceStatus(getVoiceListeningStatus(hasLiveTranscript));
      // Web Speech is not running for this recording (missing constructor or a
      // failed start); stream the microphone to AssemblyAI for the preview.
      if (!offline && !hasLiveTranscript) {
        startLiveFallbackTranscript(stream);
      }
      recordingTimeoutRef.current = window.setTimeout(
        stopLocalVoiceRecording,
        asNote ? 30_000 : LOCAL_VOICE_MAX_RECORDING_MS
      );
    } catch (error) {
      if (captureSessionRef.current !== captureRequest) return;
      captureSessionRef.current = null;
      const errorName = error instanceof DOMException ? error.name : "";
      setIsRecording(false);
      setVoiceStatus(null);
      localCaptureActiveRef.current = false;
      liveTranscriptRef.current = null;
      stopLiveSpeechRecognition();
      stopLiveFallbackSession();
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        recorder.ondataavailable = null;
        recorder.onstop = null;
      }
      mediaRecorderRef.current = null;
      audioChunksRef.current = [];
      recordingStartedAtRef.current = null;
      voiceRecordingRequestIdRef.current = "";
      stopRecordingTracks();
      setVoiceError(
        errorName === "NotAllowedError" || errorName === "PermissionDeniedError"
          ? "Microphone permission needed."
          : "Could not start microphone recording."
      );
    }
  };

  useEffect(() => {
    return () => {
      captureSessionRef.current = null;
      clearRecordingTimeout();
      localCaptureActiveRef.current = false;
      liveTranscriptRef.current = null;
      stopLiveSpeechRecognition();
      stopLiveFallbackSession();
      try {
        const recorder = mediaRecorderRef.current;
        if (recorder) {
          recorder.ondataavailable = null;
          recorder.onstop = null;
          if (recorder.state !== "inactive") {
            recorder.stop();
          }
        }
      } catch (error) {
        ignoreExpectedChatInputBrowserError(error);
      }
      stopRecordingTracks();
      mediaRecorderRef.current = null;
      audioChunksRef.current = [];
      recordingStartedAtRef.current = null;
      voiceRecordingRequestIdRef.current = "";
    };
  }, [clearRecordingTimeout, stopLiveSpeechRecognition, stopRecordingTracks]);

  const handleMicClick = () => {
    if (isTranscribing) {
      return;
    }

    if (isAudioCaptureSupported) {
      if (isRecording) {
        stopLocalVoiceRecording();
      } else {
        void startLocalVoiceRecording();
      }
      return;
    }

    if (isWindowsOfflineSpeech() || !recognitionRef.current) {
      setVoiceError("Voice input is not supported in this browser.");
      return;
    }

    if (isRecording) {
      stopLiveSpeechRecognition();
      setIsRecording(false);
      setVoiceStatus(null);
    } else {
      setVoiceError(null);
      beginLiveTranscript();
      if (startLiveSpeechRecognition()) {
        setIsRecording(true);
        setVoiceStatus(getVoiceListeningStatus(true));
      } else {
        setIsRecording(false);
        setVoiceStatus(null);
        setVoiceError("Microphone is already in use. Please wait and try again.");
        liveTranscriptRef.current = null;
      }
    }
  };

  const appendFiles = (files: File[]) => {
    if (files.length === 0) {
      return;
    }

    if ((recordingNote.current && (isRecording || isTranscribing)) || selectedFilesRef.current.some(item => item.file.name === "Rearvy-voice-note")) {
      toast.error("Send or remove the voice note before adding another attachment.");
      return;
    }
    const { accepted, rejected } = selectChatAttachmentFiles(
      files,
      selectedFilesRef.current.length,
      staffingIntent(inputValueRef.current) ? 400 : MAX_CHAT_ATTACHMENTS_PER_MESSAGE
    );

    const oversized = rejected.find((item) => item.reason === "size");
    if (oversized) {
      toast.error(
        `${oversized.file.name || "Attachment"} is larger than ${formatChatAttachmentSize(MAX_CHAT_ATTACHMENT_SIZE_BYTES)}.${oversized.file.type.startsWith("video/") ? " Send /motion, then select your video locally." : ""}`
      );
    }

    if (rejected.some((item) => item.reason === "limit")) {
      toast.error(`Attach up to ${MAX_CHAT_ATTACHMENTS_PER_MESSAGE} files.`);
    }

    if (accepted.length > 0) {
      setSelectedFiles((prev) => [...prev, ...accepted.map(createPendingFile)]);
    }
  };

  // Auto-resize textarea
  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.style.height = "auto";
      textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
    }
  }, [input]);

  useEffect(() => {
    selectedFilesRef.current = selectedFiles;
  }, [selectedFiles]);

  useEffect(() => {
    return () => {
      for (const file of selectedFilesRef.current) {
        if (file.preview) {
          URL.revokeObjectURL(file.preview);
        }
      }
    };
  }, []);

  // Up/Down walk back through what the user already sent, like a shell. -1 means
  // "not browsing"; typing or sending leaves history mode.
  const historyIndexRef = useRef(-1);
  const historyDraftRef = useRef("");

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    historyIndexRef.current = -1;
    inputValueRef.current = e.target.value;
    setInput(e.target.value);
  };

  const showHistoryEntry = (value: string) => {
    inputValueRef.current = value;
    setInput(value);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) el.setSelectionRange(value.length, value.length);
    });
  };

  const vision = useWindowsVision();
  const pendingScan = useRef<AbortController | null>(null);
  const [scanning, setScanning] = useState(false);
  useEffect(() => () => pendingScan.current?.abort(), []);
  const pickAttachments = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (event.currentTarget === imagePicker.current) {
      const images = files.filter(file => isSafeGeneratedMediaMimeType(file.type, "image"));
      if (images.length !== files.length) toast.error("Choose a JPEG, PNG, WebP, GIF or AVIF image.");
      appendFiles(images);
    } else {
      appendFiles(files);
    }
  };

  const submitCurrentMessage = async () => {
    if (pendingScan.current) return;
    if (recordingNote.current && (isRecording || isTranscribing)) return;
    if (!input.trim() && selectedFiles.some(item => item.file.name === "Rearvy-voice-note")) return;
    if (input.trim() || selectedFiles.length > 0) {
      const files = selectedFiles.map(f => f.file);
      let attachmentText = "";
      const read = window.electron?.system?.readDocument;
      if (files.length > MAX_CHAT_ATTACHMENTS_PER_MESSAGE && !staffingIntent(input)) {
        toast.error("Use /manpower to process a staffing batch.");
        return;
      }
      if (files.length && read && !staffingIntent(input)) {
        const task = new AbortController();
        pendingScan.current = task;
        setScanning(true);
        try {
          attachmentText = await readAttachmentText(files, input.trim(), read, task.signal);
          if (task.signal.aborted || inputValueRef.current !== input || selectedFilesRef.current !== selectedFiles) return;
          if (files.some(isPdfAttachment) && (process.env.NEXT_PUBLIC_DESKTOP_BUILD === "true" || process.env.NEXT_PUBLIC_REARVY_EDGE_CHAT === "1")) {
            hostedDocumentPrompt(input, attachmentText);
          }
        } catch (error) {
          if (!task.signal.aborted) toast.error(error instanceof Error ? error.message : "Could not read this document.");
          return;
        } finally {
          pendingScan.current = null;
          if (!task.signal.aborted) setScanning(false);
        }
      }
      if (!files.length && vision.needsCamera(input)) {
        if (isRecording || isTranscribing || isLoading) {
          toast.error("Finish recording or sending before using the camera.");
          return;
        }
        const frame = await vision.capture();
        if (!frame || inputValueRef.current !== input || selectedFilesRef.current.length) return;
        files.push(frame);
      }
      historyIndexRef.current = -1;
      onSend(input, files, attachmentText);
      selectedFiles.forEach(revokePendingFilePreview);
      selectedFilesRef.current = [];
      setSelectedFiles([]);
      inputValueRef.current = "";
      setInput("");
    }
  };

  const handleFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    submitCurrentMessage();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Tab" && !e.shiftKey && suggestion && input === "" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      historyIndexRef.current = -1;
      showHistoryEntry(suggestion);
      return;
    }
    const history = sentHistory ?? [];
    if (
      (e.key === "ArrowUp" || e.key === "ArrowDown") &&
      history.length > 0 &&
      !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey &&
      !e.nativeEvent.isComposing
    ) {
      const el = e.currentTarget;
      const browsing = historyIndexRef.current !== -1;
      // Only take the key when it cannot move the caret: an empty box, or the caret at the very start (Up) / end (Down) while browsing.
      const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
      const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
      if (e.key === "ArrowUp" && (input === "" || (atStart && !browsing) || (browsing && atStart))) {
        e.preventDefault();
        if (!browsing) historyDraftRef.current = input;
        const next = browsing ? Math.max(0, historyIndexRef.current - 1) : history.length - 1;
        historyIndexRef.current = next;
        showHistoryEntry(history[next]);
        return;
      }
      if (e.key === "ArrowDown" && browsing && atEnd) {
        e.preventDefault();
        const next = historyIndexRef.current + 1;
        if (next >= history.length) {
          historyIndexRef.current = -1;
          showHistoryEntry(historyDraftRef.current);
        } else {
          historyIndexRef.current = next;
          showHistoryEntry(history[next]);
        }
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitCurrentMessage();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const imageFilesFromItems = Array.from(e.clipboardData.items)
      .filter(
        (item) =>
          item.kind === "file" &&
          isSafeGeneratedMediaMimeType(item.type, "image")
      )
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))
      .map(normalizePastedImage);

    const imageFiles =
      imageFilesFromItems.length > 0
        ? imageFilesFromItems
        : Array.from(e.clipboardData.files)
            .filter((file) => isSafeGeneratedMediaMimeType(file.type, "image"))
            .map(normalizePastedImage);

    if (imageFiles.length === 0) {
      return;
    }

    e.preventDefault();
    appendFiles(imageFiles);
  };

  // Traverse dropped folders and files (supports directory entries in Chromium-based browsers)
  const traverseFileTree = (entry: BrowserFileSystemEntry | null, path = "", collected: File[] = []): Promise<void> =>
    new Promise((resolve) => {
      if (!entry) return resolve();

      if (entry.isFile) {
        entry.file((file: File) => {
          collected.push(file);
          resolve();
        }, () => resolve());
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const readEntries = () => {
          reader.readEntries(async (entries) => {
            if (!entries || entries.length === 0) return resolve();
            await Promise.all(entries.map((e) => traverseFileTree(e, `${path}${entry.name}/`, collected)));
            // continue reading until no more entries
            readEntries();
          }, () => resolve());
        };
        readEntries();
      } else {
        resolve();
      }
    });

  const getFilesFromDataTransfer = async (dt: DataTransfer) => {
    const files: File[] = [];

    // Prefer items (allows directories via webkitGetAsEntry)
    if (dt.items && dt.items.length > 0) {
      const items = Array.from(dt.items);
      for (const item of items) {
        try {
          const entry = getDataTransferItemEntry(item);
          if (entry) {
            // traverse folder/file entries
            // traverseFileTree will push files into `files`
            await traverseFileTree(entry, "", files);
          } else {
            const f = item.getAsFile?.();
            if (f) files.push(f);
          }
        } catch {
          const f = item.getAsFile?.();
          if (f) files.push(f);
        }
      }
    } else if (dt.files && dt.files.length > 0) {
      files.push(...Array.from(dt.files));
    }

    return files;
  };

  const handleDrop = async (e: React.DragEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.stopPropagation();

    const dt = e.dataTransfer;
    if (!dt) return;

    const droppedFiles = await getFilesFromDataTransfer(dt);
    if (droppedFiles.length > 0) {
      appendFiles(droppedFiles);
    }
  };

  const removeFile = (id: string) => {
    setSelectedFiles((prev) => {
      const filtered = prev.filter((f) => f.id !== id);
      const removed = prev.find((f) => f.id === id);
      if (removed) {
        revokePendingFilePreview(removed);
      }
      return filtered;
    });
  };

  const hasDraft = !(recordingNote.current && (isRecording || isTranscribing)) &&
    (input.trim().length > 0 || selectedFiles.some(item => item.file.name !== "Rearvy-voice-note"));
  const workspaceLabel = getWorkspaceScopeLabel(workspaceScope);
  const hasWorkspaceScope = Boolean(workspaceScope?.path?.trim());

  return (
    <>
      <form
        onSubmit={handleFormSubmit}
        onDragOver={(e) => {
          e.preventDefault();
        }}
        onDrop={handleDrop}
        className="@container relative mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-2"
      >

        {vision.panel}
        {scanning && <span role="status" className="text-sm text-muted-foreground">Reading attachments on this PC…</span>}
        {/* File Previews */}
        {selectedFiles.length > 0 && (
          <div className="flex flex-wrap gap-2 pb-2">
            {selectedFiles.map((file) => (
              <div key={file.id} className="relative group animate-in fade-in zoom-in duration-200">
                {file.file.name === "Rearvy-voice-note" ? (
                  <RecordedNoteDraft file={file.file} transcript={input} />
                ) : file.preview ? (
                  <div className="h-16 w-16 overflow-hidden rounded-[8px] border border-border bg-muted">
                    <Image
                      src={file.preview}
                      alt="preview"
                      width={64}
                      height={64}
                      unoptimized
                      className="h-full w-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-[8px] border border-border bg-muted">
                    <span className="truncate px-1 text-[11px] font-medium text-muted-foreground">
                      {file.file.name.split('.').pop()}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${file.file.name === "Rearvy-voice-note" ? "voice note" : file.file.name}`}
                  onClick={() => removeFile(file.id)}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-[8px] border border-background bg-red-500 text-white opacity-0 shadow-sm transition-opacity group-hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Input Area */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 @3xl:flex-nowrap @3xl:items-end rounded-[8px] border border-border/70 bg-card/85 p-1.5 shadow-sm shadow-slate-950/[0.04] backdrop-blur-xl sm:gap-2 sm:p-2">
          <input ref={imagePicker} hidden multiple type="file" accept="image/jpeg,image/png,image/gif,image/webp,image/avif" onChange={pickAttachments} />
          <input ref={filePicker} hidden multiple type="file" onChange={pickAttachments} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" aria-label="Chat tools">
                <Plus className="h-5 w-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="bg-black text-white" align="start" onCloseAutoFocus={(event) => {
              event.preventDefault();
              textareaRef.current?.focus();
            }}>
              <DropdownMenuItem onSelect={() => imagePicker.current?.click()}>
                <span aria-hidden="true">🖼️</span> Attach image
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => filePicker.current?.click()}>
                <span aria-hidden="true">📎</span> Attach a file
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* Voice to text button */}
          <Button
            type="button"
            size="icon"
            variant={isRecording ? "secondary" : "ghost"}
            onClick={handleMicClick}
            className={cn(
              "order-1 h-10 w-10 self-start rounded-[8px] text-muted-foreground transition-all hover:bg-muted/80 sm:h-[44px] sm:w-[44px] @3xl:order-none @3xl:self-auto",
              isRecording && "bg-green-100 text-green-700 scale-105"
            )}
            aria-label={isRecording ? "Stop recording" : "Start voice input"}
            title={
              isAudioCaptureSupported
                ? isRecording
                  ? "Stop and transcribe voice"
                  : "Start voice input"
                : isSpeechSupported
                  ? isRecording
                    ? "Stop voice input"
                    : "Start voice input"
                  : "Voice input is not supported in this browser"
            }
            disabled={(!isSpeechSupported && !isAudioCaptureSupported) || isTranscribing}
          >
            <Mic className={cn("h-5 w-5", isRecording && "animate-pulse")}/>
          </Button>

          <div className="contents @3xl:relative @3xl:block @3xl:min-w-0 @3xl:flex-1">
            <div className="relative order-2 min-w-0 flex-[1_1_calc(100%-3.5rem)] @3xl:order-none @3xl:flex-none">
            <Textarea
              ref={textareaRef}
              value={input}
              aria-label="Message"
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                placeholder ||
                (suggestion ? suggestion + "  ·  Tab" : null) ||
                "Ask Rearvy to do anything allowed. It will execute, ask for missing details, or stop safely."
              }
              className="min-h-[72px] max-h-[200px] resize-none rounded-[8px] border-0 bg-transparent px-2.5 py-2 text-[14px] shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 sm:px-3 sm:text-[15px] @3xl:min-h-[44px]"
              rows={1}
            />
            </div>
          </div>

          {model && onModelChange && (
            <ModelSelectorMenu
              desktopProviders
              model={model}
              onModelChange={onModelChange}
              effort={effort}
              onEffortChange={onEffortChange}
              speed={speed}
              onSpeedChange={onSpeedChange}
              disabled={isLoading}
              className="order-4 ml-auto h-10 shrink-0 sm:h-[44px] @3xl:order-none @3xl:ml-0"
            />
          )}

          {isLoading && (
            <Button
              type="button"
              size="icon"
              variant="outline"
              onClick={onStop}
              className="order-5 h-10 w-10 shrink-0 rounded-[8px] border-border/70 bg-background/70 sm:h-[44px] sm:w-[44px] @3xl:order-none"
              aria-label="Stop response"
              title="Stop response"
            >
              <Square className="h-4 w-4" />
            </Button>
          )}

          {(!isLoading || hasDraft) && (
            <Button
              type="submit"
              size="icon"
              disabled={!hasDraft}
              className={cn(
                "order-5 h-10 w-10 shrink-0 rounded-[8px] sm:h-[44px] sm:w-[44px] @3xl:order-none",
                !(model && onModelChange) && "ml-auto @3xl:ml-0"
              )}
              aria-label={isLoading ? "Queue message" : "Send message"}
              title={isLoading ? "Queue message" : "Send message"}
            >
              <ArrowUp className="h-4 w-4" />
            </Button>
          )}
        </div>

        <div className="mx-2 flex flex-wrap items-center gap-2 self-start">
          {onPermissionModeChange && (
            <button
              type="button"
              onClick={() =>
                onPermissionModeChange(
                  permissionMode === "full-access" ? "approval" : "full-access"
                )
              }
              className={cn(
                "flex items-center gap-1.5 rounded-[8px] border px-2.5 py-1 text-xs font-medium transition-all shadow-sm",
                permissionMode === "full-access"
                  ? "border-red-500/40 bg-red-500/10 text-red-400 hover:bg-red-500/20"
                  : "border-blue-500/40 bg-blue-500/10 text-blue-400 hover:bg-blue-500/20"
              )}
              title={
                permissionMode === "full-access"
                  ? "Full Access System: Executes actions automatically without warnings or approval prompts"
                  : "Approval System: Asks before AI uses terminal or performs security-sensitive actions"
              }
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full transition-all",
                  permissionMode === "full-access"
                    ? "bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.8)] animate-pulse"
                    : "bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.8)]"
                )}
              />
              <span>
                {permissionMode === "full-access" ? "Full Access System" : "Approval System"}
              </span>
            </button>
          )}

          {onPickWorkspaceFolder && (
            <button
              type="button"
              onClick={onPickWorkspaceFolder}
              className="flex min-w-0 items-center gap-2 rounded-[8px] px-2 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
              aria-label={hasWorkspaceScope ? workspaceLabel : "Choose a folder for this chat"}
              title={workspaceScope?.path || workspaceLabel}
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 truncate">{workspaceLabel}</span>
            </button>
          )}

          <div className="ml-auto text-foreground">
            <MariaUsageRing state={dailyUsageState} onRefresh={() => { void refreshDailyUsage(); }} />
          </div>
        </div>

        {queuedMessageCount > 0 && (
          <p className="px-3 text-xs text-muted-foreground" role="status" aria-live="polite">
            {queuedMessageCount === 1
              ? "1 message queued. It will send automatically when the current reply finishes."
              : `${queuedMessageCount} messages queued. They will send automatically in order.`}
          </p>
        )}

        {voiceStatus && (
          <p className="px-3 text-xs text-muted-foreground" role="status" aria-live="polite">
            {voiceStatus}
          </p>
        )}

        {voiceError && (
          <p className="px-3 text-xs text-red-500" role="status" aria-live="polite">
            {voiceError}
          </p>
        )}
      </form>
    </>
  );
}
