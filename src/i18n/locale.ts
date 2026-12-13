export type UiLocale = "vi" | "en";

export const UI_LOCALE_STORAGE_KEY = "social-agent-studio-ui-locale";

export function isUiLocale(value: unknown): value is UiLocale {
  return value === "vi" || value === "en";
}

export function uiLocaleFromLanguage(language: unknown): UiLocale {
  return language === "en" ? "en" : "vi";
}

export function readUiLocale(storage?: Storage): UiLocale {
  try {
    const saved = (storage ?? window.localStorage).getItem(UI_LOCALE_STORAGE_KEY);
    return saved === "en" ? "en" : "vi";
  } catch {
    return "vi";
  }
}

export function writeUiLocale(locale: unknown, storage?: Storage): void {
  if (!isUiLocale(locale)) return;
  try {
    (storage ?? window.localStorage).setItem(UI_LOCALE_STORAGE_KEY, locale);
  } catch {
    // Locale changes still work for the current session if storage is unavailable.
  }
}

export function localeForIntl(locale: UiLocale): "vi-VN" | "en-US" {
  return locale === "vi" ? "vi-VN" : "en-US";
}
