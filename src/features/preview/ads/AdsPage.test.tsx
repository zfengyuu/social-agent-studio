import { fireEvent, render, screen, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { describe, expect, it, vi } from "vitest";
import AdsPage from "./AdsPage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("AdsPreviewPage", () => {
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
});
