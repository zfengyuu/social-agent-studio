import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import ProfilesPage from "./ProfilesPage";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const profileA = {
  id: "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
  name: "Market team",
  status: "active",
  archivedAt: null,
};
const profileB = {
  id: "06fd34be-af58-4a93-9288-01fb25b39b9a",
  name: "Support team",
  status: "active",
  archivedAt: null,
};

describe("ProfilesPage", () => {
  beforeEach(() => invokeMock.mockReset());

  it("shows the empty state and loads active profiles from the selected workspace", async () => {
    let resolveProfiles: ((items: typeof profileA[]) => void) | undefined;
    invokeMock.mockReturnValueOnce(
      new Promise<typeof profileA[]>((resolve) => { resolveProfiles = resolve; }) as never,
    );
    render(<ProfilesPage />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading profiles…");
    await act(async () => { resolveProfiles?.([]); });
    expect(await screen.findByText("No profiles yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add profile" })).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_profiles", { archived: false });
  });

  it("creates a profile without sending workspace or storage identifiers", async () => {
    invokeMock
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce(profileA as never);
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Add profile" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Profile name"), {
      target: { value: "Market team" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create profile" }));

    expect(await screen.findByText("Market team")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenNthCalledWith(2, "create_profile", { name: "Market team" });
    expect(invokeMock.mock.calls[1]?.[1]).not.toHaveProperty("workspaceId");
    expect(invokeMock.mock.calls[1]?.[1]).not.toHaveProperty("storageKey");
  });

  it("edits a profile name through the labeled dialog", async () => {
    const renamed = { ...profileA, name: "Brand team" };
    invokeMock
      .mockResolvedValueOnce([profileA] as never)
      .mockResolvedValueOnce(renamed as never);
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Edit Market team" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Profile name"), {
      target: { value: "Brand team" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save profile" }));

    expect(await screen.findByText("Brand team")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenNthCalledWith(2, "update_profile", {
      profileId: profileA.id,
      name: "Brand team",
    });
  });

  it("requires archive confirmation and removes an archived profile from the active view", async () => {
    const archived = {
      ...profileA,
      status: "archived",
      archivedAt: "2026-12-09T10:00:00.000Z",
    };
    invokeMock
      .mockResolvedValueOnce([profileA] as never)
      .mockResolvedValueOnce(archived as never);
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Archive Market team" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/keeps its saved profile record/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm archive" }));

    await waitFor(() => expect(screen.queryByText("Market team")).not.toBeInTheDocument());
    expect(invokeMock).toHaveBeenNthCalledWith(2, "archive_profile", {
      profileId: profileA.id,
    });
  });

  it("searches by name and switches between grid and list presentations", async () => {
    invokeMock.mockResolvedValueOnce([profileA, profileB] as never);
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
    const archived = {
      ...profileA,
      status: "archived",
      archivedAt: "2026-12-09T10:00:00.000Z",
    };
    invokeMock
      .mockResolvedValueOnce([profileB] as never)
      .mockResolvedValueOnce([archived] as never);
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Archived profiles" }));

    expect(await screen.findByText("Market team")).toBeInTheDocument();
    expect(screen.queryByText("Support team")).not.toBeInTheDocument();
    expect(invokeMock).toHaveBeenNthCalledWith(2, "list_profiles", { archived: true });
    expect(screen.queryByRole("button", { name: "Archive Market team" })).not.toBeInTheDocument();
  });

  it("shows a safe validation error without claiming the profile was created", async () => {
    invokeMock
      .mockResolvedValueOnce([] as never)
      .mockRejectedValueOnce({
        code: "invalid_profile_name",
        message: "database detail should stay hidden",
      } as never);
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
    invokeMock
      .mockRejectedValueOnce({
        code: "database_unavailable",
        message: "private database path and stored value",
      } as never)
      .mockResolvedValueOnce([] as never);
    render(<ProfilesPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The local database is unavailable. Check app data access and retry.",
    );
    expect(screen.queryByText("private database path and stored value")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("No profiles yet")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenNthCalledWith(2, "list_profiles", { archived: false });
  });
});
