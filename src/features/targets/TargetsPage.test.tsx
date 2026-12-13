import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TargetsPage from "./TargetsPage";
import { renderWithLocale } from "@/test/i18n-test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const workspaceId = "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f";
const pageIdentity = {
  id: "12345678-aaaa-4aaa-8aaa-1234567890ab",
  accountId: "12345678-bbbb-4bbb-8bbb-1234567890ab",
  platform: "facebook",
  kind: "page",
  externalId: "page-001",
  displayName: "Studio Page",
};
const personalIdentity = {
  ...pageIdentity,
  id: "12345678-cccc-4ccc-8ccc-1234567890ab",
  kind: "personal",
  externalId: "person-001",
  displayName: "Studio Profile",
};

function target(overrides: Record<string, unknown> = {}) {
  return {
    mappingId: "12345678-dddd-4ddd-8ddd-1234567890ab",
    identityId: personalIdentity.id,
    identityName: personalIdentity.displayName,
    identityExternalId: personalIdentity.externalId,
    targetId: "12345678-eeee-4eee-8eee-1234567890ab",
    kind: "group",
    canonicalUrl: "https://www.facebook.com/groups/group-001",
    externalId: "group-001",
    pageUrlConfirmedAt: null,
    linkPermissionConfirmedAt: null,
    accessState: "unverified",
    postingPermission: "unknown",
    reviewSource: null,
    reviewedAt: null,
    membershipState: "pending",
    membershipSource: null,
    membershipCheckedAt: null,
    relevanceNote: "Discuss product fit before posting.",
    readReady: false,
    postingReady: false,
    ...overrides,
  };
}

function setup(options: {
  workspace?: { id: string } | null;
  identities?: typeof pageIdentity[];
  targets?: ReturnType<typeof target>[];
} = {}) {
  const identities = options.identities ?? [pageIdentity, personalIdentity];
  let targets = options.targets ?? [];
  invokeMock.mockImplementation(async (command, args) => {
    if (command === undefined) return undefined as never;
    const payload = args as unknown as Record<string, unknown> | undefined;
    switch (command) {
      case "get_selected_workspace":
        return (options.workspace === undefined ? { id: workspaceId } : options.workspace) as never;
      case "list_social_identities":
        return identities as never;
      case "list_facebook_targets":
        return targets as never;
      case "create_facebook_target": {
        const created = target({
          mappingId: "12345678-ffff-4fff-8fff-1234567890ab",
          identityId: String(payload?.identityId),
          identityName: identities.find((identity) => identity.id === payload?.identityId)?.displayName,
          kind: payload?.kind,
          canonicalUrl: payload?.targetUrl,
          externalId: payload?.externalId ?? null,
          pageUrlConfirmedAt: payload?.confirmPageUrl ? "2026-12-12T12:00:00.000Z" : null,
          membershipState: payload?.kind === "group" ? "pending" : null,
          relevanceNote: payload?.relevanceNote ?? null,
        });
        targets = [...targets, created];
        return created as never;
      }
      case "record_facebook_target_review": {
        const reviewed = target({
          ...targets[0],
          accessState: payload?.accessState,
          postingPermission: payload?.postingPermission,
          reviewSource: "user_confirmation",
          reviewedAt: "2026-12-12T12:00:00.000Z",
        });
        targets = [reviewed];
        return reviewed as never;
      }
      case "record_facebook_group_membership": {
        const updated = target({
          ...targets[0],
          membershipState: payload?.membershipState,
          membershipSource: payload?.membershipState === "pending" ? null : "user_confirmation",
          membershipCheckedAt: payload?.membershipState === "pending" ? null : "2026-12-12T12:00:00.000Z",
          relevanceNote: payload?.relevanceNote ?? null,
        });
        targets = [updated];
        return updated as never;
      }
      case "confirm_facebook_page_url": {
        const confirmed = target({
          ...targets.find((item) => item.mappingId === payload?.mappingId),
          pageUrlConfirmedAt: "2026-12-12T12:00:00.000Z",
        });
        targets = targets.map((item) => item.mappingId === payload?.mappingId ? confirmed : item);
        return confirmed as never;
      }
      case "set_identity_target_permission":
        return { id: targets[0]?.mappingId, permissionState: "user_confirmed" } as never;
      default:
        throw new Error(`Unexpected command: ${String(command)}`);
    }
  });
}

