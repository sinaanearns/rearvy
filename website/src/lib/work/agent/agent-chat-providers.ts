/**
 * The channels you can message your agent from.
 *
 * Linking proves you control an account by reading who sent a one-time code, so a
 * channel only qualifies if its inbound messages name their sender. These three
 * do (email names its sender too, and only counts when the mail is authenticated).
 * The others are stored and watched as before, but nothing in their parsing
 * identifies a sender, so a code could never be tied to an account and the option
 * is not offered rather than offered and silently failing.
 */
export const AGENT_CHAT_PROVIDERS = ["telegram", "slack", "whatsapp", "email"] as const;

export function canChatWithAgent(provider: string) {
  return (AGENT_CHAT_PROVIDERS as readonly string[]).includes(provider);
}
