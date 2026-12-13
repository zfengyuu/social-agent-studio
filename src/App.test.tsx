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

function expandNavigationGroup(label: string) {
  const groupButton = screen.getByRole("button", { name: label });
  if (groupButton.getAttribute("aria-expanded") === "false") fireEvent.click(groupButton);
}

beforeEach(() => {
  invokeMock.mockReset();
  localStorage.clear();
  document.documentElement.dataset.theme = "light";
  window.history.replaceState({}, "", "/");
});

describe("design system preview", () => {
  it("shows a labeled sidebar, component preview, and accessible theme control", async () => {
    window.location.hash = "#/design-system";
    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Design system foundation" }),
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

    const trigger = await screen.findByRole("button", { name: "Open dialog" });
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

    const trigger = await screen.findByRole("button", { name: "Open detail sheet" });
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
    fireEvent.click(await screen.findByRole("button", { name: "Show local toast" }));

    expect(
      await screen.findByText(
        "This preview notification stays in this window.",
      ),
    ).toBeInTheDocument();
  });
});

describe("application route shell", () => {
  it("renders the Facebook targets page immediately without the route loading fallback", () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return { id: "workspace-targets" } as never;
      if (command === "list_social_identities" || command === "list_facebook_targets") return [] as never;
      return undefined as never;
    });
    window.location.hash = "#/targets";
    render(<App />);

    expect(screen.getByRole("heading", { name: "Facebook targets" })).toBeInTheDocument();
    expect(screen.queryByText("Loading targets…")).not.toBeInTheDocument();
  });

  it("renders the workspace overview immediately on the default route", () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") {
        return {
          id: "workspace-dashboard",
          name: "Dashboard workspace",
          timezone: "Asia/Ho_Chi_Minh",
          contentLanguage: "vi",
        } as never;
      }
      if (command === "list_profiles" || command === "list_activity_events") return [] as never;
      return undefined as never;
    });

    render(<App />);

    expect(screen.getByText("Loading workspace overview…")).toBeInTheDocument();
    expect(screen.queryByText("Loading dashboard…")).not.toBeInTheDocument();
  });

  it("shows the local workspace overview and grouped navigation", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") {
        return {
          id: "workspace-dashboard",
          name: "Dashboard workspace",
          timezone: "Asia/Ho_Chi_Minh",
          contentLanguage: "vi",
        } as never;
      }
      if (command === "list_profiles" || command === "list_activity_events") return [] as never;
      return undefined as never;
    });
    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Workspace overview" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Dashboard workspace")).toBeInTheDocument();
    expect(screen.queryByText("Not implemented")).not.toBeInTheDocument();
    expect(screen.getByText("No activity recorded yet.")).toBeInTheDocument();

    const navigation = screen.getByRole("navigation", {
      name: "Main navigation",
    });
    expandNavigationGroup("Manage");
    expect(within(navigation).getByRole("link", { name: "Accounts" })).toHaveAttribute("href", "#/profiles");
    expect(within(navigation).getByRole("link", { name: "Automation" })).toHaveAttribute("href", "#/automation");
    expect(within(navigation).getByRole("link", { name: "Job queue" })).toHaveAttribute("href", "#/jobs");
    expandNavigationGroup("System");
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

    expandNavigationGroup("Manage");
    fireEvent.click(screen.getByRole("link", { name: "Accounts" }));

    expect(
      await screen.findByRole("heading", { name: "Accounts" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("No profiles yet")).toBeInTheDocument();
    expect(screen.queryByText("Not implemented")).not.toBeInTheDocument();
  });

  it("opens local diagnostics from the system navigation", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return null as never;
      if (command === "get_diagnostics") {
        return {
          appVersion: "0.1.0",
          operatingSystem: "macos",
          architecture: "aarch64",
          database: { status: "available", schemaVersion: 4, journalMode: "wal" },
        } as never;
      }
      return undefined as never;
    });
    render(<App />);

    expandNavigationGroup("System");
    fireEvent.click(screen.getByRole("link", { name: "Diagnostics" }));

    expect(
      await screen.findByRole("heading", { name: "Diagnostics" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Database available")).toBeInTheDocument();
  });

  it("opens the implemented Network settings route", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return { id: "workspace-a" } as never;
      if (command === "list_network_configs") return {
        configs: [],
        credentialCleanupPending: false,
      } as never;
      if (command === "list_profiles") return [] as never;
      return undefined as never;
    });
    render(<App />);

    expandNavigationGroup("System");
    fireEvent.click(screen.getByRole("link", { name: "Network" }));

    expect(await screen.findByRole("heading", { name: "Network settings" })).toBeInTheDocument();
    expect(screen.queryByText("Not implemented")).not.toBeInTheDocument();
  });

  it("opens the workspace-scoped Facebook target registry", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return { id: "workspace-a" } as never;
      if (command === "list_social_identities") return [] as never;
      if (command === "list_facebook_targets") return [] as never;
      return undefined as never;
    });
    render(<App />);

    expandNavigationGroup("Social");
    fireEvent.click(screen.getByRole("link", { name: "Targets" }));

    expect(await screen.findByRole("heading", { name: "Facebook targets" })).toBeInTheDocument();
    expect(await screen.findByText("No Facebook Pages or groups are in this workspace yet.")).toBeInTheDocument();
    expect(screen.queryByText("Not implemented")).not.toBeInTheDocument();
  });

  it("opens the implemented Extension library route", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace")
        return {
          id: "workspace-a",
          name: "Workspace A",
          timezone: "Asia/Ho_Chi_Minh",
          contentLanguage: "vi",
        } as never;
      if (command === "list_profiles")
        return [
          {
            id: "profile-a",
            name: "Market profile",
            status: "active",
            archivedAt: null,
          },
        ] as never;
      if (command === "list_extensions" || command === "get_profile_extension_assignments")
        return [] as never;
      return undefined as never;
    });
    render(<App />);

    expandNavigationGroup("System");
    fireEvent.click(screen.getByRole("link", { name: "Extensions" }));

    expect(
      await screen.findByRole("heading", { name: "Extension library" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Not implemented")).not.toBeInTheDocument();
  });

  it("loads the local action approval route directly from its hash URL", async () => {
    window.location.hash = "#/approvals";
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace")
        return {
          id: "workspace-a",
          name: "Workspace A",
          timezone: "Asia/Ho_Chi_Minh",
          contentLanguage: "vi",
        } as never;
      if (command === "list_profiles")
        return [{ id: "profile-a", name: "Profile A", status: "active", archivedAt: null }] as never;
      if (command === "list_social_identities" || command === "list_social_accounts"
        || command === "list_identity_targets" || command === "list_action_approvals") return [] as never;
      return undefined as never;
    });
    render(<App />);

    expect(await screen.findByRole("heading", { name: "Action approvals" })).toBeInTheDocument();
    expect(screen.getByText("No approval requests yet.")).toBeInTheDocument();
    expect(screen.getByText(/does not send, publish or reply/)).toBeInTheDocument();
  });

  it("loads a concrete profile detail route from its selected local records", async () => {
    invokeMock.mockImplementation(async (command) => {
      switch (command) {
        case "get_profile_detail":
          return {
            id: "42",
            name: "Studio profile",
            status: "active",
            archivedAt: null,
            createdAt: "2026-12-01T10:00:00.000Z",
            updatedAt: "2026-12-02T10:00:00.000Z",
            notes: "Local profile notes",
            folderName: "Clients",
            tags: ["priority"],
          } as never;
        case "list_social_accounts":
        case "list_social_identities":
        case "list_identity_targets":
        case "list_profile_evidence":
          return [] as never;
        case "list_profile_incidents":
          return [
            {
              id: "incident-1",
              socialAccountId: "account-1",
              accountLabel: "instagram · @studio",
              kind: "login_failure",
              status: "open",
              openedAt: "2026-12-03T10:00:00.000Z",
              resolvedAt: null,
              userReported: true,
              canResolve: false,
            },
          ] as never;
        case "list_profile_session_history":
          return [
            {
              id: 1,
              sessionOpenedAt: "2026-12-03T09:00:00.000Z",
              observedState: "running",
              observedAt: "2026-12-03T09:01:00.000Z",
            },
          ] as never;
        case "get_profile_browser_status":
          return {
            browserStatus: "closed",
            ownerLabel: null,
            controlMode: null,
          } as never;
        default:
          return undefined as never;
      }
    });
    window.history.replaceState({}, "", "/profiles/42");
    const { container } = render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Studio profile" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Notes for Studio profile" })).toHaveValue("Local profile notes");
    expect(screen.getByText("Clients")).toBeInTheDocument();
    expect(screen.getByText("priority")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByLabelText("Current browser status")).toHaveTextContent(
      "Browser closed",
    );
    expect(screen.getByText("Reported by user")).toBeInTheDocument();
    expect(screen.getByText("Confirm account health before resolving this incident.")).toBeInTheDocument();
    expect(screen.getByText("running")).toBeInTheDocument();
    expect(
      container.querySelector('time[datetime="2026-12-03T10:00:00.000Z"]'),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resolve incident" })).toBeDisabled();
    expect(screen.queryByText("Not implemented")).not.toBeInTheDocument();
    const calledCommands = invokeMock.mock.calls.map(([command]) => command);
    expect(calledCommands.indexOf("get_profile_browser_status")).toBeLessThan(
      calledCommands.indexOf("list_profile_session_history"),
    );
  });

  it("keeps an archived profile readable with edit and incident actions disabled", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_profile_browser_status")
        return { browserStatus: "closed", ownerLabel: null, controlMode: null } as never;
      if (command === "get_profile_detail")
        return {
          id: "archived-42",
          name: "Archived profile",
          status: "archived",
          archivedAt: "2026-12-03T10:00:00.000Z",
          createdAt: "2026-12-01T10:00:00.000Z",
          updatedAt: "2026-12-03T10:00:00.000Z",
          notes: "Retained local note",
          folderName: null,
          tags: [],
        } as never;
      if (command === "list_profile_incidents")
        return [
          {
            id: "archived-incident",
            socialAccountId: "account-archived",
            accountLabel: "instagram · @archived",
            kind: "login_failure",
            status: "open",
            openedAt: "2026-12-02T10:00:00.000Z",
            resolvedAt: null,
            userReported: true,
            canResolve: true,
          },
        ] as never;
      if (
        [
          "list_social_accounts",
          "list_social_identities",
          "list_identity_targets",
          "list_profile_session_history",
          "list_profile_evidence",
        ].includes(command)
      )
        return [] as never;
      return undefined as never;
    });
    window.history.replaceState({}, "", "/profiles/archived-42");
    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Archived profile" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Notes for Archived profile" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Notes for Archived profile" })).toHaveValue(
      "Retained local note",
    );
    expect(screen.queryByRole("button", { name: "Save notes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resolve incident" })).not.toBeInTheDocument();
    expect(screen.getByText("Reported by user")).toBeInTheDocument();
  });

  it("resolves an incident only through the explicit command after it is marked eligible", async () => {
    let resolved = false;
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_profile_browser_status")
        return { browserStatus: "closed", ownerLabel: null, controlMode: null } as never;
      if (command === "get_profile_detail")
        return {
          id: "verified-42",
          name: "Rechecked profile",
          status: "active",
          archivedAt: null,
          createdAt: "2026-12-01T10:00:00.000Z",
          updatedAt: "2026-12-03T10:00:00.000Z",
          notes: "",
          folderName: null,
          tags: [],
        } as never;
      if (command === "list_profile_incidents")
        return [
          {
            id: "incident-ready",
            socialAccountId: "account-ready",
            accountLabel: "instagram · @studio",
            kind: "login_failure",
            status: resolved ? "resolved" : "open",
            openedAt: "2026-12-02T10:00:00.000Z",
            resolvedAt: resolved ? "2026-12-03T10:00:00.000Z" : null,
            userReported: true,
            canResolve: !resolved,
          },
        ] as never;
      if (
        [
          "list_social_accounts",
          "list_social_identities",
          "list_identity_targets",
          "list_profile_session_history",
          "list_profile_evidence",
        ].includes(command)
      )
        return [] as never;
      if (command === "resolve_profile_incident") {
        resolved = true;
        return { id: "incident-ready", status: "resolved" } as never;
      }
      return undefined as never;
    });
    window.history.replaceState({}, "", "/profiles/verified-42");
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Resolve incident" }));
    expect(await screen.findByText("Resolved")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("resolve_profile_incident", {
      incidentId: "incident-ready",
    });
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
      await screen.findByText("Create your first workspace to get started."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Not implemented")).not.toBeInTheDocument();
  });
});
