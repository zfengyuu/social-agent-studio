import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { DesignSystemPreview } from "@/components/design-system-preview";
import { Spinner } from "@/components/ui/spinner";
import i18n from "@/i18n";
import { renderWithLocale } from "@/test/i18n-test-utils";

describe("DesignSystemPreview", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
  });

  it.each([
    ["vi", "Đang tải…"],
    ["en", "Loading…"],
  ] as const)("localizes the shared spinner accessible name in %s", async (locale, loading) => {
    await renderWithLocale(<Spinner />, locale);
    expect(screen.getByRole("status", { name: loading })).toBeInTheDocument();
  });

  it("localizes the component and state examples in Vietnamese", async () => {
    await renderWithLocale(<DesignSystemPreview />, "vi");

    expect(await screen.findByRole("heading", { name: "Nền tảng hệ thống thiết kế" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Các mục xem trước" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Nút và trạng thái" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Trạng thái trống, đang tải và lỗi" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mở hộp thoại" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mở bảng chi tiết" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Xem trước trạng thái đang tải" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Mở hộp thoại" }));
    expect(await screen.findByRole("dialog", { name: "Xem trước hộp thoại" })).toBeInTheDocument();
  });

  it.each([
    ["vi", "Mở hộp thoại", "Xem trước hộp thoại", "Đóng", "Mở bảng chi tiết", "Xem trước bảng chi tiết"],
    ["en", "Open dialog", "Dialog preview", "Close", "Open detail sheet", "Detail sheet preview"],
  ] as const)("localizes dialog and sheet close controls in %s", async (locale, openDialog, dialogTitle, close, openSheet, sheetTitle) => {
    await renderWithLocale(<DesignSystemPreview />, locale);

    fireEvent.click(screen.getByRole("button", { name: openDialog }));
    const dialog = await screen.findByRole("dialog", { name: dialogTitle });
    fireEvent.click(screen.getByRole("button", { name: close }));
    expect(dialog).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: openSheet }));
    const sheet = await screen.findByRole("dialog", { name: sheetTitle });
    fireEvent.click(within(sheet).getByRole("button", { name: close }));
    expect(sheet).not.toBeInTheDocument();
  });

  it("updates copy live when the locale changes", async () => {
    await renderWithLocale(<DesignSystemPreview />, "vi");
    await screen.findByRole("heading", { name: "Nền tảng hệ thống thiết kế" });

    await act(async () => { await i18n.changeLanguage("en"); });
    expect(await screen.findByRole("heading", { name: "Design system foundation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open dialog" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Empty, loading, and error states" })).toBeInTheDocument();
  });
});
