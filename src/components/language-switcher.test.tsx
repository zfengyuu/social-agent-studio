import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import i18n, { i18nReady } from "@/i18n";
import { I18nextProvider } from "react-i18next";
import { UI_LOCALE_STORAGE_KEY } from "@/i18n/locale";
import { LanguageSwitcher } from "@/components/language-switcher";

describe("language switcher", () => {
  beforeEach(async () => {
    await i18nReady;
    window.localStorage.clear();
    await i18n.changeLanguage("vi");
    document.documentElement.lang = "vi";
  });

  it("changes locale accessibly, updates the document and persists the preference", async () => {
    render(
      <I18nextProvider i18n={i18n}><LanguageSwitcher /></I18nextProvider>,
    );
    const toggle = screen.getByRole("button", { name: "Chuyển ngôn ngữ sang Tiếng Anh" });
    expect(toggle).toHaveTextContent("VI");
    expect(toggle).toHaveAttribute("title", "Chuyển ngôn ngữ sang Tiếng Anh");

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(document.documentElement.lang).toBe("en");
      expect(window.localStorage.getItem(UI_LOCALE_STORAGE_KEY)).toBe("en");
      expect(screen.getByRole("button", { name: "Switch language to Vietnamese" })).toHaveTextContent("EN");
    });
  });

  it("does not use cookie or browser-detector persistence", async () => {
    render(
      <I18nextProvider i18n={i18n}><LanguageSwitcher /></I18nextProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Chuyển ngôn ngữ sang Tiếng Anh" }));
    await waitFor(() => expect(window.localStorage.getItem(UI_LOCALE_STORAGE_KEY)).toBe("en"));
    expect(document.cookie).toBe("");
    expect(window.localStorage.getItem("i18nextLng")).toBeNull();
  });
});
