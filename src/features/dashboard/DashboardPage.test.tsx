import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import DashboardPage from "./DashboardPage";
import { renderWithLocale } from "@/test/i18n-test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

const workspace = {
  id: "workspace-1",
  name: "Social workspace",
  timezone: "Asia/Ho_Chi_Minh",
  contentLanguage: "vi" as const,
};

const profiles = [
  { id: "profile-1", name: "Brand profile", status: "active" as const, archivedAt: null },
  { id: "profile-2", name: "Sales profile", status: "active" as const, archivedAt: null },
  { id: "profile-3", name: "Archived profile", status: "archived" as const, archivedAt: "2026-12-01T00:00:00.000Z" },
];

const activity = {
  id: "activity-1",
  recordKind: "activity" as const,
  eventType: "run_finished",
  workspaceId: workspace.id,
  profileId: profiles[0].id,
  profileName: profiles[0].name,
  batchId: "batch-1",
  batchName: "Private batch label should not appear",
  jobId: "job-1",
  jobRunId: "run-1",
  fromState: "running",
  toState: "succeeded",
  errorCode: null,
  occurredAt: "2026-12-13T09:00:00.000Z",
  durationMs: 1200,
};

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command) => {
    if (command === "get_selected_workspace") return workspace as never;
    if (command === "list_profiles") return profiles as never;
    if (command === "list_activity_events") return [activity] as never;
    return undefined as never;
  });
});

