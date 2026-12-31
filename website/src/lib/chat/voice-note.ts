export const VOICE_NOTE_PROMPT = "The user requested an in-chat voice note. Answer in conversational, speakable plain text, up to 1,000 characters. The app supplies playback. Do not claim to send anything to another person or service.";
export const MAX_VOICE_NOTE_BYTES = 512 * 1024;
const format = "(?:a )?(?:short )?(?:voice|audio)[ -]?(?:note|message)";
const direct = new RegExp(`^(?:(?:can|could|would|will) you )?(?:please )?(?:send me ${format}|(?:reply|respond|answer) (?:(?:to me|this|that) )?(?:with|in|as) ${format})\\b`, "i");
const trailing = new RegExp(`^(?:please )?(?:tell me|give me|explain|describe|summarize|say|answer) .+\\b(?:as|in) ${format}(?: please)?[.!?]*$`, "i");

export function requestsVoiceNote(text: string): boolean {
  const request = text.trim().replace(/\s+/g, " ");
  return direct.test(request) || trailing.test(request);
}

export function voiceNoteSpeech(transcript: string): string {
  const spoken = transcript
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[*_`#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (spoken.length <= 1200) return spoken;
  const end = spoken.lastIndexOf(" ", 1200);
  return spoken.slice(0, end > 0 ? end : 1200);
}

// Voice recordings travel with a transcript. Only recognize bounded, inline
// audio produced by the composer, never a remote URL supplied in a message.
export function recordedVoiceUrl(parts: unknown): string | undefined {
  if (!Array.isArray(parts)) return;
  const files = parts.filter(part => part?.type === "file");
  if (files.length !== 1) return;
  const {filename, url} = files[0];
  if (filename !== "Rearvy-voice-note" || typeof url !== "string" || url.length > 4 * Math.ceil(MAX_VOICE_NOTE_BYTES / 3) + 32) return;
  const payloadSize = url.length - url.indexOf(",") - 1;
  if (payloadSize % 4 || payloadSize * 3 / 4 - (url.endsWith("==") ? 2 : url.endsWith("=") ? 1 : 0) > MAX_VOICE_NOTE_BYTES) return;
  return /^data:audio\/(webm|mp4|ogg);base64,[a-z0-9+/]+={0,2}$/i.test(url) ? url : undefined;
}
