import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import ProfilesPage from "./ProfilesPage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
type TestProfile = {
  id: string;
  name: string;
  status: "active" | "archived";
  archivedAt: string | null;
};

const profileA: TestProfile = {
  id: "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
  name: "Market team",
  status: "active",
  archivedAt: null,
};
const profileB: TestProfile = {
  id: "06fd34be-af58-4a93-9288-01fb25b39b9a",
  name: "Support team",
  status: "active",
  archivedAt: null,
};

type ApiOptions = {
  profiles?: typeof profileA[];
  archivedProfiles?: typeof profileA[];
  status?: "closed" | "running";
  onList?: (archived: boolean) => unknown;
  operations?: Record<string, (args: unknown) => unknown>;
};

function mockApi(options: ApiOptions = {}) {
  invokeMock.mockImplementation(async (command, args) => {
    const payload = args as { archived?: boolean; profileId?: string } | undefined;
    if (command === "list_profiles") {
      if (options.onList) return options.onList(Boolean(payload?.archived));
      return payload?.archived ? options.archivedProfiles ?? [] : options.profiles ?? [];
    }
    if (command === "get_profile_browser_status") return options.status ?? "closed";
    const operation = options.operations?.[command];
    if (operation) return operation(args);
    throw new Error(`Unexpected command ${String(command)}`);
  });
}

describe("ProfilesPage", () => {
  beforeEach(() => { invokeMock.mockReset(); });

  it("shows the empty state and loads active profiles from the selected workspace", async () => {
    let resolveProfiles: ((items: typeof profileA[]) => void) | undefined;
    mockApi({ onList: () => new Promise<typeof profileA[]>((resolve) => { resolveProfiles = resolve; }) });
    render(<ProfilesPage />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading profiles…");
    await act(async () => { resolveProfiles?.([]); });
    expect(await screen.findByText("No profiles yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add profile" })).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_profiles", { archived: false });
  });

  it("creates a profile without sending workspace or storage identifiers", async () => {
    mockApi({ operations: { create_profile: () => profileA } });
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Add profile" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Profile name"), {
      target: { value: "Market team" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create profile" }));

    expect(await screen.findByText("Market team")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("create_profile", { name: "Market team" });
    const createArgs = invokeMock.mock.calls.find(([command]) => command === "create_profile")?.[1];
    expect(createArgs).not.toHaveProperty("workspaceId");
    expect(createArgs).not.toHaveProperty("storageKey");
  });

  it("edits a profile name through the labeled dialog", async () => {
    const renamed = { ...profileA, name: "Brand team" };
    mockApi({ profiles: [profileA], operations: { update_profile: () => renamed } });
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit Market team" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Profile name"), {
      target: { value: "Brand team" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save profile" }));

    expect(await screen.findByText("Brand team")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("update_profile", {
      profileId: profileA.id,
      name: "Brand team",
    });
  });

  it("requires archive confirmation and removes an archived profile from the active view", async () => {
    const archived: TestProfile = {
      ...profileA,
      status: "archived",
      archivedAt: "2026-12-09T10:00:00.000Z",
    };
    mockApi({ profiles: [profileA], operations: { archive_profile: () => archived } });
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Archive Market team" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/keeps its saved profile record/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm archive" }));

    await waitFor(() => expect(screen.queryByText("Market team")).not.toBeInTheDocument());
    expect(invokeMock).toHaveBeenCalledWith("archive_profile", {
      profileId: profileA.id,
    });
  });

  it("searches by name and switches between grid and list presentations", async () => {
    mockApi({ profiles: [profileA, profileB] });
    render(<ProfilesPage />);

    await screen.findByText("Market team");
    fireEvent.change(screen.getByRole("searchbox", { name: "Search profiles" }), {
      target: { value: "support" },
    });
    expect(screen.getByText("Support team")).toBeInTheDocument();
    expect(screen.queryByText("Market team")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "List view" }));
    expect(screen.getByRole("table", { name: "Profiles" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Grid view" }));
    expect(screen.getByRole("article", { name: "Support team" })).toBeInTheDocument();
  });

  it("loads archived records only when the archived view is selected", async () => {
    const archived: TestProfile = {
      ...profileA,
      status: "archived",
      archivedAt: "2026-12-09T10:00:00.000Z",
    };
    mockApi({ profiles: [profileB], archivedProfiles: [archived] });
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Archived profiles" }));

    expect(await screen.findByText("Market team")).toBeInTheDocument();
    expect(screen.queryByText("Support team")).not.toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_profiles", { archived: true });
    expect(screen.queryByRole("button", { name: "Archive Market team" })).not.toBeInTheDocument();
  });

  it("shows a safe validation error without claiming the profile was created", async () => {
    mockApi({ operations: { create_profile: () => { throw {
      code: "invalid_profile_name",
      message: "database detail should stay hidden",
    }; } } });
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Add profile" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Profile name"), {
      target: { value: "   " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create profile" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Profile name must be between 1 and 80 characters.",
    );
    expect(screen.queryByText("Profile created.")).not.toBeInTheDocument();
    expect(screen.queryByText("database detail should stay hidden")).not.toBeInTheDocument();
  });

  it("redacts load errors and retries the active profile query", async () => {
    let first = true;
    mockApi({ onList: () => {
      if (first) {
        first = false;
        throw { code: "database_unavailable", message: "private database path and stored value" };
      }
      return [];
    } });
    render(<ProfilesPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The local database is unavailable. Check app data access and retry.",
    );
    expect(screen.queryByText("private database path and stored value")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("No profiles yet")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(invokeMock).toHaveBeenLastCalledWith("list_profiles", { archived: false });
  });

  it("launches and closes the selected profile browser using only its profile ID", async () => {
    mockApi({ profiles: [profileA], operations: {
      launch_profile_browser: () => "running",
      close_profile_browser: () => "closed",
    } });
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Launch browser for Market team" }));
    expect(await screen.findByText("Browser running")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("launch_profile_browser", { profileId: profileA.id });
    const launchArgs = invokeMock.mock.calls.find(([command]) => command === "launch_profile_browser")?.[1];
    expect(launchArgs).not.toHaveProperty("storageKey");
    expect(launchArgs).not.toHaveProperty("workspaceId");

    fireEvent.click(screen.getByRole("button", { name: "Close browser for Market team" }));
    expect(await screen.findByText("Browser closed")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("close_profile_browser", { profileId: profileA.id });
  });

  it("shows a launching state and redacts a browser startup error", async () => {
    let rejectLaunch: ((reason: unknown) => void) | undefined;
    invokeMock.mockImplementation((command) => {
      if (command === "list_profiles") return Promise.resolve([profileA]) as never;
      if (command === "get_profile_browser_status") return Promise.resolve("closed") as never;
      if (command === "launch_profile_browser") return new Promise((_resolve, reject) => { rejectLaunch = reject; }) as never;
      return Promise.resolve("closed") as never;
    });
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Launch browser for Market team" }));
    expect(await screen.findByText("Launching browser…")).toBeInTheDocument();
    await act(async () => {
      rejectLaunch?.({
        code: "browser_launch_failed",
        message: "private /Users/name/browser-profile/cookie data",
      });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("The browser could not launch.");
    expect(screen.queryByText(/private \/Users\/name/)).not.toBeInTheDocument();
  });
});
