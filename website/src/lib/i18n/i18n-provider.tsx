"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { DEFAULT_LOCALE, isLocaleCode, matchLocale, translate, type LocaleCode } from "./messages";

const STORAGE_KEY = "rearvy.locale";

type I18n = { locale: LocaleCode; setLocale: (locale: LocaleCode) => void; t: (text: string) => string };

const I18nContext = createContext<I18n>({ locale: DEFAULT_LOCALE, setLocale: () => {}, t: (text) => text });

/**
 * The interface language. It starts in English (what the server renders), then switches to the saved choice or the
 * browser's language after mount, so there is never a server/client text mismatch.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(DEFAULT_LOCALE);

  useEffect(() => {
    let next: LocaleCode = DEFAULT_LOCALE;
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      next = isLocaleCode(saved) ? saved : matchLocale(window.navigator.language);
    } catch {
      next = matchLocale(window.navigator.language);
    }
    setLocaleState(next);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((next: LocaleCode) => {
    setLocaleState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Not saved; the choice still applies until the page closes.
    }
  }, []);

  const value = useMemo<I18n>(() => ({ locale, setLocale, t: (text) => translate(locale, text) }), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  return useContext(I18nContext);
}