describe("DashboardPage", () => {
  it("shows selected local workspace data and bounded recent activity", async () => {
    render(<DashboardPage />);

    expect(await screen.findByRole("heading", { name: "Workspace overview" })).toBeInTheDocument();
    expect(screen.getByText("Social workspace")).toBeInTheDocument();
    const profileRegion = screen.getByRole("region", { name: "Active browser profiles" });
    expect(within(profileRegion).getByText("2")).toBeInTheDocument();
    expect(screen.getByText("Run finished")).toBeInTheDocument();
    expect(screen.getByText("Brand profile")).toBeInTheDocument();
    expect(screen.queryByText(activity.batchName)).not.toBeInTheDocument();

    expect(invokeMock).toHaveBeenCalledWith("list_profiles", { archived: false });
    expect(invokeMock).toHaveBeenCalledWith("list_activity_events", {
      workspaceId: workspace.id,
      limit: 5,
    });
    expect(invokeMock.mock.calls.every(([command]) =>
      ["get_selected_workspace", "list_profiles", "list_activity_events"].includes(command),
    )).toBe(true);

    const shortcuts = screen.getByRole("navigation", { name: "Workspace shortcuts" });
    expect(within(shortcuts).getByRole("link", { name: "Open accounts" })).toHaveAttribute("href", "#/profiles");
    expect(within(shortcuts).getByRole("link", { name: "Automation" })).toHaveAttribute("href", "#/automation");
    expect(within(shortcuts).getByRole("link", { name: "Job queue" })).toHaveAttribute("href", "#/jobs");
    expect(within(shortcuts).getByRole("link", { name: "Approvals" })).toHaveAttribute("href", "#/approvals");
    expect(screen.getByRole("link", { name: /View all/ })).toHaveAttribute("href", "#/activity");
  });

  it("does not query profile or activity rows when no workspace is selected", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return null as never;
      return undefined as never;
    });
    render(<DashboardPage />);

    expect(await screen.findByText("Select a workspace to see its local overview.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open workspace settings" })).toHaveAttribute("href", "#/settings");
    await waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(1));
    expect(invokeMock).not.toHaveBeenCalledWith("list_profiles", expect.anything());
    expect(invokeMock).not.toHaveBeenCalledWith("list_activity_events", expect.anything());
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });

  it("distinguishes empty local data from unavailable data", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return workspace as never;
      if (command === "list_profiles" || command === "list_activity_events") return [] as never;
      return undefined as never;
    });
    render(<DashboardPage />);

    const profileRegion = await screen.findByRole("region", { name: "Active browser profiles" });
    expect(within(profileRegion).getByText("0")).toBeInTheDocument();
    expect(screen.getByText("No activity recorded yet.")).toBeInTheDocument();
  });

  it("shows an unavailable state instead of a false zero when a query fails", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return workspace as never;
      if (command === "list_profiles") throw new Error("database details must stay private");
      if (command === "list_activity_events") return [activity] as never;
      return undefined as never;
    });
    render(<DashboardPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Workspace data is unavailable.");
    expect(screen.queryByRole("region", { name: "Active browser profiles" })).not.toBeInTheDocument();
    expect(screen.queryByText("database details must stay private")).not.toBeInTheDocument();
  });

  it("keeps a loading state during retry instead of showing no workspace", async () => {
    let resolveProfiles: ((value: typeof profiles) => void) | undefined;
    let profileRequestCount = 0;
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return workspace as never;
      if (command === "list_profiles") {
        profileRequestCount += 1;
        if (profileRequestCount === 1) throw new Error("temporary read error");
        return await new Promise<typeof profiles>((resolve) => {
          resolveProfiles = resolve;
        }) as never;
      }
      if (command === "list_activity_events") return [] as never;
      return undefined as never;
    });
    render(<DashboardPage />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(screen.getByText("Loading workspace overview…")).toBeInTheDocument();
    expect(screen.queryByText("Select a workspace to see its local overview.")).not.toBeInTheDocument();
    await waitFor(() => expect(resolveProfiles).toBeTypeOf("function"));
    resolveProfiles?.(profiles);
    expect(await screen.findByText("Social workspace")).toBeInTheDocument();
  });

  it("localizes the overview in Vietnamese while preserving workspace and profile data", async () => {
    await renderWithLocale(<DashboardPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Tổng quan không gian làm việc" })).toBeInTheDocument();
    expect(screen.getByText("Social workspace")).toBeInTheDocument();
    expect(screen.getByText("Lưu trên thiết bị này")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Lối tắt không gian làm việc" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Mở tài khoản" })).toHaveAttribute("href", "#/profiles");
    expect(screen.getByRole("link", { name: "Tự động hóa" })).toHaveAttribute("href", "#/automation");
    expect(screen.getByRole("link", { name: "Hàng đợi công việc" })).toHaveAttribute("href", "#/jobs");
    expect(screen.getByRole("link", { name: "Phê duyệt" })).toHaveAttribute("href", "#/approvals");

    const profileRegion = screen.getByRole("region", { name: "Hồ sơ trình duyệt đang hoạt động" });
    expect(within(profileRegion).getByText("2")).toBeInTheDocument();
    expect(within(profileRegion).getByText("2 hồ sơ đang hoạt động trong không gian này")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Hoạt động gần đây" })).toBeInTheDocument();
    expect(screen.getByText("Hoàn tất lượt chạy")).toBeInTheDocument();
    expect(screen.getByText("Brand profile")).toBeInTheDocument();
    expect(screen.getByText("Thành công")).toBeInTheDocument();
    const occurredAt = screen.getByText((_content, element) => element?.tagName.toLowerCase() === "time");
    expect(occurredAt).toHaveAttribute("dateTime", activity.occurredAt);
    expect(occurredAt).not.toHaveTextContent(activity.occurredAt);
    expect(screen.queryByText(activity.batchName)).not.toBeInTheDocument();
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      "get_selected_workspace", "list_profiles", "list_activity_events",
    ]);
  });

  it("localizes the no-workspace and loading states", async () => {
    let resolveWorkspace: ((value: typeof workspace | null) => void) | undefined;
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") {
        return await new Promise<typeof workspace | null>((resolve) => { resolveWorkspace = resolve; }) as never;
      }
      if (command === "list_profiles") return profiles as never;
      if (command === "list_activity_events") return [] as never;
      return undefined as never;
    });
    await renderWithLocale(<DashboardPage />, "vi");

    expect(screen.getByRole("status")).toHaveTextContent("Đang tải tổng quan không gian làm việc…");
    resolveWorkspace?.(null);
    expect(await screen.findByText("Chọn không gian làm việc")).toBeInTheDocument();
    expect(screen.getByText("Chọn một không gian làm việc để xem tổng quan cục bộ.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Mở cài đặt không gian làm việc" })).toHaveAttribute("href", "#/settings");
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).not.toHaveBeenCalledWith("list_profiles", expect.anything());
    expect(invokeMock).not.toHaveBeenCalledWith("list_activity_events", expect.anything());
  });
});
