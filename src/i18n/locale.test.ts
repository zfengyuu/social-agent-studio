import { describe, expect, it } from "vitest";
import { localeForIntl, readUiLocale, UI_LOCALE_STORAGE_KEY, writeUiLocale } from "@/i18n/locale";

function storageWith(value: string | null): Storage {
  return {
    getItem: (key: string) => (key === UI_LOCALE_STORAGE_KEY ? value : null),
    setItem: () => undefined,
    removeItem: () => undefined,
    clear: () => undefined,
    key: () => null,
    get length() { return value === null ? 0 : 1; },
  };
}

describe("UI locale preference", () => {
  it("defaults to Vietnamese when there is no saved preference", () => {
    expect(readUiLocale(storageWith(null))).toBe("vi");
  });

  it.each(["vi", "en"] as const)("restores the supported %s locale", (locale) => {
    expect(readUiLocale(storageWith(locale))).toBe(locale);
  });

  it.each(["fr", "", "<img>", "en-US"])("rejects unsupported saved locale %s", (value) => {
    expect(readUiLocale(storageWith(value))).toBe("vi");
  });

  it("falls back to Vietnamese when storage access throws", () => {
    const blockedStorage = {
      getItem: () => { throw new Error("private browser profile path"); },
    } as unknown as Storage;
    expect(readUiLocale(blockedStorage)).toBe("vi");
  });

  it("writes only supported locale values and tolerates blocked storage", () => {
    let saved: string | null = null;
    const writableStorage = {
      ...storageWith(null),
      setItem: (_key: string, value: string) => { saved = value; },
    } as Storage;
    writeUiLocale("en", writableStorage);
    expect(saved).toBe("en");
    writeUiLocale("fr", writableStorage);
    expect(saved).toBe("en");

    const blockedStorage = {
      setItem: () => { throw new Error("storage disabled"); },
    } as unknown as Storage;
    expect(() => writeUiLocale("vi", blockedStorage)).not.toThrow();
  });

  it.each([["vi", "vi-VN"], ["en", "en-US"]] as const)(
    "maps %s to the matching Intl locale",
    (locale, expected) => expect(localeForIntl(locale)).toBe(expected),
  );
});
