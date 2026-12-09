import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import App from "./App";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

beforeEach(() => {
  invokeMock.mockReset();
  localStorage.clear();
  document.documentElement.dataset.theme = "light";
  window.history.replaceState({}, "", "/");
});

describe("design system preview", () => {
  it("shows a labeled sidebar, component preview, and accessible theme control", () => {
    window.location.hash = "#/design-system";
    render(<App />);

    expect(
      screen.getByRole("heading", { name: "Design system foundation" }),
    ).toBeInTheDocument();

    const navigation = screen.getByRole("navigation", {
      name: "Preview sections",
    });
    expect(
      within(navigation).getByRole("link", { name: "Foundations" }),
    ).toHaveAttribute("href", "#/design-system#foundations");
    expect(
      screen.getByRole("button", { name: "Switch to dark theme" }),
    ).toBeInTheDocument();
  });

  it("persists the selected theme and restores it on a fresh mount", async () => {
    window.location.hash = "#/design-system";
    const { unmount } = render(<App />);

    fireEvent.click(
      screen.getByRole("button", { name: "Switch to dark theme" }),
    );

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
    window.location.hash = "#/design-system";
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
    window.location.hash = "#/design-system";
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
    window.location.hash = "#/design-system";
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
    window.location.hash = "#/design-system";
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Show local toast" }));

    expect(
      await screen.findByText(
        "This preview notification stays in this window.",
      ),
    ).toBeInTheDocument();
  });
});

describe("application route shell", () => {
  it("shows grouped navigation and an honest Dashboard placeholder", () => {
    render(<App />);

    expect(
      screen.getByRole("heading", { name: "Dashboard" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Not implemented")).toBeInTheDocument();
    expect(screen.getByText("F04-12")).toBeInTheDocument();

    const navigation = screen.getByRole("navigation", {
      name: "Main navigation",
    });
    expect(
      within(navigation).getByRole("link", { name: "Accounts" }),
    ).toHaveAttribute("href", "#/profiles");
    expect(
      within(navigation).getByRole("link", { name: "Automation" }),
    ).toHaveAttribute("href", "#/automation");
    expect(
      within(navigation).getByRole("link", { name: "Design system" }),
    ).toHaveAttribute("href", "#/design-system");
  });

  it("opens the functional Accounts route from the sidebar", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (
        [
          "list_profiles",
          "list_folders",
          "list_tags",
          "list_profile_organizations",
          "list_social_accounts",
          "list_social_identities",
          "list_identity_targets",
        ].includes(command)
      ) {
        return [] as never;
      }
      return undefined as never;
    });
    render(<App />);

    fireEvent.click(screen.getByRole("link", { name: "Accounts" }));

    expect(
      await screen.findByRole("heading", { name: "Accounts" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("No profiles yet")).toBeInTheDocument();
    expect(screen.queryByText("Not implemented")).not.toBeInTheDocument();
  });

  it("opens local diagnostics from the system navigation", async () => {
    invokeMock.mockResolvedValueOnce({
      appVersion: "0.1.0",
      operatingSystem: "macos",
      architecture: "aarch64",
      database: { status: "available", schemaVersion: 4, journalMode: "wal" },
    } as never);
    render(<App />);

    fireEvent.click(screen.getByRole("link", { name: "Diagnostics" }));

    expect(
      await screen.findByRole("heading", { name: "Diagnostics" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Database available")).toBeInTheDocument();
  });

  it("loads a route directly from its hash URL", () => {
    window.location.hash = "#/approvals";
    render(<App />);

    expect(
      screen.getByRole("heading", { name: "Approvals" }),
    ).toBeInTheDocument();
    expect(screen.getByText("F04-06")).toBeInTheDocument();
  });

  it("resolves a concrete profile detail pathname without inventing a record", () => {
    window.history.replaceState({}, "", "/profiles/42");
    render(<App />);

    expect(
      screen.getByRole("heading", { name: "Profile details" }),
    ).toBeInTheDocument();
    expect(screen.getByText("F01-07")).toBeInTheDocument();
    expect(screen.queryByText("42")).not.toBeInTheDocument();
  });

  it("shows a not-found state for an unknown route", () => {
    window.location.hash = "#/unknown-route";
    render(<App />);

    expect(
      screen.getByRole("heading", { name: "Page not found" }),
    ).toBeInTheDocument();
  });

  it("opens the functional workspace settings route", async () => {
    invokeMock
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce(null as never)
      .mockResolvedValueOnce({
        path: "/Users/test/Library/Application Support/social-agent-studio.sqlite3",
      } as never);
    window.location.hash = "#/settings";
    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Workspace settings" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Create your first workspace to get started."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Not implemented")).not.toBeInTheDocument();
  });
});
