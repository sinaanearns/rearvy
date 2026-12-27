export const API_KEYS_SETTINGS_TAB = "apikeys" as const;
export const ACCOUNTS_SETTINGS_TAB = "accounts" as const;

/**
 * Resolves settings deep links without exposing removed or unknown tabs.
 *
 * The legacy value remains accepted so bookmarks created before the API keys
 * tab was separated from the account page continue to work.
 */
export function resolveSettingsDeepLink(requestedTab: string | null) {
  if (requestedTab === API_KEYS_SETTINGS_TAB || requestedTab === "developer") {
    return API_KEYS_SETTINGS_TAB;
  }

  // Connecting tools used to live on a separate Integrations page; old links land here.
  if (requestedTab === ACCOUNTS_SETTINGS_TAB || requestedTab === "integrations") {
    return ACCOUNTS_SETTINGS_TAB;
  }

  return null;
}
