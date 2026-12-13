import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import ActionApprovalsPage from "./ActionApprovalsPage";
import { renderWithLocale } from "@/test/i18n-test-utils";
import i18n from "@/i18n";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const workspace = {
  id: "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
  name: "Workspace A",
  timezone: "Asia/Ho_Chi_Minh",
  contentLanguage: "vi" as const,
};
const profile = {
  id: "06fd34be-af58-4a93-9288-01fb25b39b9a",
  name: "Social profile",
  status: "active" as const,
  archivedAt: null,
};
const identity = {
  id: "3b00ab85-6803-4fa2-a091-cdb84773ec2c",
  accountId: "0b4c6cbf-0173-4f73-8db3-362c763ab5e3",
  platform: "facebook",
  kind: "page" as const,
  externalId: "page-123",
  displayName: "Studio Page",
};
const account = {
  id: identity.accountId,
  profileId: "06fd34be-af58-4a93-9288-01fb25b39b9a",
  platform: "facebook",
  externalId: "brand-account",
  health: "verified" as const,
  verifiedAt: "2026-12-11T09:00:00.000Z",
  checkedAt: "2026-12-11T09:00:00.000Z",
};
const link = {
  id: "ef274b64-780b-413f-9628-b86f79467d2e",
  identityId: identity.id,
  targetId: "26ee7fc1-e85e-44ef-95da-94b2e4fc829c",
  platform: "facebook",
  kind: "page" as const,
  canonicalUrl: "https://www.facebook.com/studio-page",
  externalId: "target-123",
  permissionState: "user_confirmed" as const,
  permissionSource: "user_confirmation" as const,
  permissionConfirmedAt: "2026-12-11T09:00:00.000Z",
};
const approval = {
  id: "f4a99b1c-981b-4d2a-9053-e94e56a719a4",
  identityId: identity.id,
  targetId: link.targetId,
  actorName: identity.displayName,
  actorExternalId: identity.externalId,
  platform: identity.platform,
  targetUrl: link.canonicalUrl,
  action: "publish_post" as const,
  payloadVersion: 1,
  payloadJson: '{"text":"Reviewed post text"}',
  payloadHash: "a".repeat(64),
  state: "pending" as const,
  createdAt: "2026-12-11T09:00:00.000Z",
  expiresAt: "2999-12-31T23:59:59.000Z",
  decidedAt: null,
  consumedAt: null,
};

type ApiOptions = {
  approvals?: typeof approval[];
  operations?: Record<string, (args: unknown) => unknown>;
};

function mockApi(options: ApiOptions = {}) {
  invokeMock.mockImplementation(async (command, args) => {
    if (!command) return undefined as never;
    const operation = options.operations?.[command];
    if (operation) return operation(args) as never;
    if (command === "get_selected_workspace") return workspace as never;
    if (command === "list_profiles") return [profile] as never;
    if (command === "list_social_identities") return [identity] as never;
    if (command === "list_social_accounts") return [account] as never;
    if (command === "list_identity_targets") return [link] as never;
    if (command === "list_action_approvals") return (options.approvals ?? []) as never;
    if (command === "create_action_approval") return approval as never;
    if (command === "approve_action_approval") return { ...approval, state: "approved" } as never;
    if (command === "reject_action_approval") return { ...approval, state: "rejected" } as never;
    throw new Error(`Unexpected command ${String(command)}`);
  });
}

