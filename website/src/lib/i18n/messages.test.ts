import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_LOCALE, LOCALES, isLocaleCode, matchLocale, translate } from "./messages";

test("an untranslated string shows in English", () => {
  assert.equal(translate("de", "A sentence nobody translated"), "A sentence nobody translated");
  assert.equal(translate("en", "Insights"), "Insights");
});

test("translated strings use the chosen language", () => {
  assert.equal(translate("es", "Insights"), "Información");
  assert.equal(translate("de", "Language"), "Sprache");
});

test("every language translates the same strings", () => {
  const sample = ["Menu", "Insights", "Automations", "More", "Language", "Turn it on", "Stop"];
  for (const { code } of LOCALES) {
    if (code === DEFAULT_LOCALE) continue;
    for (const text of sample) assert.notEqual(translate(code, text), text, `${code} is missing "${text}"`);
  }
});

test("browser language tags map to a supported language", () => {
  assert.equal(matchLocale("de-AT"), "de");
  assert.equal(matchLocale("hi-IN"), "hi");
  assert.equal(matchLocale("fr-FR"), "en");
  assert.equal(matchLocale(null), "en");
  assert.equal(isLocaleCode("zh"), true);
  assert.equal(isLocaleCode("xx"), false);
});
