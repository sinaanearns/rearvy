import assert from "node:assert/strict";
import test from "node:test";
import { ACCOUNTS_SETTINGS_TAB, API_KEYS_SETTINGS_TAB, resolveSettingsDeepLink } from "./settings-tabs.ts";

test("the API keys deep link opens the dedicated API keys tab", () => {
  assert.equal(resolveSettingsDeepLink("apikeys"), API_KEYS_SETTINGS_TAB);
});

test("legacy developer deep links remain compatible", () => {
  assert.equal(resolveSettingsDeepLink("developer"), API_KEYS_SETTINGS_TAB);
});

test("unknown settings deep links do not select a tab", () => {
  assert.equal(resolveSettingsDeepLink(null), null);
  assert.equal(resolveSettingsDeepLink("account"), null);
});

test("the accounts deep link, and the old integrations one, open the Accounts tab", () => {
  assert.equal(resolveSettingsDeepLink("accounts"), ACCOUNTS_SETTINGS_TAB);
  assert.equal(resolveSettingsDeepLink("integrations"), ACCOUNTS_SETTINGS_TAB);
});
