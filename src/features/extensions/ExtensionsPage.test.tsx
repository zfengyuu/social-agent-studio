import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import ExtensionsPage from "./ExtensionsPage";
import { renderWithLocale } from "@/test/i18n-test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const workspace = {
  id: "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
  name: "Workspace A",
  timezone: "Asia/Ho_Chi_Minh",
  contentLanguage: "vi",
};
const profile = {
  id: "06fd34be-af58-4a93-9288-01fb25b39b9a",
  name: "Market profile",
  status: "active" as const,
  archivedAt: null,
};
const extension = {
  id: "95c0ef58-1a7a-41d9-88f9-a52574d25d0c",
  name: "Local review helper",
  version: "1.2.0",
  description: "Reads selected page content to support a local review.",
  contentHash: "a".repeat(64),
  permissions: ["storage", "activeTab"],
  optionalPermissions: ["scripting"],
  hostPermissions: ["https://example.com/*"],
  optionalHostPermissions: ["https://*.example.org/*"],
  contentScriptMatches: ["https://example.com/*"],
  externallyConnectableMatches: ["https://studio.example/*"],
  approvedAt: null as string | null,
};

type ApiOptions = {
  selectedWorkspace?: typeof workspace | null;
  profiles?: typeof profile[];
  extensions?: typeof extension[];
  assignments?: string[];
  operations?: Record<string, (args: unknown) => unknown>;
};

function mockApi(options: ApiOptions = {}) {
  invokeMock.mockImplementation(async (command, args) => {
    const operation = options.operations?.[command];
    if (operation) return operation(args) as never;
    if (command === "get_selected_workspace")
      return (options.selectedWorkspace === undefined
        ? workspace
        : options.selectedWorkspace) as never;
    if (command === "list_profiles") return (options.profiles ?? [profile]) as never;
    if (command === "list_extensions") return (options.extensions ?? [extension]) as never;
    if (command === "get_profile_extension_assignments")
      return (options.assignments ?? []) as never;
    throw new Error(`Unexpected command ${String(command)}`);
  });
}

