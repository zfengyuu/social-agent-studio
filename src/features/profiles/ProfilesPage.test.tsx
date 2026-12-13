import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import i18n from "@/i18n";
import ProfilesPage from "./ProfilesPage";
import { renderWithLocale } from "@/test/i18n-test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
type TestProfile = {
  id: string;
  name: string;
  status: "active" | "archived";
  archivedAt: string | null;
};
type TestFolder = { id: string; parentId: string | null; name: string };
type TestTag = { id: string; name: string };
type TestOrganization = {
  profileId: string;
  folderId: string | null;
  tagIds: string[];
};
type TestSocialAccount = {
  id: string;
  profileId: string;
  platform: string;
  externalId: string;
  health: "needs_human" | "verified" | "expired";
  verifiedAt: string | null;
  checkedAt: string | null;
};
type TestSocialIdentity = {
  id: string;
  accountId: string;
  platform: string;
  kind: "personal" | "page";
  externalId: string;
  displayName: string;
};
type TestIdentityTarget = {
  id: string;
  identityId: string;
  targetId: string;
  platform: string;
  kind: "page" | "group" | "profile" | "channel" | "other";
  canonicalUrl: string;
  externalId: string | null;
  permissionState: "needs_confirmation" | "user_confirmed";
  permissionSource: "user_confirmation" | null;
  permissionConfirmedAt: string | null;
};
type TestLeaseStatus = {
  browserStatus: "closed" | "launching" | "running" | "busy";
  ownerLabel: string | null;
  controlMode: "worker" | "paused" | "manual" | null;
};
const closedSession: TestLeaseStatus = {
  browserStatus: "closed",
  ownerLabel: null,
  controlMode: null,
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
  profiles?: (typeof profileA)[];
  archivedProfiles?: (typeof profileA)[];
  folders?: TestFolder[];
  tags?: TestTag[];
  organizations?: TestOrganization[];
  socialAccounts?: TestSocialAccount[];
  socialIdentities?: TestSocialIdentity[];
  identityTargets?: TestIdentityTarget[];
  status?: TestLeaseStatus;
  onList?: (archived: boolean) => unknown;
  operations?: Record<string, (args: unknown) => unknown>;
};

function mockApi(options: ApiOptions = {}) {
  invokeMock.mockImplementation(async (command, args) => {
    const payload = args as
      | { archived?: boolean; profileId?: string }
      | undefined;
    if (command === "list_profiles") {
      if (options.onList) return options.onList(Boolean(payload?.archived));
      return payload?.archived
        ? (options.archivedProfiles ?? [])
        : (options.profiles ?? []);
    }
    if (command === "list_folders") return options.folders ?? [];
    if (command === "list_tags") return options.tags ?? [];
    if (command === "list_profile_organizations")
      return options.organizations ?? [];
    if (command === "list_social_accounts") {
      const operation = options.operations?.[command];
      return operation ? operation(args) : (options.socialAccounts ?? []);
    }
    if (command === "list_social_identities") {
      const operation = options.operations?.[command];
      return operation ? operation(args) : (options.socialIdentities ?? []);
    }
    if (command === "list_identity_targets") {
      const operation = options.operations?.[command];
      return operation ? operation(args) : (options.identityTargets ?? []);
    }
    if (command === "get_profile_browser_status") {
      const operation = options.operations?.[command];
      return operation
        ? operation(args)
        : (options.status ?? closedSession);
    }
    const operation = options.operations?.[command];
    if (operation) return operation(args);
    throw new Error(`Unexpected command ${String(command)}`);
  });
}

