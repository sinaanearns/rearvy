"use client";

import { useCallback } from "react";
import { useAuth } from "@/components/auth-provider";
import { chatApi } from "@/lib/chat/chat-api";
import { MAX_VOICE_NOTE_BYTES, voiceNoteSpeech } from "@/lib/chat/voice-note";
import { getCurrentUser, getIdToken } from "@/lib/firebase/auth";
import { ChatReplyPdf } from "./chat-reply-pdf";
import { VoiceNoteBubble } from "./voice-note-bubble";

export function ChatVoiceNote({ chatId, messageId, transcript, recorded, isUser, requestText }: {
  requestText: string;
  chatId: string; messageId: string; transcript: string; recorded?: string; isUser?: boolean;
}) {
  const { user } = useAuth();
  const uid = user?.uid;
  const load = useCallback(async (abort: AbortSignal) => {
    const signal = AbortSignal.any([abort, AbortSignal.timeout(40_000)]);
    if (recorded) return (await fetch(recorded, {signal})).blob();
    const token = await getIdToken();
    if (!uid || !token || getCurrentUser()?.uid !== uid) throw new Error("Sign in to play this voice note.");
    const path = `/api/chat/voice-notes/${encodeURIComponent(chatId)}/${encodeURIComponent(messageId)}`;
    const response = await fetch(chatApi(path), { headers: {Authorization: `Bearer ${token}`}, cache: "no-store", signal });
    if (response.status === 503 && !messageId.endsWith("-user") && window.electron?.system?.renderVoiceNote) {
      const wave = await window.electron.system.renderVoiceNote(voiceNoteSpeech(transcript));
      signal.throwIfAborted();
      if (!wave?.byteLength || wave.byteLength > 4 * 1024 * 1024 || getCurrentUser()?.uid !== uid) throw new Error("Voice note unavailable.");
      return new Blob([new Uint8Array(wave)], {type: "audio/wav"});
    }
    if (!response.ok || !/^audio\/(mpeg|webm|ogg|mp4)\b/i.test(response.headers.get("Content-Type") ?? "")) throw new Error("Voice note unavailable.");
    const clip = await response.blob();
    if (!clip.size || clip.size > MAX_VOICE_NOTE_BYTES || getCurrentUser()?.uid !== uid) throw new Error("Voice note unavailable.");
    return clip;
  }, [chatId, messageId, recorded, transcript, uid]);
  return uid ? <VoiceNoteBubble key={uid + messageId} load={load} transcript={transcript}>
    {!isUser && <ChatReplyPdf requestText={requestText} text={transcript} />}
  </VoiceNoteBubble> : null;
}
