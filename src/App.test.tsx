import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import App from "./App";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.dataset.theme = "light";
});

describe("design system preview", () => {
  it("shows a labeled sidebar, component preview, and accessible theme control", () => {
    render(<App />);

    expect(
      screen.getByRole("heading", { name: "Design system foundation" }),
    ).toBeInTheDocument();

    const navigation = screen.getByRole("navigation", {
      name: "Preview sections",
    });
    expect(
      within(navigation).getByRole("link", { name: "Foundations" }),
    ).toHaveAttribute("href", "#foundations");
    expect(
      screen.getByRole("button", { name: "Switch to dark theme" }),
    ).toBeInTheDocument();
  });

  it("persists the selected theme and restores it on a fresh mount", async () => {
    const { unmount } = render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Switch to dark theme" }));

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    });
    expect(localStorage.getItem("social-agent-studio-theme")).toBe("dark");

    unmount();
    render(<App />);

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    });
    expect(
      screen.getByRole("button", { name: "Switch to light theme" }),
    ).toBeInTheDocument();
  });

  it("falls back to light when the saved theme value is invalid", async () => {
    localStorage.setItem("social-agent-studio-theme", "system");
    render(<App />);

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute("data-theme", "light");
    });
    expect(localStorage.getItem("social-agent-studio-theme")).toBe("light");
    expect(
      screen.getByRole("button", { name: "Switch to dark theme" }),
    ).toBeInTheDocument();
  });

  it("closes the dialog with Escape and restores focus to its trigger", async () => {
    render(<App />);

    const trigger = screen.getByRole("button", { name: "Open dialog" });
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog");

    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });

    fireEvent.keyDown(dialog, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
  });

  it("closes the detail sheet with Escape and restores focus to its trigger", async () => {
    render(<App />);

    const trigger = screen.getByRole("button", { name: "Open detail sheet" });
    fireEvent.click(trigger);
    const sheet = await screen.findByRole("dialog");

    await waitFor(() => {
      expect(sheet.contains(document.activeElement)).toBe(true);
    });

    fireEvent.keyDown(sheet, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
  });

  it("shows a local toast without claiming an external action", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Show local toast" }));

    expect(
      await screen.findByText("This preview notification stays in this window."),
    ).toBeInTheDocument();
  });
});
