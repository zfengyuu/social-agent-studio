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
  const match = new RegExp("--" + name + ":\\s*([^;]+)").exec(block);
  if (!match) throw new Error("Missing color token: " + name);
  return match[1].trim();
}

function luminance(value: string): number {
  const hex = /^#([0-9a-fA-F]{6})$/.exec(value);
  if (hex) {
    const channels = [0, 2, 4].map((offset) => {
      const channel = Number.parseInt(hex[1].slice(offset, offset + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }

  const oklch = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*[\d.]+%?)?\s*\)$/i.exec(value);
  if (!oklch) throw new Error("Unsupported CSS color token: " + value);
  const lightness = Number(oklch[1]);
  const chroma = Number(oklch[2]);
  const hue = Number(oklch[3]) * Math.PI / 180;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const red = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const green = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const blue = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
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
