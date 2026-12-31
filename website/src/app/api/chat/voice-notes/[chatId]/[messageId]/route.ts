import { NextRequest, NextResponse } from "next/server";
import { checkChatRateLimit, chatRateLimitHeaders } from "@/lib/chat/rate-limit";
import { MAX_VOICE_NOTE_BYTES, voiceNoteSpeech } from "@/lib/chat/voice-note";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { synthesizeMariaSpeechMp3Base64 } from "@/lib/voice/speech-synthesis";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
const log = createServerLogger("ChatVoiceNotes");
const privateHeaders = { "Cache-Control": "private, no-store", Vary: "Authorization" };

export async function GET(request: NextRequest, { params }: { params: Promise<{ chatId: string; messageId: string }> }) {
  const auth = await requireAuth(request);
  if (auth.error) {
    auth.error.headers.set("Cache-Control", privateHeaders["Cache-Control"]);
    return auth.error;
  }
  const missing = () => NextResponse.json({ error: "Voice note unavailable." }, { status: 404, headers: privateHeaders });
  const { chatId, messageId } = await params;
  if (!/^[a-zA-Z0-9_-]{1,150}$/.test(chatId) || !/^[a-f0-9-]{36}$/.test(messageId)) return missing();

  try {
    const chat = (await adminDb.collection(COLLECTIONS.CHATS).doc(chatId).get()).data();
    if (!chat || (chat.user_id !== auth.user.uid &&
        !(Array.isArray(chat.participant_ids) && chat.participant_ids.includes(auth.user.uid)))) return missing();
    const message = (await adminDb.collection(COLLECTIONS.MESSAGES).doc(messageId).get()).data();
    if (message?.chat_id !== chatId || message.role !== "assistant" || message.metadata?.voiceNote !== true ||
        typeof message.content !== "string") return missing();
    const speech = voiceNoteSpeech(message.content);
    if (!speech) return missing();

    const limit = await checkChatRateLimit(`voice-note:${auth.user.uid}`);
    if (!limit.allowed) {
      return NextResponse.json({ error: "Please wait before playing another voice note." }, {
        status: 429, headers: { ...privateHeaders, ...chatRateLimitHeaders(limit) },
      });
    }
    const encoded = await synthesizeMariaSpeechMp3Base64(speech);
    if (encoded) {
      const audio = Buffer.from(encoded, "base64");
      if (audio.length > 0 && audio.length <= MAX_VOICE_NOTE_BYTES) {
        return new Response(audio, { headers: { ...privateHeaders, "Content-Type": "audio/mpeg", "X-Content-Type-Options": "nosniff" } });
      }
    }
  } catch (error) {
    log.warn("Could not play a chat voice note", error);
  }
  return NextResponse.json({ error: "Voice note unavailable. Try again shortly." }, { status: 503, headers: privateHeaders });
}