describe("ActionApprovalsPage", () => {
  beforeEach(() => invokeMock.mockReset());

  it("loads selected-workspace identities and an empty approval inbox", async () => {
    mockApi();
    render(<ActionApprovalsPage />);

    expect(await screen.findByRole("heading", { name: "Action approvals" })).toBeInTheDocument();
    expect(screen.getByText("No approval requests yet.")).toBeInTheDocument();
    expect(screen.getByText(/does not send, publish or reply/)).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_action_approvals", { workspaceId: workspace.id });
    expect(invokeMock).toHaveBeenCalledWith("list_social_identities");
    expect(invokeMock).toHaveBeenCalledWith("list_social_accounts");
    expect(invokeMock).toHaveBeenCalledWith("list_identity_targets");
  });

  it("localizes approval controls without changing the exact payload or actor data", async () => {
    mockApi({ approvals: [approval] });
    await renderWithLocale(<ActionApprovalsPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Phê duyệt hành động" })).toBeInTheDocument();
    expect(screen.getByText(/không thực thi hành động/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Yêu cầu phê duyệt" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Yêu cầu" })).toBeInTheDocument();
    expect(screen.getByText(approval.payloadJson)).toBeInTheDocument();
    expect(screen.getByText(approval.payloadHash)).toBeInTheDocument();
    expect(screen.getByText("Studio Page · page-123 · facebook")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Phê duyệt đúng thao tác" })).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith(expect.stringMatching(/execute|publish|reply/i), expect.anything());
  });

  it("shows a loading state and safe load errors", async () => {
    let rejectList: ((error: Error) => void) | undefined;
    invokeMock.mockImplementation((command) => {
      if (command === "get_selected_workspace") return Promise.resolve(workspace) as never;
      if (command === "list_profiles") return Promise.resolve([profile]) as never;
      if (command === "list_action_approvals")
        return new Promise((_, reject) => { rejectList = reject; }) as never;
      if (command === "list_social_identities") return Promise.resolve([identity]) as never;
      if (command === "list_social_accounts") return Promise.resolve([account]) as never;
      if (command === "list_identity_targets") return Promise.resolve([link]) as never;
      return Promise.resolve([]) as never;
    });
    render(<ActionApprovalsPage />);
    expect(screen.getByText("Loading action approvals…")).toBeInTheDocument();
    await waitFor(() => expect(rejectList).toBeTypeOf("function"));
    rejectList?.(new Error("private database details"));
    expect(await screen.findByText("Action approvals are unavailable.")).toBeInTheDocument();
    expect(screen.queryByText("private database details")).not.toBeInTheDocument();
  });

  it("creates an exact payload request with a bounded expiry", async () => {
    let createdArgs: unknown;
    const created = {
      ...approval,
      id: "1f6c4705-c95a-4284-9dc3-6e08a60c1a01",
      payloadJson: '{"text":"A reviewed post"}',
    };
    mockApi({ operations: {
      create_action_approval: (args) => { createdArgs = args; return created; },
    } });
    render(<ActionApprovalsPage />);
    await screen.findByRole("heading", { name: "Action approvals" });

    fireEvent.change(screen.getByLabelText("Exact payload JSON"), {
      target: { value: '{"text":"A reviewed post"}' },
    });
    fireEvent.change(screen.getByLabelText("Expires after"), { target: { value: "3600" } });
    fireEvent.click(screen.getByRole("button", { name: "Create approval request" }));

    expect(await screen.findByText("Approval request created. Nothing was sent.")).toBeInTheDocument();
    expect(createdArgs).toEqual({
      identityId: identity.id,
      targetId: link.targetId,
      action: "publish_post",
      payload: { text: "A reviewed post" },
      expiresInSeconds: 3600,
    });
    expect(screen.getByText(/A reviewed post/)).toBeInTheDocument();
  });

  it("counts Unicode scalar values like the Rust payload validator", async () => {
    let createdArgs: unknown;
    const text = "🧪".repeat(10_001);
    mockApi({ operations: {
      create_action_approval: (args) => { createdArgs = args; return approval; },
    } });
    render(<ActionApprovalsPage />);
    await screen.findByRole("heading", { name: "Action approvals" });

    fireEvent.change(screen.getByLabelText("Exact payload JSON"), {
      target: { value: JSON.stringify({ text }) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create approval request" }));

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("create_action_approval", expect.anything()));
    expect(createdArgs).toMatchObject({ action: "publish_post", payload: { text } });
  });

  it("rejects malformed or unsupported payloads before creating a request", async () => {
    mockApi();
    render(<ActionApprovalsPage />);
    await screen.findByRole("heading", { name: "Action approvals" });
    const payload = screen.getByLabelText("Exact payload JSON");

    fireEvent.change(payload, { target: { value: "not JSON" } });
    fireEvent.click(screen.getByRole("button", { name: "Create approval request" }));
    expect(await screen.findByText("Enter a valid JSON object for this action.")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("create_action_approval", expect.anything());

    fireEvent.change(payload, { target: { value: '{"text":"ok","extra":"not allowed"}' } });
    fireEvent.click(screen.getByRole("button", { name: "Create approval request" }));
    expect(await screen.findByText("The payload fields do not match the selected action.")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("create_action_approval", expect.anything());
  });

  it("shows the exact actor, target, payload and expiry for pending approvals", async () => {
    mockApi({ approvals: [approval] });
    render(<ActionApprovalsPage />);
    const card = await screen.findByRole("article", { name: `Publish post approval ${approval.id}` });
    expect(within(card).getByText(/Studio Page · page-123/)).toBeInTheDocument();
    expect(within(card).getByText(link.canonicalUrl)).toBeInTheDocument();
    expect(within(card).getByText('{"text":"Reviewed post text"}')).toBeInTheDocument();
    const expiry = within(card).getByText((_content, element) =>
      element?.tagName.toLowerCase() === "time"
      && element.getAttribute("dateTime") === approval.expiresAt,
    );
    expect(expiry).toBeInTheDocument();
    expect(expiry).not.toHaveTextContent(approval.expiresAt);
    expect(within(card).getByRole("button", { name: "Approve exact action" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Reject request" })).toBeInTheDocument();
  });

  it("approves or rejects a pending request without invoking an action executor", async () => {
    const calls: string[] = [];
    const rejectApproval = { ...approval, id: "f0b678ea-1a9f-4acb-bd24-2e7f5d0c1575" };
    mockApi({ approvals: [approval, rejectApproval], operations: {
      approve_action_approval: (args) => {
        calls.push(`approve:${(args as { approvalId: string }).approvalId}`);
        return { ...approval, state: "approved" };
      },
      reject_action_approval: (args) => {
        calls.push(`reject:${(args as { approvalId: string }).approvalId}`);
        return { ...rejectApproval, state: "rejected" };
      },
    } });
    render(<ActionApprovalsPage />);
    const approveCard = await screen.findByRole("article", { name: `Publish post approval ${approval.id}` });
    const rejectCard = screen.getByRole("article", { name: `Publish post approval ${rejectApproval.id}` });

    fireEvent.click(within(approveCard).getByRole("button", { name: "Approve exact action" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Approved · not executed");
    fireEvent.click(within(rejectCard).getByRole("button", { name: "Reject request" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Rejected · not executed");
    expect(calls).toEqual([`approve:${approval.id}`, `reject:${rejectApproval.id}`]);
    expect(invokeMock.mock.calls.map(([command]) => command)).not.toEqual(
      expect.arrayContaining(["publish_post", "reply_comment", "send_message", "run_workflow"]),
    );
  });

  it("retranslates a visible safe decision notice without changing the recorded approval", async () => {
    mockApi({ approvals: [approval], operations: {
      approve_action_approval: () => ({ ...approval, state: "approved" }),
    } });
    await renderWithLocale(<ActionApprovalsPage />, "en");
    const card = await screen.findByRole("article", { name: `Publish post approval ${approval.id}` });
    fireEvent.click(within(card).getByRole("button", { name: "Approve exact action" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Approved · not executed");

    await i18n.changeLanguage("vi");
    expect(await screen.findByRole("status")).toHaveTextContent("Đã phê duyệt · chưa thực thi");
    expect(invokeMock).toHaveBeenCalledWith("approve_action_approval", { approvalId: approval.id });
    expect(invokeMock).not.toHaveBeenCalledWith(expect.stringMatching(/publish|reply|execute|send/i), expect.anything());
  });

  it("marks expired requests and hides decision controls", async () => {
    mockApi({ approvals: [{ ...approval, expiresAt: "2000-01-01T00:00:00.000Z" }] });
    render(<ActionApprovalsPage />);

    expect(await screen.findByText("Expired")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve exact action" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject request" })).not.toBeInTheDocument();
  });
});
