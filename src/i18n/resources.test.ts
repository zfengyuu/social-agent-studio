import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { enResources } from "@/i18n/locales/en";
import { viResources } from "@/i18n/locales/vi";

function leaves(value: unknown, prefix = ""): Array<[string, string]> {
  if (typeof value === "string") return [[prefix, value]];
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value).flatMap(([key, child]) =>
    leaves(child, prefix ? `${prefix}.${key}` : key),
  );
}

function keyTree(value: unknown): unknown {
  if (typeof value === "string") return "string";
  if (!value || typeof value !== "object" || Array.isArray(value)) return typeof value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, keyTree((value as Record<string, unknown>)[key])]));
}

describe("bundled locale resources", () => {
  it("has the same namespace and key tree in Vietnamese and English", () => {
    expect(keyTree(viResources)).toEqual(keyTree(enResources));
  });

  it("contains no empty translation leaves", () => {
    expect([...leaves(enResources), ...leaves(viResources)].filter(([, value]) => !value.trim())).toEqual([]);
  });

  it("has matching interpolation placeholders for every corresponding key", () => {
    const placeholders = (value: string) => [...value.matchAll(/{{\s*([^{}]+?)\s*}}/g)].map((match) => match[1]).sort();
    const english = new Map(leaves(enResources));
    for (const [key, translated] of leaves(viResources)) {
      expect(placeholders(translated), key).toEqual(placeholders(english.get(key) ?? ""));
    }
  });

  it("configures only vi/en and explicitly falls back to English", () => {
    expect(i18n.options.supportedLngs).toEqual(expect.arrayContaining(["vi", "en"]));
    const supported = i18n.options.supportedLngs;
    expect(Array.isArray(supported) ? supported.filter((locale) => locale !== "cimode") : []).toEqual(["vi", "en"]);
    expect(i18n.options.fallbackLng).toEqual(["en"]);
  });
});
