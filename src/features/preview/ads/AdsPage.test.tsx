import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdsPage from "./AdsPage";
import { renderWithLocale } from "@/test/i18n-test-utils";
import i18n from "@/i18n";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("AdsPreviewPage", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
  });

  it("renders a disconnected preview and keeps activation unavailable", () => {
    render(<AdsPage />);

    expect(screen.getByRole("heading", { name: "Ads studio" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Preview status" })).toHaveTextContent("Preview only");
    expect(within(screen.getByRole("complementary", { name: "Preview status" })).getByText("Ads studio")).toBeInTheDocument();
    expect(screen.getByText(/activation are not available/i)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /activate campaign/i })).toHaveLength(2);
    screen.getAllByRole("button", { name: /activate campaign/i }).forEach((button) => {
      expect(button).toBeDisabled();
    });
    expect(screen.getByRole("button", { name: /save draft/i })).toBeDisabled();
  });

  it("updates the in-memory preview from editable fields without invoking the backend", () => {
    render(<AdsPage />);

    fireEvent.change(screen.getByLabelText("Campaign name"), {
      target: { value: "Summer launch" },
    });
    fireEvent.change(screen.getByLabelText("Primary text"), {
      target: { value: "Meet the new collection." },
    });

    expect(screen.getByLabelText("Campaign name")).toHaveValue("Summer launch");
    expect(within(screen.getByRole("region", { name: "Creative preview" })).getByText("Meet the new collection.")).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("shows reporting and paused resources as unavailable without inventing metrics or empty results", () => {
    render(<AdsPage />);

    expect(screen.getByRole("heading", { name: "Meta Ads reporting & paused resources" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Reporting" })).toBeInTheDocument();
    expect(screen.getByText("No metrics loaded")).toBeInTheDocument();
    expect(screen.getByText(/No zero values or sample metrics are being shown/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Paused resources" })).toBeInTheDocument();
    expect(screen.getByText(/This is not a confirmed empty list/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect ad account" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refresh list" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Create paused resource" })).toBeDisabled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("localizes the preview while preserving form values and unavailable action gates", async () => {
    await renderWithLocale(<AdsPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Studio quảng cáo" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Tình trạng bản xem trước" })).toHaveTextContent("Chỉ xem trước");
    expect(screen.getByRole("heading", { name: "Báo cáo Meta Ads và tài nguyên tạm dừng" })).toBeInTheDocument();
    expect(screen.getByText("Chưa tải số liệu")).toBeInTheDocument();
    expect(screen.getByText(/Không hiển thị giá trị bằng không hoặc số liệu mẫu/)).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Tên chiến dịch" }), {
      target: { value: "Summer launch" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Mục tiêu" }), {
      target: { value: "Traffic" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Văn bản chính" }), {
      target: { value: "Meet the new collection." },
    });

    await act(async () => { await i18n.changeLanguage("en"); });
    expect(await screen.findByRole("heading", { name: "Ads studio" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Campaign name" })).toHaveValue("Summer launch");
    expect(screen.getByRole("combobox", { name: "Objective" })).toHaveValue("Traffic");
    expect(within(screen.getByRole("complementary", { name: "Campaign review" })).getByText("Meet the new collection.")).toBeInTheDocument();
    screen.getAllByRole("button", { name: /Activate campaign/i }).forEach((button) => expect(button).toBeDisabled());
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    expect(invoke).not.toHaveBeenCalled();
  });
});