describe("ExtensionsPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("loads workspace extensions and shows permission and runtime trust boundaries", async () => {
    mockApi();
    render(<ExtensionsPage />);

    expect(
      await screen.findByRole("heading", { name: "Extension library" }),
    ).toBeInTheDocument();
    expect(screen.getByText(extension.name)).toBeInTheDocument();
    expect(screen.getByText("activeTab")).toBeInTheDocument();
    expect(screen.getByText("scripting")).toBeInTheDocument();
    expect(screen.getAllByText("https://example.com/*")).toHaveLength(2);
    expect(screen.getByText("https://*.example.org/*")).toBeInTheDocument();
    expect(screen.getByText("https://studio.example/*")).toBeInTheDocument();
    expect(
      screen.getByText(/Extensions can access browser session and site data/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/bundled Playwright Chromium/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\/Users\//)).not.toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_extensions", {
      workspaceId: workspace.id,
    });
  });

  it("localizes security guidance while leaving imported metadata and permissions unchanged", async () => {
    mockApi();
    await renderWithLocale(<ExtensionsPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Thư viện tiện ích mở rộng" })).toBeInTheDocument();
    expect(screen.getByText("Local review helper")).toBeInTheDocument();
    expect(screen.getByText("activeTab")).toBeInTheDocument();
    expect(screen.getAllByText("https://example.com/*")).toHaveLength(2);
    expect(screen.getByText("Xem xét tiện ích trước khi tin cậy chúng.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Xem xét và phê duyệt Local review helper" })).toBeInTheDocument();
  });

  it("does not query workspace extension data when no workspace is selected", async () => {
    mockApi({ selectedWorkspace: null });
    render(<ExtensionsPage />);

    expect(await screen.findByText("Select a workspace to manage extensions."))
      .toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("list_extensions", expect.anything());
    expect(
      screen.queryByRole("button", { name: "Import unpacked extension" }),
    ).not.toBeInTheDocument();
  });

  it("requires explicit acknowledgement before approving a content hash", async () => {
    const approved = { ...extension, approvedAt: "2026-12-09T12:00:00.000Z" };
    mockApi({
      operations: {
        approve_extension: (args) => {
          expect(args).toEqual({
            workspaceId: workspace.id,
            extensionId: extension.id,
            contentHash: extension.contentHash,
          });
          return approved;
        },
        list_extensions: (() => {
          let count = 0;
          return () => (count++ === 0 ? [extension] : [approved]);
        })(),
      },
    });
    render(<ExtensionsPage />);

    fireEvent.click(
      await screen.findByRole("button", {
        name: `Review and approve ${extension.name}`,
      }),
    );
    const dialog = await screen.findByRole("dialog");
    const approve = within(dialog).getByRole("button", { name: "Approve extension" });
    expect(approve).toBeDisabled();
    fireEvent.click(
      within(dialog).getByRole("checkbox", {
        name: /I reviewed the declared permissions/,
      }),
    );
    expect(approve).toBeEnabled();
    fireEvent.click(approve);

    expect(await screen.findByText("Approved for this workspace"))
      .toBeInTheDocument();
  });

  it("blocks assignment until approval and sends only approved extension IDs", async () => {
    const approved = { ...extension, approvedAt: "2026-12-09T12:00:00.000Z" };
    mockApi({
      extensions: [approved],
      operations: {
        set_profile_extension_assignments: (args) => {
          expect(args).toEqual({
            workspaceId: workspace.id,
            profileId: profile.id,
            extensionIds: [extension.id],
          });
          return [extension.id];
        },
        list_extensions: () => [approved],
      },
    });
    render(<ExtensionsPage />);

    const assignment = await screen.findByRole("checkbox", {
      name: `Enable ${extension.name} for ${profile.name}`,
    });
    expect(assignment).toBeEnabled();
    fireEvent.click(assignment);

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("set_profile_extension_assignments", {
        workspaceId: workspace.id,
        profileId: profile.id,
        extensionIds: [extension.id],
      });
    });
    expect(await screen.findByText("Assigned to Market profile."))
      .toBeInTheDocument();
  });

  it("keeps assignment controls closed when assignment state fails to load and retries safely", async () => {
    const approved = { ...extension, approvedAt: "2026-12-09T12:00:00.000Z" };
    let attempts = 0;
    mockApi({
      extensions: [approved],
      operations: {
        get_profile_extension_assignments: () => {
          attempts += 1;
          if (attempts === 1) throw new Error("assignment fixture unavailable");
          return [extension.id];
        },
      },
    });
    render(<ExtensionsPage />);

    const assignment = await screen.findByRole("checkbox", {
      name: `Enable ${extension.name} for ${profile.name}`,
    });
    await screen.findByRole("alert");

    expect(assignment).toBeDisabled();
    expect(
      invokeMock,
    ).not.toHaveBeenCalledWith("set_profile_extension_assignments", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Retry assignments" }));
    await waitFor(() => expect(assignment).toBeChecked());
    expect(attempts).toBe(2);
  });

  it("disables assignment for an extension that has not been approved", async () => {
    mockApi();
    render(<ExtensionsPage />);

    const assignment = await screen.findByRole("checkbox", {
      name: `Enable ${extension.name} for ${profile.name}`,
    });
    expect(assignment).toBeDisabled();
    fireEvent.click(assignment);

    expect(invokeMock).not.toHaveBeenCalledWith(
      "set_profile_extension_assignments",
      expect.anything(),
    );
  });

  it("keeps import cancellation quiet and does not expose local paths", async () => {
    mockApi({
      operations: { import_extension: () => null },
    });
    render(<ExtensionsPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Import unpacked extension" }),
    );

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("import_extension", {
        workspaceId: workspace.id,
      });
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/\/Users\//)).not.toBeInTheDocument();
  });

  it("imports locally and leaves approval pending for the user", async () => {
    const imported = { ...extension, name: "Imported helper" };
    let listCalls = 0;
    mockApi({
      operations: {
        import_extension: (args) => {
          expect(args).toEqual({ workspaceId: workspace.id });
          return imported;
        },
        list_extensions: () => (listCalls++ === 0 ? [] : [imported]),
      },
    });
    render(<ExtensionsPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Import unpacked extension" }),
    );

    expect(await screen.findByText("Imported helper")).toBeInTheDocument();
    expect(screen.getByText("Approval required")).toBeInTheDocument();
    expect(
      await screen.findByRole("status"),
    ).toHaveTextContent("Imported helper imported. Review its permissions before approval.");
  });

  it("requires removal confirmation and sanitizes backend failures", async () => {
    mockApi({
      operations: {
        remove_extension: () => {
          throw {
            code: "extension_profile_busy",
            message: "/Users/private/extension path and cookie data",
          };
        },
      },
    });
    render(<ExtensionsPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: `Remove ${extension.name}` }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove extension" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Close the browser profile before changing extension assignments or removing this extension.",
    );
    expect(screen.queryByText(/\/Users\/private/)).not.toBeInTheDocument();
  });
});
