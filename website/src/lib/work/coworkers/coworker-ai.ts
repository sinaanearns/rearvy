/**
 * Which AI a Slave thinks with.
 *
 * A Slave can name the providers it prefers, in order. Its planning and its
 * replies try them in that order and then fall back to Rearvy's automatic
 * routing, so a Slave pinned to one provider never stops because that provider
 * is down or rate limited. Naming none (the default) is fully automatic. Which
 * provider answers never changes what a Slave is allowed to do.
 */
export const SLAVE_AI_PROVIDERS = [
  "nvidia",
  "groq",
  "mistral",
  "openrouter",
  "ollama",
] as const;

export type SlaveAiProvider = (typeof SLAVE_AI_PROVIDERS)[number];

export const SLAVE_AI_PROVIDER_LABELS: Record<SlaveAiProvider, string> = {
  nvidia: "NVIDIA",
  groq: "Groq",
  mistral: "Mistral",
  openrouter: "OpenRouter",
  ollama: "Local (Ollama)",
};

/** The most providers one Slave may list. */
export const SLAVE_AI_PROVIDER_LIMIT = 3;

/**
 * Runs `run` with each preferred provider in turn, then with automatic routing
 * (`null`). The first success wins; if every attempt fails the last error is
 * thrown. With no preference there is no retry wrapper at all, so behaviour is
 * exactly what it was before.
 */
export async function runWithPreferredProviders<T>(
  preferred: readonly SlaveAiProvider[] | undefined,
  run: (providerId: SlaveAiProvider | null) => Promise<T>
): Promise<T> {
  if (!preferred || preferred.length === 0) return run(null);
  let lastError: unknown;
  for (const providerId of [...preferred, null] as const) {
    try {
      return await run(providerId);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}
