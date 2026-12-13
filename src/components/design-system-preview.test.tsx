import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { DesignSystemPreview } from "@/components/design-system-preview";
import i18n from "@/i18n";
import { renderWithLocale } from "@/test/i18n-test-utils";

describe("DesignSystemPreview", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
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

  it("updates copy live when the locale changes", async () => {
    await renderWithLocale(<DesignSystemPreview />, "vi");
    await screen.findByRole("heading", { name: "Nền tảng hệ thống thiết kế" });

    await act(async () => { await i18n.changeLanguage("en"); });
    expect(await screen.findByRole("heading", { name: "Design system foundation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open dialog" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Empty, loading, and error states" })).toBeInTheDocument();
  });
});