describe("TargetsPage", () => {
  beforeEach(() => invokeMock.mockReset());

  it("shows an empty state for the selected workspace without external activity", async () => {
    setup();
    render(<TargetsPage />);

    expect(await screen.findByRole("heading", { name: "Facebook targets" })).toBeInTheDocument();
    expect(await screen.findByText(/No Facebook Pages or groups are in this workspace yet/i)).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_facebook_targets");
    expect(invokeMock.mock.calls.some(([command]) => String(command).includes("publish") || String(command).includes("fetch"))).toBe(false);
  });

  it("localizes manual target safeguards and keeps Facebook URLs as data", async () => {
    const existing = target({
      kind: "page", canonicalUrl: "https://www.facebook.com/studio-page", externalId: "page-001",
      identityId: pageIdentity.id, identityName: pageIdentity.displayName,
      pageUrlConfirmedAt: null, accessState: "public",
      postingPermission: "unknown", reviewSource: "user_confirmation", reviewedAt: "2026-12-12T12:00:00.000Z",
    });
    setup({ identities: [pageIdentity], targets: [existing] });
    await renderWithLocale(<TargetsPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Đối tượng Facebook" })).toBeInTheDocument();
    expect(screen.getByText(/chưa được Meta xác minh/i)).toBeInTheDocument();
    expect(await screen.findByText(existing.canonicalUrl)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Studio Page/ })).toBeInTheDocument();
    expect(screen.getByText("1 đối tượng")).toBeInTheDocument();
    expect(screen.getByRole("combobox", {
      name: `Trạng thái truy cập của Studio Page tại ${existing.canonicalUrl}`,
    })).toBeInTheDocument();
    expect(screen.getByLabelText(/Tôi đã tự xác nhận URL này thuộc ID Trang/)).not.toBeChecked();
    expect(screen.getByRole("button", { name: /Xác nhận URL Trang cho/ })).toBeDisabled();
    expect(invokeMock).not.toHaveBeenCalledWith(expect.stringContaining("read_facebook"), expect.anything());
  });

  it("exposes the reader only for a matching, locally read-ready Page target", async () => {
    const pageTarget = target({
      identityId: pageIdentity.id,
      identityName: pageIdentity.displayName,
      identityExternalId: "123456789",
      kind: "page",
      canonicalUrl: "https://www.facebook.com/studio-page",
      externalId: "123456789",
      pageUrlConfirmedAt: "2026-12-12T12:00:00.000Z",
      linkPermissionConfirmedAt: "2026-12-12T12:01:00.000Z",
      accessState: "authorized",
      readReady: true,
    });
    setup({ targets: [pageTarget] });
    render(<TargetsPage />);

    expect(await screen.findByRole("heading", { name: "Read Page posts and comments" })).toBeInTheDocument();
    expect(screen.getByLabelText("Facebook Page access token")).toHaveAttribute("type", "password");
    expect(invokeMock.mock.calls.some(([command]) => String(command).startsWith("read_facebook_"))).toBe(false);
  });

  it("creates a local group target with pending membership and the supplied relevance note", async () => {
    setup();
    render(<TargetsPage />);
    await screen.findByRole("heading", { name: "Facebook targets" });

    fireEvent.change(screen.getByLabelText("Target type"), { target: { value: "group" } });
    await screen.findByRole("option", { name: "Studio Profile · Personal" });
    fireEvent.change(screen.getByLabelText("Facebook identity"), { target: { value: personalIdentity.id } });
    fireEvent.change(screen.getByLabelText("Facebook URL"), {
      target: { value: "https://www.facebook.com/groups/group-001" },
    });
    fireEvent.change(screen.getByLabelText("Group relevance note"), {
      target: { value: "Discuss product fit before posting." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save target" }));

    expect(await screen.findByText("Pending membership" )).toBeInTheDocument();
    expect(screen.getByText("Discuss product fit before posting.")).toBeInTheDocument();
    expect(screen.getByText(/Not ready for posting/i)).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("create_facebook_target", {
      identityId: personalIdentity.id,
      kind: "group",
      targetUrl: "https://www.facebook.com/groups/group-001",
      externalId: null,
      confirmPageUrl: false,
      relevanceNote: "Discuss product fit before posting.",
    });
  });

  it("does not offer pending as a manually confirmed membership result", async () => {
    setup({ targets: [target()] });
    render(<TargetsPage />);

    await screen.findByText("Pending membership");
    expect(screen.queryByRole("option", { name: "Pending" })).not.toBeInTheDocument();
  });

  it("blocks a Page ID mismatch and records explicit URL-to-Page confirmation", async () => {
    setup();
    render(<TargetsPage />);
    await screen.findByRole("option", { name: "Studio Page · Page" });

    fireEvent.change(screen.getByLabelText("Facebook URL"), {
      target: { value: "https://www.facebook.com/page-001" },
    });
    fireEvent.change(screen.getByLabelText("Page target ID"), { target: { value: "page-999" } });
    fireEvent.click(screen.getByLabelText(/I manually confirmed this URL belongs to that Page ID/));
    expect(screen.getByRole("button", { name: "Save target" })).toBeDisabled();
    expect(invokeMock).not.toHaveBeenCalledWith("create_facebook_target", expect.anything());

    fireEvent.change(screen.getByLabelText("Facebook URL"), {
      target: { value: "https://www.facebook.com/another-page" },
    });
    expect(screen.getByRole("button", { name: "Save target" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Facebook URL"), {
      target: { value: "https://www.facebook.com/page-001" },
    });
    fireEvent.change(screen.getByLabelText("Page target ID"), { target: { value: "page-001" } });
    expect(screen.getByRole("button", { name: "Save target" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I manually confirmed this URL belongs to that Page ID/));
    fireEvent.click(screen.getByRole("button", { name: "Save target" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("create_facebook_target", {
      identityId: pageIdentity.id,
      kind: "page",
      targetUrl: "https://www.facebook.com/page-001",
      externalId: "page-001",
      confirmPageUrl: true,
      relevanceNote: null,
    }));
  });

  it("lets an existing Page link be manually reconciled without recreating its relationship", async () => {
    const existing = target({
      kind: "page",
      identityId: pageIdentity.id,
      identityName: pageIdentity.displayName,
      identityExternalId: pageIdentity.externalId,
      canonicalUrl: "https://www.facebook.com/page-001",
      externalId: "page-001",
      membershipState: null,
    });
    setup({ targets: [existing] });
    render(<TargetsPage />);

    const confirm = await screen.findByRole("button", {
      name: "Confirm Page URL for https://www.facebook.com/page-001",
    });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I manually confirmed that https:\/\/www.facebook.com\/page-001 belongs to Page ID page-001/));
    fireEvent.click(confirm);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("confirm_facebook_page_url", {
      mappingId: existing.mappingId,
      confirmManualCheck: true,
    }));
  });

  it("requires explicit manual confirmation before saving access and membership states", async () => {
    setup({ targets: [target()] });
    render(<TargetsPage />);
    await screen.findByRole("heading", { name: "Facebook targets" });
    await screen.findByText("Pending membership");

    fireEvent.change(screen.getByLabelText("Access status for Studio Profile at https://www.facebook.com/groups/group-001"), {
      target: { value: "authorized" },
    });
    fireEvent.change(screen.getByLabelText("Posting permission for Studio Profile at https://www.facebook.com/groups/group-001"), {
      target: { value: "allowed" },
    });
    const reviewButton = screen.getByRole("button", {
      name: "Save manual review for https://www.facebook.com/groups/group-001",
    });
    expect(reviewButton).toBeDisabled();
    const reviewConfirmation = screen.getByLabelText(/I checked access and posting permissions manually in Facebook for/);
    fireEvent.click(reviewConfirmation);
    fireEvent.change(screen.getByLabelText("Posting permission for Studio Profile at https://www.facebook.com/groups/group-001"), {
      target: { value: "restricted" },
    });
    expect(reviewButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Posting permission for Studio Profile at https://www.facebook.com/groups/group-001"), {
      target: { value: "allowed" },
    });
    fireEvent.click(reviewConfirmation);
    expect(reviewButton).toBeEnabled();
    fireEvent.click(reviewButton);

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("record_facebook_target_review", {
      mappingId: target().mappingId,
      accessState: "authorized",
      postingPermission: "allowed",
      confirmManualCheck: true,
    }));
    expect(await screen.findByText(/User-confirmed manually/i)).toBeInTheDocument();

    const membershipButton = screen.getByRole("button", {
      name: "Save membership check for https://www.facebook.com/groups/group-001",
    });
    expect(membershipButton).toBeDisabled();
    const membershipConfirmation = screen.getByLabelText(/I checked group membership manually in Facebook for/);
    fireEvent.click(membershipConfirmation);
    fireEvent.change(screen.getByLabelText("Membership status for Studio Profile at https://www.facebook.com/groups/group-001"), {
      target: { value: "joined" },
    });
    expect(membershipButton).toBeDisabled();
    fireEvent.click(membershipConfirmation);
    fireEvent.click(membershipButton);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("record_facebook_group_membership", {
      mappingId: target().mappingId,
      membershipState: "joined",
      relevanceNote: "Discuss product fit before posting.",
      confirmManualCheck: true,
    }));
  });

  it("gives each of two group cards distinct accessible control names", async () => {
    const secondUrl = "https://www.facebook.com/groups/group-002";
    setup({ targets: [target(), target({
      mappingId: "12345678-ffff-4fff-8fff-1234567890ab",
      canonicalUrl: secondUrl,
    })] });
    render(<TargetsPage />);

    expect(await screen.findByRole("button", {
      name: "Save manual review for https://www.facebook.com/groups/group-001",
    })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Save manual review for ${secondUrl}` })).toBeInTheDocument();
    expect(screen.getByLabelText(`Membership status for Studio Profile at ${secondUrl}`)).toBeInTheDocument();
    expect(screen.getByLabelText(`I checked group membership manually in Facebook for ${secondUrl}`)).toBeInTheDocument();
  });

  it("requires a workspace and never requests target data when none is selected", async () => {
    setup({ workspace: null });
    render(<TargetsPage />);

    expect(await screen.findByText("Select a workspace before managing Facebook targets.")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("list_social_identities");
    expect(invokeMock).not.toHaveBeenCalledWith("list_facebook_targets");
  });
});
