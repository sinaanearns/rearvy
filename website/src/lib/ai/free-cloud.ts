/** Server-side policy; never infer free cloud access from a client flag. */
export function isFreeCloudAIEnabled() {
  return process.env.FREE_CLOUD_AI_ENABLED === "1";
}

export const GROQ_FREE_MODEL = "openai/gpt-oss-120b";
export const GROQ_VISION_MODEL = "qwen/qwen3.8-27b";
export const GROQ_FREE_CHAT_OUTPUT_TOKENS = 512;

export function providerOutputBudget(providerId: string | null, requested?: number) {
  // Groq's free account has an 8,000 TPM allowance, including input and output.
  return providerId === "groq"
    ? Math.min(requested ?? GROQ_FREE_CHAT_OUTPUT_TOKENS, GROQ_FREE_CHAT_OUTPUT_TOKENS)
    : requested;
}
