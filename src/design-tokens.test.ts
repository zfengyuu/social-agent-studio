import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const stylesheet = readFileSync("src/App.css", "utf8");

function themeBlock(selector: string): string {
  const start = stylesheet.indexOf(selector);
  if (start < 0) throw new Error("Missing theme selector: " + selector);
  const bodyStart = stylesheet.indexOf("{", start);
  const bodyEnd = stylesheet.indexOf("}", bodyStart);
  return stylesheet.slice(bodyStart, bodyEnd);
}

function color(block: string, name: string): string {
  const match = new RegExp("--" + name + ":\\s*(#[0-9a-fA-F]{6})").exec(block);
  if (!match) throw new Error("Missing hex color token: " + name);
  return match[1];
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort(
    (a, b) => b - a,
  );
  return (values[0] + 0.05) / (values[1] + 0.05);
}

describe("semantic theme tokens", () => {
  it.each([
    [":root {", "light"],
    ['[data-theme="dark"] {', "dark"],
  ])("provides WCAG AA text contrast for the %s theme", (selector) => {
    const tokens = themeBlock(selector);
    const pairs = [
      ["foreground", "background"],
      ["card-foreground", "card"],
      ["muted-foreground", "muted"],
      ["primary-foreground", "primary"],
      ["destructive", "background"],
      ["sidebar-foreground", "sidebar"],
      ["sidebar-primary-foreground", "sidebar-primary"],
    ];

    for (const [foreground, background] of pairs) {
      expect(
        contrast(color(tokens, foreground), color(tokens, background)),
        foreground + " on " + background,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
