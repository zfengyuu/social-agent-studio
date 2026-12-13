import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import AnalysisPage from "./AnalysisPage";
import ContentPage from "./ContentPage";
import InboxPage from "./InboxPage";
import PostsPage from "./PostsPage";

describe("social route previews", () => {
  it("shows the empty inbox and keeps reply actions unavailable", () => {
    render(<InboxPage />);

    expect(screen.getByRole("heading", { name: "Inbox & customer care" })).toBeInTheDocument();
    expect(screen.getByText("No conversations loaded")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send reply unavailable" })).toBeDisabled();
    expect(screen.getAllByText("F04-10 · F04-11")).toHaveLength(1);
  });

  it("updates only the local content preview and leaves persistence disabled", () => {
    render(<ContentPage />);

    fireEvent.change(screen.getByLabelText("Draft title"), { target: { value: "Campaign concept" } });
    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "A draft for review" } });

    expect(screen.getAllByText("Campaign concept").length).toBeGreaterThan(0);
    expect(screen.getAllByText("A draft for review").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Save draft/ })).toBeDisabled();
  });

  it("offers calendar and list views without inventing publication records", () => {
    render(<PostsPage />);

    fireEvent.click(screen.getByRole("button", { name: /List/ }));

    expect(screen.getByText("No publication records loaded")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Schedule post/ })).toBeDisabled();
  });

  it("changes the analysis range locally without displaying fabricated metrics", () => {
    render(<AnalysisPage />);

    fireEvent.click(screen.getByRole("button", { name: "90 days" }));

    expect(screen.getByText("90 days · no connected data")).toBeInTheDocument();
    expect(screen.getAllByText("No data")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Start analysis" })).toBeDisabled();
  });
});
