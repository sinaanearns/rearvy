"use client";

import { useI18n } from "@/lib/i18n/i18n-provider";
import { isLocaleCode, LOCALES } from "@/lib/i18n/messages";

/** Chooses the interface language. It is saved on this device. */
export function LanguagePicker() {
  const { locale, setLocale, t } = useI18n();
  return (
    <label className="flex items-center justify-between gap-4 text-sm">
      <span className="font-medium">{t("Language")}</span>
      <select
        value={locale}
        onChange={(event) => {
          if (isLocaleCode(event.target.value)) setLocale(event.target.value);
        }}
        className="h-9 rounded-md border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {LOCALES.map((option) => (
          <option key={option.code} value={option.code}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
