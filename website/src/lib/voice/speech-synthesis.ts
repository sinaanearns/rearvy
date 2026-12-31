import "server-only";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("SpeechSynthesis");

/**
 * Synthesizes natural MP3 speech for Rearvy chat and meeting playback.
 * Supports ElevenLabs (if ELEVENLABS_API_KEY is set) and OpenAI TTS (if OPENAI_API_KEY is set).
 */
export async function synthesizeMariaSpeechMp3Base64(text: string): Promise<string | null> {
  const spoken = text.trim().slice(0, 1200);
  if (!spoken) return null;

  const elevenKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (elevenKey) {
    const voiceId = process.env.MARIA_ELEVENLABS_VOICE_ID?.trim() || "21m00Tcm4TlvDq8ikWAM";
    try {
      const res = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
        {
          method: "POST",
          headers: {
            "xi-api-key": elevenKey,
            "Content-Type": "application/json",
            Accept: "audio/mpeg",
          },
          body: JSON.stringify({
            text: spoken,
            model_id: "eleven_turbo_v2_5",
          }),
          signal: AbortSignal.timeout(15_000),
        }
      );
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 0) return buf.toString("base64");
      }
    } catch (error) {
      log.warn("ElevenLabs TTS failed, checking fallback:", error);
    }
  }

  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  if (openAiKey) {
    try {
      const res = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openAiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-4o-mini-tts",
          voice: process.env.MARIA_OPENAI_VOICE?.trim() || "nova",
          input: spoken,
          response_format: "mp3",
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 0) return buf.toString("base64");
      }
    } catch (error) {
      log.warn("OpenAI TTS failed:", error);
    }
  }

  return null;
}
