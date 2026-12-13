import type { ReactElement } from "react";
import { render, type RenderOptions } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import i18n, { i18nReady } from "@/i18n";
import { writeUiLocale, type UiLocale } from "@/i18n/locale";

export async function renderWithLocale(
  element: ReactElement,
  locale: UiLocale = "en",
  options?: Omit<RenderOptions, "wrapper">,
) {
  await i18nReady;
  await i18n.changeLanguage(locale);
  writeUiLocale(locale);
  document.documentElement.lang = locale;
  return render(element, {
    ...options,
    wrapper: ({ children }) => <I18nextProvider i18n={i18n}>{children}</I18nextProvider>,
  });
}