describe("ProfilesPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
  });

  it("shows the empty state and loads active profiles from the selected workspace", async () => {
    let resolveProfiles: ((items: (typeof profileA)[]) => void) | undefined;
    mockApi({
      onList: () =>
        new Promise<(typeof profileA)[]>((resolve) => {
          resolveProfiles = resolve;
        }),
    });
    render(<ProfilesPage />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading profiles…");
    await act(async () => {
      resolveProfiles?.([]);
    });
    expect(await screen.findByText("No profiles yet")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add profile" }),
    ).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_profiles", {
      archived: false,
    });
  });

  it("localizes profile controls while preserving user and platform values", async () => {
    mockApi({
      profiles: [profileA],
      socialAccounts: [{
        id: "account-1", profileId: profileA.id, platform: "facebook", externalId: "page-314",
        health: "verified", verifiedAt: "2026-12-01T00:00:00.000Z", checkedAt: "2026-12-01T00:00:00.000Z",
      }],
      socialIdentities: [{
        id: "identity-1", accountId: "account-1", platform: "facebook", kind: "page",
        externalId: "page-314", displayName: "Studio Page",
      }],
      identityTargets: [{
        id: "link-1", identityId: "identity-1", targetId: "target-1", platform: "facebook",
        kind: "page", canonicalUrl: "https://www.facebook.com/studio-page", externalId: "page-314",
        permissionState: "user_confirmed", permissionSource: "user_confirmation",
        permissionConfirmedAt: "2026-12-01T00:00:00.000Z",
      }],
    });
    await renderWithLocale(<ProfilesPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Tài khoản" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Thêm hồ sơ" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hồ sơ đang hoạt động" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Tìm hồ sơ" })).toHaveAttribute("placeholder", "Tìm theo tên");
    expect(screen.getByText("Market team")).toBeInTheDocument();
    expect(screen.getByText("facebook · page-314")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tài khoản mạng xã hội" })).toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "facebook · tài khoản page-314" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Danh tính và đối tượng" })).toBeInTheDocument();
    expect(screen.getByText("Studio Page · page-314")).toBeInTheDocument();
    expect(screen.getByText("https://www.facebook.com/studio-page")).toBeInTheDocument();
    expect(screen.getByText("Người dùng xác nhận · nền tảng chưa xác minh")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Thu hồi xác nhận quyền truy cập của Studio Page" })).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith(expect.stringContaining("update"), expect.anything());
  });

  it("creates a profile without sending workspace or storage identifiers", async () => {
    mockApi({ operations: { create_profile: () => profileA } });
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Add profile" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Profile name"), {
      target: { value: "Market team" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create profile" }),
    );

    expect(await screen.findByText("Market team")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("create_profile", {
      name: "Market team",
    });
    const createArgs = invokeMock.mock.calls.find(
      ([command]) => command === "create_profile",
    )?.[1];
    expect(createArgs).not.toHaveProperty("workspaceId");
    expect(createArgs).not.toHaveProperty("storageKey");
  });

  it("edits a profile name through the labeled dialog", async () => {
    const renamed = { ...profileA, name: "Brand team" };
    mockApi({
      profiles: [profileA],
      operations: { update_profile: () => renamed },
    });
    render(<ProfilesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Edit Market team" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Profile name"), {
      target: { value: "Brand team" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save profile" }),
    );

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
    mockApi({
      profiles: [profileA],
      operations: { archive_profile: () => archived },
    });
    render(<ProfilesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Archive Market team" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/keeps its saved profile record/i),
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Confirm archive" }),
    );

    await waitFor(() =>
      expect(screen.queryByText("Market team")).not.toBeInTheDocument(),
    );
    expect(invokeMock).toHaveBeenCalledWith("archive_profile", {
      profileId: profileA.id,
    });
  });

  it("searches by name and switches between grid and list presentations", async () => {
    mockApi({ profiles: [profileA, profileB] });
    render(<ProfilesPage />);

    await screen.findByText("Market team");
    expect(
      screen.getByRole("link", { name: "Details for Market team" }),
    ).toHaveAttribute("href", `#/profiles/${profileA.id}`);
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search profiles" }),
      {
        target: { value: "support" },
      },
    );
    expect(screen.getByText("Support team")).toBeInTheDocument();
    expect(screen.queryByText("Market team")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "List view" }));
    expect(screen.getByRole("table", { name: "Profiles" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Details for Support team" }),
    ).toHaveAttribute("href", `#/profiles/${profileB.id}`);
    fireEvent.click(screen.getByRole("button", { name: "Grid view" }));
    expect(
      screen.getByRole("article", { name: "Support team" }),
    ).toBeInTheDocument();
  });

  it("filters profiles by social-account platform and combines it with name search", async () => {
    mockApi({
      profiles: [profileA, profileB],
      socialAccounts: [
        {
          id: "6a83bb78-8146-47e8-8b92-9a312784b682",
          profileId: profileA.id,
          platform: "facebook",
          externalId: "market-page",
          health: "verified",
          verifiedAt: "2026-12-09T10:00:00.000Z",
          checkedAt: "2026-12-09T10:00:00.000Z",
        },
        {
          id: "1f42e873-b462-48c1-b150-8213b2bcdf9c",
          profileId: profileB.id,
          platform: "instagram",
          externalId: "@support",
          health: "needs_human",
          verifiedAt: null,
          checkedAt: null,
        },
      ],
    });
    render(<ProfilesPage />);

    await screen.findByText("Market team");
    fireEvent.change(screen.getByRole("combobox", { name: "Filter by platform" }), {
      target: { value: "instagram" },
    });
    expect(screen.getByRole("article", { name: "Support team" })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Market team" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search profiles" }), {
      target: { value: "market" },
    });
    expect(screen.queryByRole("article", { name: "Market team" })).not.toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Support team" })).not.toBeInTheDocument();
  });

  it("loads archived records only when the archived view is selected", async () => {
    const archived: TestProfile = {
      ...profileA,
      status: "archived",
      archivedAt: "2026-12-09T10:00:00.000Z",
    };
    mockApi({ profiles: [profileB], archivedProfiles: [archived] });
    render(<ProfilesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Archived profiles" }),
    );

    expect(await screen.findByText("Market team")).toBeInTheDocument();
    expect(screen.queryByText("Support team")).not.toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_profiles", {
      archived: true,
    });
    expect(
      screen.queryByRole("button", { name: "Archive Market team" }),
    ).not.toBeInTheDocument();
  });

  it("shows a safe validation error without claiming the profile was created", async () => {
    mockApi({
      operations: {
        create_profile: () => {
          throw {
            code: "invalid_profile_name",
            message: "database detail should stay hidden",
          };
        },
      },
    });
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Add profile" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Profile name"), {
      target: { value: "   " },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create profile" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Profile name must be between 1 and 80 characters.",
    );
    expect(screen.queryByText("Profile created.")).not.toBeInTheDocument();
    expect(
      screen.queryByText("database detail should stay hidden"),
    ).not.toBeInTheDocument();
  });

  it("redacts load errors and retries the active profile query", async () => {
    let first = true;
    mockApi({
      onList: () => {
        if (first) {
          first = false;
          throw {
            code: "database_unavailable",
            message: "private database path and stored value",
          };
        }
        return [];
      },
    });
    render(<ProfilesPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The local database is unavailable. Check app data access and retry.",
    );
    expect(
      screen.queryByText("private database path and stored value"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("No profiles yet")).toBeInTheDocument();
    expect(
      invokeMock.mock.calls.filter(([command]) => command === "list_profiles"),
    ).toHaveLength(2);
    const profileListCalls = invokeMock.mock.calls.filter(
      ([command]) => command === "list_profiles",
    );
    expect(profileListCalls[profileListCalls.length - 1]).toEqual([
      "list_profiles",
      { archived: false },
    ]);
  });

  it("launches and closes the selected profile browser using only its profile ID", async () => {
    mockApi({
      profiles: [profileA],
      operations: {
        launch_profile_browser: () => ({
          browserStatus: "running",
          ownerLabel: "This app",
          controlMode: "worker",
        }),
        close_profile_browser: () => closedSession,
      },
    });
    render(<ProfilesPage />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Launch browser for Market team",
      }),
    );
    expect(await screen.findByText("Browser running")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("launch_profile_browser", {
      profileId: profileA.id,
    });
    const launchArgs = invokeMock.mock.calls.find(
      ([command]) => command === "launch_profile_browser",
    )?.[1];
    expect(launchArgs).not.toHaveProperty("storageKey");
    expect(launchArgs).not.toHaveProperty("workspaceId");

    fireEvent.click(
      screen.getByRole("button", { name: "Stop session for Market team" }),
    );
    expect(await screen.findByText("Browser closed")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("close_profile_browser", {
      profileId: profileA.id,
    });
  });

  it("shows a busy profile owner without offering a second launch", async () => {
    mockApi({
      profiles: [profileA],
      status: {
        browserStatus: "busy",
        ownerLabel: "Another app instance",
        controlMode: "manual",
      },
    });
    render(<ProfilesPage />);

    expect(await screen.findByText("Browser busy")).toBeInTheDocument();
    expect(screen.getByText("Owned by Another app instance · Manual control"))
      .toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Launch browser for Market team" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Refresh browser status for Market team" }),
    ).toBeInTheDocument();
  });

  it("pauses worker control for manual takeover and resumes it explicitly", async () => {
    let mode: TestLeaseStatus["controlMode"] = "worker";
    mockApi({
      profiles: [profileA],
      status: {
        browserStatus: "running",
        ownerLabel: "This app",
        controlMode: mode,
      },
      operations: {
        set_profile_control_mode: (args) => {
          mode = (args as { mode: TestLeaseStatus["controlMode"] }).mode;
        },
        get_profile_browser_status: () => ({
          browserStatus: "running",
          ownerLabel: "This app",
          controlMode: mode,
        }),
      },
    });
    render(<ProfilesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Take over Market team" }),
    );
    expect(
      await screen.findByText("Owned by This app · Manual control"),
    ).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("set_profile_control_mode", {
      profileId: profileA.id,
      mode: "manual",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Resume worker input for Market team" }),
    );
    expect(
      await screen.findByText("Owned by This app · Worker input allowed"),
    ).toBeInTheDocument();
  });

  it("requires explicit manual confirmation and records expired account health", async () => {
    let account: TestSocialAccount = {
      id: "6a83bb78-8146-47e8-8b92-9a312784b682",
      profileId: profileA.id,
      platform: "instagram",
      externalId: "@studio",
      health: "needs_human",
      verifiedAt: null,
      checkedAt: null,
    };
    mockApi({
      profiles: [profileA],
      operations: {
        list_social_accounts: () => [account],
        set_social_account_health: (args) => {
          const health = (args as { health: TestSocialAccount["health"] }).health;
          account = {
            ...account,
            health,
            verifiedAt: health === "verified" ? "2026-12-09T10:00:00.000Z" : null,
            checkedAt: "2026-12-09T10:00:00.000Z",
          };
          return account;
        },
      },
    });
    render(<ProfilesPage />);

    expect(await screen.findByText("Needs human")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm manual sign-in for @studio" }),
    );
    const verificationDialog = await screen.findByRole("dialog");
    expect(
      within(verificationDialog).getByText(/Only confirm after you manually sign in/),
    ).toBeInTheDocument();
    fireEvent.click(
      within(verificationDialog).getByRole("button", {
        name: "Mark verified manually",
      }),
    );
    expect(await screen.findByText("Verified manually")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("set_social_account_health", {
      accountId: account.id,
      health: "verified",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Mark expired for @studio" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm expired" }));
    expect(await screen.findByText("Expired")).toBeInTheDocument();
  });

  it("allows adding an account and keeps archived account health read-only", async () => {
    let account: TestSocialAccount | null = null;
    const archived: TestProfile = {
      ...profileA,
      status: "archived",
      archivedAt: "2026-12-09T10:00:00.000Z",
    };
    mockApi({
      profiles: [profileB],
      archivedProfiles: [archived],
      operations: {
        list_social_accounts: () => (account ? [account] : []),
        create_social_account: (args) => {
          const input = args as {
            profileId: string;
            platform: string;
            externalId: string;
          };
          account = {
            id: "6a83bb78-8146-47e8-8b92-9a312784b682",
            profileId: input.profileId,
            platform: input.platform,
            externalId: input.externalId,
            health: "needs_human",
            verifiedAt: null,
            checkedAt: null,
          };
          return account;
        },
      },
    });
    render(<ProfilesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add social account for Support team" }),
    );
    fireEvent.change(screen.getByLabelText("Platform"), {
      target: { value: "linkedin" },
    });
    fireEvent.change(screen.getByLabelText("Account name or ID"), {
      target: { value: "@support" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save account" }));
    expect(invokeMock).toHaveBeenCalledWith("create_social_account", {
      profileId: profileB.id,
      platform: "linkedin",
      externalId: "@support",
    });
    await waitFor(() =>
      expect(
        invokeMock.mock.calls.filter(([command]) => command === "list_social_accounts"),
      ).toHaveLength(2),
    );
    expect(
      await screen.findByRole("listitem", { name: "linkedin account @support" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Archived profiles" }));
    expect(await screen.findByText("Archived")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add social account for Market team" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Confirm manual sign-in for @support" }),
    ).not.toBeInTheDocument();
  });

  it("reports an account saved when refreshing its list fails", async () => {
    let listCalls = 0;
    mockApi({
      profiles: [profileA],
      operations: {
        list_social_accounts: () => {
          listCalls += 1;
          if (listCalls > 1) {
            throw { code: "social_account_data_unavailable" };
          }
          return [];
        },
        create_social_account: () => ({
          id: "6a83bb78-8146-47e8-8b92-9a312784b682",
          profileId: profileA.id,
          platform: "instagram",
          externalId: "@studio",
          health: "needs_human",
          verifiedAt: null,
          checkedAt: null,
        }),
      },
    });
    render(<ProfilesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add social account for Market team" }),
    );
    fireEvent.change(screen.getByLabelText("Platform"), {
      target: { value: "instagram" },
    });
    fireEvent.change(screen.getByLabelText("Account name or ID"), {
      target: { value: "@studio" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save account" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The account was saved, but its list could not be refreshed. Reload the profiles page.",
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("create_social_account", {
      profileId: profileA.id,
      platform: "instagram",
      externalId: "@studio",
    });
  });

  it("records multiple Pages and separate target URLs with local removal", async () => {
    const account: TestSocialAccount = {
      id: "6a83bb78-8146-47e8-8b92-9a312784b682",
      profileId: profileA.id,
      platform: "facebook",
      externalId: "@studio",
      health: "verified",
      verifiedAt: "2026-12-09T10:00:00.000Z",
      checkedAt: "2026-12-09T10:00:00.000Z",
    };
    let identities: TestSocialIdentity[] = [];
    let targets: TestIdentityTarget[] = [];
    mockApi({
      profiles: [profileA],
      operations: {
        list_social_accounts: () => [account],
        list_social_identities: () => identities,
        list_identity_targets: () => targets,
        create_social_identity: (args) => {
          const input = args as {
            accountId: string;
            kind: "personal" | "page";
            externalId: string;
            displayName: string;
          };
          identities = [{
            id: "10a83bb7-8146-47e8-8b92-9a312784b681",
            accountId: input.accountId,
            platform: "facebook",
            kind: input.kind,
            externalId: input.externalId,
            displayName: input.displayName,
          }];
          return identities[0];
        },
        create_identity_target: (args) => {
          const input = args as {
            identityId: string;
            kind: TestIdentityTarget["kind"];
            targetUrl: string;
            externalId: string | null;
          };
          targets = [{
            id: "20a83bb7-8146-47e8-8b92-9a312784b682",
            identityId: input.identityId,
            targetId: "30a83bb7-8146-47e8-8b92-9a312784b683",
            platform: "facebook",
            kind: input.kind,
            canonicalUrl: input.targetUrl.split("?")[0],
            externalId: input.externalId,
            permissionState: "needs_confirmation",
            permissionSource: null,
            permissionConfirmedAt: null,
          }];
          return targets[0];
        },
        remove_identity_target: () => {
          targets = [];
        },
        remove_social_identity: () => {
          identities = [];
          targets = [];
        },
      },
    });
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Add identity for @studio" }));
    const identityDialog = await screen.findByRole("dialog");
    fireEvent.change(within(identityDialog).getByLabelText("Identity type"), {
      target: { value: "page" },
    });
    fireEvent.change(within(identityDialog).getByLabelText("Display name"), {
      target: { value: "North Page" },
    });
    fireEvent.change(within(identityDialog).getByLabelText("Identity ID or name"), {
      target: { value: "north-page" },
    });
    fireEvent.click(within(identityDialog).getByRole("button", { name: "Save identity" }));

    expect(await screen.findByText("North Page · north-page")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("create_social_identity", {
      accountId: account.id,
      kind: "page",
      externalId: "north-page",
      displayName: "North Page",
    });

    fireEvent.click(await screen.findByRole("button", { name: "Add target for North Page" }));
    const targetDialog = await screen.findByRole("dialog");
    fireEvent.change(within(targetDialog).getByLabelText("Target type"), {
      target: { value: "group" },
    });
    fireEvent.change(within(targetDialog).getByLabelText("Target HTTPS URL"), {
      target: { value: "https://example.test/groups/north?ref=private" },
    });
    fireEvent.change(within(targetDialog).getByLabelText("Target ID (optional)"), {
      target: { value: "north-group" },
    });
    fireEvent.click(within(targetDialog).getByRole("button", { name: "Save target URL" }));

    expect(await screen.findByText("https://example.test/groups/north")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("create_identity_target", {
      identityId: identities[0].id,
      kind: "group",
      targetUrl: "https://example.test/groups/north?ref=private",
      externalId: "north-group",
    });

    fireEvent.click(screen.getByRole("button", { name: "Unlink target" }));
    const confirmDialog = await screen.findByRole("dialog");
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Unlink target" }));
    await waitFor(() => expect(targets).toHaveLength(0));
    expect(invokeMock).toHaveBeenCalledWith("remove_identity_target", {
      mappingId: "20a83bb7-8146-47e8-8b92-9a312784b682",
    });
    await waitFor(() =>
      expect(screen.getByText("No target URLs recorded.")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove identity North Page" }));
    const identityRemovalDialog = await screen.findByRole("dialog");
    fireEvent.click(within(identityRemovalDialog).getByRole("button", { name: "Remove identity" }));
    await waitFor(() => expect(identities).toHaveLength(0));
    expect(invokeMock).toHaveBeenCalledWith("remove_social_identity", {
      identityId: "10a83bb7-8146-47e8-8b92-9a312784b681",
    });
  });

  it("confirms and revokes per-target access with clear verification wording", async () => {
    const account: TestSocialAccount = {
      id: "6a83bb78-8146-47e8-8b92-9a312784b682",
      profileId: profileA.id,
      platform: "facebook",
      externalId: "@studio",
      health: "verified",
      verifiedAt: "2026-12-09T10:00:00.000Z",
      checkedAt: "2026-12-09T10:00:00.000Z",
    };
    const identity: TestSocialIdentity = {
      id: "10a83bb7-8146-47e8-8b92-9a312784b681",
      accountId: account.id,
      platform: "facebook",
      kind: "page",
      externalId: "north-page",
      displayName: "North Page",
    };
    const target: TestIdentityTarget = {
      id: "20a83bb7-8146-47e8-8b92-9a312784b682",
      identityId: identity.id,
      targetId: "30a83bb7-8146-47e8-8b92-9a312784b683",
      platform: "facebook",
      kind: "page",
      canonicalUrl: "https://example.test/page/north",
      externalId: null,
      permissionState: "needs_confirmation",
      permissionSource: null,
      permissionConfirmedAt: null,
    };
    let targets = [target];
    let failNextPermissionChange = false;
    mockApi({
      profiles: [profileA],
      operations: {
        list_social_accounts: () => [account],
        list_social_identities: () => [identity],
        list_identity_targets: () => targets,
        set_identity_target_permission: (args) => {
          if (failNextPermissionChange) {
            throw {
              code: "identity_target_permission_not_confirmed",
              message: "private /Users/test/browser-profile token",
            };
          }
          const input = args as {
            mappingId: string;
            permissionState: TestIdentityTarget["permissionState"];
          };
          targets = targets.map((item) => item.id === input.mappingId
            ? {
                ...item,
                permissionState: input.permissionState,
                permissionSource: input.permissionState === "user_confirmed" ? "user_confirmation" : null,
                permissionConfirmedAt: input.permissionState === "user_confirmed" ? "2026-12-09T12:00:00.000Z" : null,
              }
            : item);
          return targets[0];
        },
      },
    });
    render(<ProfilesPage />);

    expect(await screen.findByText("Access needs confirmation")).toBeInTheDocument();
    expect(screen.getByText(/platform does not check this declaration/i)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Confirm access for North Page" }));
    expect(await screen.findByText("User confirmed · not platform verified")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("set_identity_target_permission", {
      mappingId: target.id,
      permissionState: "user_confirmed",
    });

    fireEvent.click(screen.getByRole("button", { name: "Revoke access confirmation for North Page" }));
    expect(await screen.findByText("Access needs confirmation")).toBeInTheDocument();
    const permissionCalls = invokeMock.mock.calls.filter(
      ([command]) => command === "set_identity_target_permission",
    );
    expect(permissionCalls[permissionCalls.length - 1]).toEqual([
      "set_identity_target_permission",
      {
        mappingId: target.id,
        permissionState: "needs_confirmation",
      },
    ]);

    failNextPermissionChange = true;
    fireEvent.click(screen.getByRole("button", { name: "Confirm access for North Page" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Confirm access for this identity and target before an action.",
    );
    expect(screen.queryByText(/private \/Users\/test/)).not.toBeInTheDocument();
  });

  it("shows a launching state and redacts a browser startup error", async () => {
    let rejectLaunch: ((reason: unknown) => void) | undefined;
    invokeMock.mockImplementation((command) => {
      if (command === "list_profiles")
        return Promise.resolve([profileA]) as never;
      if (
        command === "list_folders" ||
        command === "list_tags" ||
        command === "list_profile_organizations"
      )
        return Promise.resolve([]) as never;
      if (command === "list_social_accounts")
        return Promise.resolve([]) as never;
      if (command === "list_social_identities" || command === "list_identity_targets")
        return Promise.resolve([]) as never;
      if (command === "get_profile_browser_status")
        return Promise.resolve(closedSession) as never;
      if (command === "launch_profile_browser")
        return new Promise((_resolve, reject) => {
          rejectLaunch = reject;
        }) as never;
      return Promise.resolve(closedSession) as never;
    });
    render(<ProfilesPage />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Launch browser for Market team",
      }),
    );
    expect(await screen.findByText("Launching browser…")).toBeInTheDocument();
    await act(async () => {
      rejectLaunch?.({
        code: "browser_launch_failed",
        message: "private /Users/name/browser-profile/cookie data",
      });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The browser could not launch.",
    );
    expect(screen.queryByText(/private \/Users\/name/)).not.toBeInTheDocument();
  });

  it("combines nested folder, all selected tags, and profile-name search with AND", async () => {
    const campaignA: TestProfile = { ...profileA, name: "Campaign Alpha" };
    const profileC: TestProfile = {
      ...profileA,
      id: "c5ceea98-454f-4ec6-805b-4302a6f96715",
      name: "Campaign Cedar",
    };
    const profileD: TestProfile = {
      ...profileA,
      id: "d6ceea98-454f-4ec6-805b-4302a6f96715",
      name: "Campaign Delta",
    };
    const root: TestFolder = {
      id: "11111111-1111-4111-8111-111111111111",
      parentId: null,
      name: "Campaigns",
    };
    const child: TestFolder = {
      id: "22222222-2222-4222-8222-222222222222",
      parentId: root.id,
      name: "Winter",
    };
    const priority: TestTag = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Priority",
    };
    const seasonal: TestTag = {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      name: "Seasonal",
    };
    mockApi({
      profiles: [campaignA, profileB, profileC, profileD],
      folders: [root, child],
      tags: [priority, seasonal],
      organizations: [
        {
          profileId: campaignA.id,
          folderId: child.id,
          tagIds: [priority.id, seasonal.id],
        },
        {
          profileId: profileB.id,
          folderId: root.id,
          tagIds: [priority.id, seasonal.id],
        },
        { profileId: profileC.id, folderId: child.id, tagIds: [priority.id] },
        {
          profileId: profileD.id,
          folderId: child.id,
          tagIds: [priority.id, seasonal.id],
        },
      ],
    });
    render(<ProfilesPage />);

    await screen.findByText("Campaign Alpha");
    fireEvent.click(
      screen.getByRole("button", { name: "Filter folder Campaigns" }),
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Filter by tag Priority" }),
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Filter by tag Seasonal" }),
    );
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search profiles" }),
      {
        target: { value: "campaign" },
      },
    );

    expect(
      screen.getByRole("article", { name: "Campaign Alpha" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("article", { name: "Campaign Delta" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("article", { name: "Support team" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("article", { name: "Campaign Cedar" }),
    ).not.toBeInTheDocument();
  });

  it("assigns one folder and multiple tags through the scoped profile-organization command", async () => {
    const folder: TestFolder = {
      id: "11111111-1111-4111-8111-111111111111",
      parentId: null,
      name: "Campaigns",
    };
    const tagA: TestTag = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Priority",
    };
    const tagB: TestTag = {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      name: "Seasonal",
    };
    mockApi({
      profiles: [profileA],
      folders: [folder],
      tags: [tagA, tagB],
      organizations: [{ profileId: profileA.id, folderId: null, tagIds: [] }],
      operations: {
        update_profile_organization: () => ({
          profileId: profileA.id,
          folderId: folder.id,
          tagIds: [tagA.id, tagB.id],
        }),
      },
    });
    render(<ProfilesPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Organize Market team" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Organize profile",
    });
    fireEvent.change(within(dialog).getByLabelText("Profile folder"), {
      target: { value: folder.id },
    });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Priority" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Seasonal" }));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save organization" }),
    );

    expect(await screen.findByText("Folder: Campaigns")).toBeInTheDocument();
    const profileCard = screen.getByRole("article", { name: "Market team" });
    expect(within(profileCard).getByText("Priority")).toBeInTheDocument();
    expect(within(profileCard).getByText("Seasonal")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("update_profile_organization", {
      profileId: profileA.id,
      folderId: folder.id,
      tagIds: [tagA.id, tagB.id],
    });
  });

  it("persists only the grid or list preference between page mounts", async () => {
    mockApi({ profiles: [profileA] });
    const firstMount = render(<ProfilesPage />);
    await screen.findByText("Market team");
    fireEvent.click(screen.getByRole("button", { name: "List view" }));

    expect(localStorage.getItem("social-agent-studio-profiles-view")).toBe(
      "list",
    );
    expect(localStorage.length).toBe(1);
    firstMount.unmount();
    render(<ProfilesPage />);

    expect(
      await screen.findByRole("button", { name: "List view" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem("social-agent-studio-profiles-view")).toBe(
      "list",
    );
    expect(
      localStorage.getItem("social-agent-studio-profiles-view"),
    ).not.toContain("Market team");
  });

  it("creates workspace folders and tags without sending workspace identifiers", async () => {
    const folder: TestFolder = {
      id: "11111111-1111-4111-8111-111111111111",
      parentId: null,
      name: "Campaigns",
    };
    const tag: TestTag = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Priority",
    };
    mockApi({
      operations: {
        create_folder: () => folder,
        create_tag: () => tag,
      },
    });
    render(<ProfilesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Add folder" }));
    let dialog = await screen.findByRole("dialog", { name: "Create folder" });
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Campaigns" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("create_folder", {
        name: "Campaigns",
        parentId: null,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    dialog = await screen.findByRole("dialog", { name: "Create tag" });
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Priority" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("create_tag", {
        name: "Priority",
      }),
    );
    expect(
      invokeMock.mock.calls.find(
        ([command]) => command === "create_folder",
      )?.[1],
    ).not.toHaveProperty("workspaceId");
    expect(
      invokeMock.mock.calls.find(([command]) => command === "create_tag")?.[1],
    ).not.toHaveProperty("workspaceId");
  });

  it("removes a folder without removing the profile record", async () => {
    const folder: TestFolder = {
      id: "11111111-1111-4111-8111-111111111111",
      parentId: null,
      name: "Campaigns",
    };
    const folders = [folder];
    const organizations: TestOrganization[] = [
      { profileId: profileA.id, folderId: folder.id, tagIds: [] },
    ];
    mockApi({
      profiles: [profileA],
      folders,
      organizations,
      operations: {
        remove_folder: () => {
          folders.splice(0, 1);
          organizations[0].folderId = null;
        },
      },
    });
    render(<ProfilesPage />);

    await screen.findByText("Market team");
    fireEvent.click(
      await screen.findByRole("button", { name: "Remove folder Campaigns" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Remove folder?",
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove folder" }),
    );

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Filter folder Campaigns" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      await screen.findByRole("article", { name: "Market team" }),
    ).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("remove_folder", {
      folderId: folder.id,
    });
  });

  it("removes a tag filter and keeps profiles after tag removal", async () => {
    const tag: TestTag = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Priority",
    };
    const tags = [tag];
    const organizations = [
      { profileId: profileA.id, folderId: null, tagIds: [tag.id] },
    ];
    mockApi({
      profiles: [profileA],
      tags,
      organizations,
      operations: {
        remove_tag: () => {
          tags.splice(0, 1);
          organizations[0].tagIds = [];
        },
      },
    });
    render(<ProfilesPage />);

    await screen.findByText("Market team");
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Filter by tag Priority" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove tag Priority" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Remove tag?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove tag" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("checkbox", { name: "Filter by tag Priority" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      await screen.findByRole("article", { name: "Market team" }),
    ).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("remove_tag", { tagId: tag.id });
  });

  it("retranslates identity refresh failures when the UI locale changes", async () => {
    const account: TestSocialAccount = {
      id: "6a83bb78-8146-47e8-8b92-9a312784b682",
      profileId: profileA.id,
      platform: "facebook",
      externalId: "page-314",
      health: "verified",
      verifiedAt: "2026-12-01T00:00:00.000Z",
      checkedAt: "2026-12-01T00:00:00.000Z",
    };
    let identityListCalls = 0;
    mockApi({
      profiles: [profileA],
      socialAccounts: [account],
      operations: {
        list_social_identities: () => {
          identityListCalls += 1;
          if (identityListCalls > 1) throw { code: "organization_data_unavailable" };
          return [];
        },
        create_social_identity: () => ({
          id: "identity-1",
          accountId: account.id,
          platform: "facebook",
          kind: "page",
          externalId: "page-314",
          displayName: "Studio Page",
        }),
      },
    });
    await renderWithLocale(<ProfilesPage />, "vi");

    fireEvent.click(await screen.findByRole("button", { name: "Thêm danh tính cho page-314" }));
    fireEvent.change(screen.getByLabelText("Tên hiển thị"), { target: { value: "Studio Page" } });
    fireEvent.change(screen.getByLabelText("ID hoặc tên danh tính"), { target: { value: "page-314" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu danh tính" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Đã lưu Danh tính nhưng không thể làm mới danh sách.");
    await i18n.changeLanguage("en");
    expect(await screen.findByRole("alert")).toHaveTextContent("Identity was saved, but its list could not be refreshed.");
  });
});
