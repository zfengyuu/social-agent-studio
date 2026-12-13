import { describe, expect, it } from "vitest";
import { formatCurrency, formatDate, formatDateTime, formatDuration, formatNumber } from "@/lib/locale-format";

describe("locale-aware app formatting", () => {
  it("formats dates and date-times with the selected app locale", () => {
    const instant = "2026-01-02T03:04:00.000Z";
    const viDate = formatDate(instant, "vi", { timeZone: "UTC" });
    const enDate = formatDate(instant, "en", { timeZone: "UTC" });
    expect(viDate).toBe(new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(instant)));
    expect(enDate).toBe(new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(instant)));
    expect(formatDateTime(instant, "vi", "UTC")).not.toBe(formatDateTime(instant, "en", "UTC"));
  });

  it("honors an explicitly supplied time zone and safely handles invalid dates", () => {
    const instant = "2026-01-02T03:04:00.000Z";
    expect(formatDateTime(instant, "en", "Asia/Ho_Chi_Minh")).toBe(
      new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(instant)),
    );
    expect(formatDate("invalid", "vi")).toBe("—");
    expect(formatDateTime("invalid", "en")).toBe("—");
  });

  it("supports localized month and year labels for calendar views", () => {
    const month = new Date("2026-12-01T12:00:00.000Z");
    expect(formatDate(month, "vi", { month: "long", year: "numeric", timeZone: "UTC" })).toBe(
      new Intl.DateTimeFormat("vi-VN", { month: "long", year: "numeric", timeZone: "UTC" }).format(month),
    );
    expect(formatDate(month, "en", { month: "long", year: "numeric", timeZone: "UTC" })).toBe(
      new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(month),
    );
  });

  it("formats numbers and currency in the selected locale", () => {
    expect(formatNumber(1234.5, "vi")).toBe("1.234,5");
    expect(formatNumber(1234.5, "en")).toBe("1,234.5");
    expect(formatCurrency(1234, "vi", "VND")).toContain("₫");
    expect(formatCurrency(1234, "en", "USD")).toContain("$");
  });

  it("combines locale-formatted duration numbers with caller-translated units", () => {
    expect(formatDuration(1500, "vi", (_unit, count) => count === 1.5 ? "giây" : "phút")).toBe("1,5 giây");
    expect(formatDuration(90_000, "en", (_unit, count) => count === 1.5 ? "minutes" : "seconds")).toBe("1.5 minutes");
  });
});
