import {
  MAX_PROMPT_ENHANCEMENT_INPUT_CHARS,
  normalizePromptEnhancementInput,
} from "@/lib/ai/prompt-enhancement";

export const DICTATION_ENHANCEMENT_ENDPOINT = "/api/ai/enhance-prompt";
// Room for two model attempts on the route; past this the user's own words
// are pasted instead of leaving them waiting.
export const DICTATION_ENHANCEMENT_TIMEOUT_MS = 15_000;

export type DictationEnhancementFallbackReason =
  | "auth_required"
  | "rate_limited"
  | "timeout"
  | "too_long"
  | "unavailable";

export type DictationEnhancementResult =
  | { text: string; enhanced: true }
  | { text: string; enhanced: false; reason: DictationEnhancementFallbackReason };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Rewrites a dictation transcript into a clear prompt. Dictation must never
 * lose what the user said, so every failure returns the original transcript
 * with the reason instead of throwing.
 */
export async function enhanceDictatedPrompt(
  transcript: string,
  options: {
    getIdToken?: () => Promise<string | null>;
    fetcher?: typeof fetch;
    timeoutMs?: number;
  } = {}
): Promise<DictationEnhancementResult> {
  const text = normalizePromptEnhancementInput(transcript);
  if (!text) {
    return { text: transcript, enhanced: false, reason: "unavailable" };
  }
  if (text.length > MAX_PROMPT_ENHANCEMENT_INPUT_CHARS) {
    return { text, enhanced: false, reason: "too_long" };
  }

  let idToken: string | null;
  try {
    idToken = options.getIdToken
      ? await options.getIdToken()
      : await (await import("@/lib/firebase/auth")).getIdToken();
  } catch {
    idToken = null;
  }
  if (!idToken) {
    return { text, enhanced: false, reason: "auth_required" };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DICTATION_ENHANCEMENT_TIMEOUT_MS);
  try {
    const response = await (options.fetcher ?? fetch)(DICTATION_ENHANCEMENT_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.status === 401) {
      return { text, enhanced: false, reason: "auth_required" };
    }
    if (response.status === 429) {
      return { text, enhanced: false, reason: "rate_limited" };
    }

    const payload: unknown = await response.json().catch(() => null);
    const enhancedText =
      response.ok && isRecord(payload) && payload.enhanced === true && typeof payload.text === "string"
        ? payload.text.trim()
        : "";
    return enhancedText
      ? { text: enhancedText, enhanced: true }
      : { text, enhanced: false, reason: "unavailable" };
  } catch {
    return { text, enhanced: false, reason: controller.signal.aborted ? "timeout" : "unavailable" };
  } finally {
    clearTimeout(timeout);
  }
}

export function getDictationEnhancementFallbackMessage(reason: DictationEnhancementFallbackReason) {
  switch (reason) {
    case "auth_required":
      return "Pasted as spoken. Sign in again to enhance prompts.";
    case "rate_limited":
      return "Pasted as spoken. Prompt enhancement is busy, try again shortly.";
    case "timeout":
      return "Pasted as spoken. Prompt enhancement took too long.";
    case "too_long":
      return "Pasted as spoken. It was too long to enhance.";
    case "unavailable":
      return "Pasted as spoken. Prompt enhancement is unavailable.";
  }
}
