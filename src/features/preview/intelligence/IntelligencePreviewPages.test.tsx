import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import AgentPreviewPage from "./AgentPage";
import OfficePreviewPage from "./OfficePage";
import BrainPreviewPage from "./BrainPage";
import ProductsPreviewPage from "./ProductsPage";
import SkillsPreviewPage from "./SkillsPage";

describe("Intelligence preview pages", () => {
  it("shows the agent workspace as a preview and keeps sending disabled", () => {
    render(<AgentPreviewPage />);

    expect(screen.getByRole("heading", { name: "Agent workspace" })).toBeInTheDocument();
    expect(screen.getByText(/Preview only/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
  });

  it("labels office role cards as illustrative and does not imply live task state", () => {
    render(<OfficePreviewPage />);

    expect(screen.getByRole("heading", { name: "Agent office" })).toBeInTheDocument();
    expect(screen.getByText(/Illustrative role layout/i)).toBeInTheDocument();
    expect(screen.queryByText(/running now|completed today/i)).not.toBeInTheDocument();
  });

  it("keeps company profile and memory actions unavailable until storage exists", () => {
    render(<BrainPreviewPage />);

    expect(screen.getByRole("heading", { name: "Company brain" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save profile draft/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("tab", { name: /memory & history/i }));
    expect(screen.getByRole("button", { name: /approve memory/i })).toBeDisabled();
  });

  it("labels example products and disables persistence actions", () => {
    render(<ProductsPreviewPage />);

    expect(screen.getByRole("heading", { name: "Product knowledge" })).toBeInTheDocument();
    const exampleCard = screen.getByRole("button", { name: /example product/i });
    expect(within(exampleCard).getByText(/example only/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /save product/i })).toBeDisabled();
  });

  it("shows example skills as uninstalled and keeps enable controls disabled", () => {
    render(<SkillsPreviewPage />);

    expect(screen.getByRole("heading", { name: "Skills library" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /enable selected skill/i })).toBeDisabled();
    expect(screen.getAllByText(/example · not installed/i).length).toBeGreaterThan(0);
  });
});
