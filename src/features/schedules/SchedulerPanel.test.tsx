import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import SchedulerPanel from "./SchedulerPanel";
import { renderWithLocale } from "@/test/i18n-test-utils";
import i18n from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";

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
  name: "Research profile",
  status: "active" as const,
  archivedAt: null,
};
type TestScheduleState = "scheduled" | "running" | "completed" | "failed" | "missed" | "cancelled";
const schedule: {
  id: string;
  profileId: string;
  name: string;
  timezone: string;
  localDateTime: string;
  scheduledForUtc: string;
  offsetSeconds: number;
  sourceCount: number;
  state: TestScheduleState;
  jobBatchId: string | null;
  missedReason: string | null;
  failureReason: string | null;
  createdAt: string;
} = {
  id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  profileId: profile.id,
  name: "Morning review",
  timezone: workspace.timezone,
  localDateTime: "2027-01-02T10:30",
  scheduledForUtc: "2027-01-02T03:30:00Z",
  offsetSeconds: 25200,
  sourceCount: 2,
  state: "scheduled" as const,
  jobBatchId: null,
  missedReason: null,
  failureReason: null,
  createdAt: "2026-12-11T01:00:00.000Z",
};

type ApiOptions = {
  profiles?: typeof profile[];
  schedules?: typeof schedule[];
  operations?: Record<string, (args: unknown) => unknown>;
};

function mockApi(options: ApiOptions = {}) {
  invokeMock.mockImplementation(async (command, args) => {
    const operation = options.operations?.[command];
    if (operation) return operation(args) as never;
    if (command === "get_selected_workspace") return workspace as never;
    if (command === "list_profiles") return (options.profiles ?? [profile]) as never;
    if (command === "list_schedules") return (options.schedules ?? []) as never;
    if (command === "preview_schedule_time") {
      const localDateTime = (args as { localDateTime: string }).localDateTime;
      return {
        timezone: workspace.timezone,
        localDateTime,
        scheduledForUtc: "2027-01-02T03:30:00Z",
        offsetSeconds: 25200,
      } as never;
    }
    if (command === "create_one_time_schedule") return schedule as never;
    if (command === "cancel_schedule") return { ...schedule, state: "cancelled" } as never;
    if (command === undefined) return undefined as never;
    throw new Error(`Unexpected command ${String(command)}`);
  });
}

describe("SchedulerPanel", () => {
  beforeEach(async () => {
    invokeMock.mockReset();
    await i18n.changeLanguage("en");
  });

  it("loads the selected workspace schedules and explains the worker and missed-run behavior", async () => {
    mockApi({ schedules: [schedule] });
    render(<SchedulerPanel workspace={workspace} />);

    expect(await screen.findByRole("heading", { name: "One-time schedules" })).toBeInTheDocument();
    expect(invokeMock.mock.calls).toEqual(expect.arrayContaining([
      ["list_profiles", { archived: false }],
      ["list_schedules", { workspaceId: workspace.id }],
    ]));
    expect(await screen.findByText("Morning review")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_schedules", { workspaceId: workspace.id });
    expect(invokeMock).toHaveBeenCalledWith("list_profiles", { archived: false });
    expect(screen.getByRole("note")).toHaveTextContent(/app is open with the worker active/);
    expect(screen.getByRole("note")).toHaveTextContent(/marked Missed and will not retry automatically/);
    expect(screen.queryByRole("button", { name: /run now/i })).not.toBeInTheDocument();
  });

  it("previews the workspace-local time and creates one explicit one-time schedule", async () => {
    mockApi();
    render(<SchedulerPanel workspace={workspace} />);

    fireEvent.change(await screen.findByRole("textbox", { name: "Schedule name" }), {
      target: { value: "Morning review" },
    });
    fireEvent.change(screen.getByLabelText("Local date and time"), {
      target: { value: "2027-01-02T10:30" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Source URLs" }), {
      target: { value: "https://www.facebook.com/groups/123\nhttps://www.youtube.com/watch?v=abc" },
    });

    const utcPreview = await waitFor(() => {
      const element = document.querySelector('time[aria-label="UTC time"]');
      expect(element).not.toBeNull();
      return element;
    });
    expect(utcPreview?.getAttribute("datetime")).toBe("2027-01-02T03:30:00.000Z");
    expect(utcPreview).toHaveTextContent(formatDateTime("2027-01-02T03:30:00Z", "en", "UTC"));
    expect(screen.getByText(/Workspace timezone: Asia\/Ho_Chi_Minh/)).toBeInTheDocument();
    expect(document.getElementById("schedule-time-preview")).toHaveTextContent("Asia/Ho_Chi_Minh");
    expect(invokeMock).toHaveBeenCalledWith("preview_schedule_time", {
      workspaceId: workspace.id,
      localDateTime: "2027-01-02T10:30",
    });

    fireEvent.click(screen.getByRole("button", { name: "Schedule once" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("create_one_time_schedule", {
      workspaceId: workspace.id,
      profileId: profile.id,
      name: "Morning review",
      expectedTimezone: workspace.timezone,
      localDateTime: "2027-01-02T10:30",
      sourceUrls: [
        "https://www.facebook.com/groups/123",
        "https://www.youtube.com/watch?v=abc",
      ],
    }));
    expect(await screen.findByRole("status")).toHaveTextContent(/created/i);
  });

  it("blocks creation when the backend rejects an ambiguous or invalid local time", async () => {
    mockApi({
      operations: {
        preview_schedule_time: () => Promise.reject({ code: "invalid_schedule_time", detail: "/private/path" }),
      },
    });
    render(<SchedulerPanel workspace={workspace} />);

    fireEvent.change(await screen.findByLabelText("Local date and time"), {
      target: { value: "2027-03-14T02:30" },
    });
    expect(await screen.findByText("The selected time could not be scheduled.")).toHaveAttribute("role", "alert");
    expect(screen.queryByText("/private/path")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Schedule once" })).toBeDisabled();
    expect(invokeMock).not.toHaveBeenCalledWith("create_one_time_schedule", expect.anything());
  });

  it("retries a failed initial load and recovers profiles and schedules", async () => {
    let profileReads = 0;
    let scheduleReads = 0;
    mockApi({
      operations: {
        list_profiles: () => {
          profileReads += 1;
          if (profileReads === 1) throw { code: "profile_unavailable" };
          return [profile];
        },
        list_schedules: () => {
          scheduleReads += 1;
          return scheduleReads === 1 ? [] : [schedule];
        },
      },
    });
    render(<SchedulerPanel workspace={workspace} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Schedules and profiles are unavailable.");
    fireEvent.click(screen.getByRole("button", { name: "Retry schedules" }));

    expect(await screen.findByText("Morning review")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Profile")).toHaveValue(profile.id);
    expect(profileReads).toBeGreaterThanOrEqual(2);
    expect(scheduleReads).toBeGreaterThanOrEqual(2);
  });

  it("refreshes the preview when the same workspace timezone changes", async () => {
    let previewReads = 0;
    mockApi({
      operations: {
        preview_schedule_time: (args) => {
          previewReads += 1;
          return {
            timezone: previewReads === 1 ? "Asia/Ho_Chi_Minh" : "UTC",
            localDateTime: (args as { localDateTime: string }).localDateTime,
            scheduledForUtc: "2027-01-02T03:30:00Z",
            offsetSeconds: previewReads === 1 ? 25200 : 0,
          };
        },
      },
    });
    const view = render(<SchedulerPanel workspace={workspace} />);

    fireEvent.change(await screen.findByLabelText("Local date and time"), {
      target: { value: "2027-01-02T10:30" },
    });
    expect(await screen.findByText(/Asia\/Ho_Chi_Minh \(UTC\+07:00\)/)).toBeInTheDocument();

    view.rerender(<SchedulerPanel workspace={{ ...workspace, timezone: "UTC" }} />);

    expect(await screen.findByText(/UTC \(UTC\+00:00\)/)).toBeInTheDocument();
    expect(previewReads).toBe(2);
    expect(screen.getByText("Workspace timezone: UTC")).toBeInTheDocument();
  });

  it("only offers cancellation for pending schedules and updates after cancellation", async () => {
    const activeAndTerminal = (["running", "completed", "failed", "missed", "cancelled"] as TestScheduleState[])
      .map((state, index) => ({ ...schedule, id: `schedule-${index}`, name: `Schedule ${state}`, state }));
    mockApi({ schedules: [schedule, ...activeAndTerminal] });
    render(<SchedulerPanel workspace={workspace} />);

    const pendingRow = await screen.findByRole("group", { name: "Morning review" });
    expect(within(pendingRow).getByRole("button", { name: "Cancel schedule" })).toBeInTheDocument();
    for (const item of activeAndTerminal) {
      const row = screen.getByRole("group", { name: item.name });
      expect(within(row).queryByRole("button", { name: "Cancel schedule" })).not.toBeInTheDocument();
    }

    fireEvent.click(within(pendingRow).getByRole("button", { name: "Cancel schedule" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("cancel_schedule", {
      workspaceId: workspace.id,
      scheduleId: schedule.id,
    }));
    await waitFor(() => expect(within(pendingRow).getByText("Cancelled")).toBeInTheDocument());
    expect(within(pendingRow).queryByRole("button", { name: "Cancel schedule" })).not.toBeInTheDocument();
  });

  it("refreshes execution state and displays the safe missed reason", async () => {
    let scheduleReads = 0;
    mockApi({
      operations: {
        list_schedules: () => {
          scheduleReads += 1;
          if (scheduleReads === 1) return [schedule];
          if (scheduleReads === 2) throw { code: "schedule_unavailable" };
          return [{ ...schedule, state: "missed", missedReason: "worker_unavailable" }];
        },
      },
    });
    vi.useFakeTimers();
    try {
      await act(async () => {
        render(<SchedulerPanel workspace={workspace} />);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByRole("group", { name: "Morning review" })).toHaveTextContent("Scheduled");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(screen.getByRole("alert")).toHaveTextContent("Profiles and schedules could not be refreshed.");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      const row = screen.getByRole("group", { name: "Morning review" });
      expect(row).toHaveTextContent("Missed");
      expect(row).toHaveTextContent("The profile worker was not ready at the scheduled time.");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(scheduleReads).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a specific safe reason for failed batches", async () => {
    const failed = { ...schedule, state: "failed" as const, failureReason: "read_timed_out" };
    mockApi({ schedules: [failed] });
    render(<SchedulerPanel workspace={workspace} />);

    const row = await screen.findByRole("group", { name: "Morning review" });
    expect(row).toHaveTextContent("The page read timed out.");
    expect(row).toHaveTextContent("No automatic retry was attempted.");
  });

  it("clears prior workspace data and profile selection while a new workspace loads", async () => {
    const otherProfile = { ...profile, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Other workspace profile" };
    let scheduleReads = 0;
    let profileReads = 0;
    let finishSecondScheduleRead: ((value: typeof schedule[]) => void) | undefined;
    mockApi({
      operations: {
        list_schedules: () => {
          scheduleReads += 1;
          return scheduleReads === 1
            ? [schedule]
            : new Promise<typeof schedule[]>((resolve) => { finishSecondScheduleRead = resolve; });
        },
        list_profiles: () => {
          profileReads += 1;
          return profileReads === 1 ? [profile] : [otherProfile];
        },
      },
    });
    const view = render(<SchedulerPanel workspace={workspace} />);
    expect(await screen.findByText("Morning review")).toBeInTheDocument();

    view.rerender(<SchedulerPanel workspace={{ id: "other-workspace", timezone: "UTC" }} />);
    expect(screen.queryByText("Morning review")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel schedule" })).not.toBeInTheDocument();
    await act(async () => {
      finishSecondScheduleRead?.([]);
    });
    await waitFor(() => expect(screen.getByLabelText("Profile")).toHaveValue(otherProfile.id));
    expect(screen.queryByRole("button", { name: "Cancel schedule" })).not.toBeInTheDocument();
  });

  it("localizes schedule controls and status while preserving local and UTC instants", async () => {
    mockApi({ schedules: [schedule] });
    await renderWithLocale(<SchedulerPanel workspace={workspace} />, "vi");

    expect(await screen.findByRole("heading", { name: "Lịch một lần" })).toBeInTheDocument();
    expect(screen.getByLabelText("Tên lịch")).toBeInTheDocument();
    expect(screen.getByLabelText("Thời gian địa phương")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "URL nguồn" })).toBeInTheDocument();
    const row = await screen.findByRole("group", { name: schedule.name });
    expect(within(row).getByText("Đã lên lịch")).toBeInTheDocument();
    const localTime = within(row).getByLabelText(/2027-01-02T10:30/);
    expect(localTime).toHaveAttribute("dateTime", "2027-01-02T03:30:00.000Z");
    expect(localTime).toHaveTextContent(formatDateTime(schedule.scheduledForUtc, "vi", workspace.timezone));
    expect(within(row).getByLabelText("Giờ UTC")).toHaveAttribute("dateTime", "2027-01-02T03:30:00.000Z");
    expect(row).toHaveTextContent("Asia/Ho_Chi_Minh (UTC+07:00)");
    expect(row).toHaveTextContent("2 nguồn");
    expect(within(row).getByRole("button", { name: "Hủy lịch" })).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("create_one_time_schedule", expect.anything());

    await act(async () => { await i18n.changeLanguage("en"); });
    expect(await screen.findByRole("heading", { name: "One-time schedules" })).toBeInTheDocument();
    expect(within(row).getByText("Scheduled")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Cancel schedule" })).toBeInTheDocument();
    expect(within(row).getByLabelText(/2027-01-02T10:30/)).toHaveTextContent(formatDateTime(schedule.scheduledForUtc, "en", workspace.timezone));
    expect(within(row).getByLabelText("UTC time")).toHaveAttribute("dateTime", "2027-01-02T03:30:00.000Z");
    expect(screen.getByLabelText("Schedule name")).toBeInTheDocument();
  });

  it("retranslates schedule-created feedback without changing the selected time or timezone", async () => {
    mockApi();
    await renderWithLocale(<SchedulerPanel workspace={workspace} />, "en");
    fireEvent.change(await screen.findByLabelText("Schedule name"), { target: { value: "Morning review" } });
    fireEvent.change(screen.getByLabelText("Local date and time"), { target: { value: "2027-01-02T10:30" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Source URLs" }), {
      target: { value: "https://www.facebook.com/groups/123" },
    });

    expect(await screen.findByLabelText("UTC time")).toHaveAttribute("dateTime", "2027-01-02T03:30:00.000Z");
    fireEvent.click(screen.getByRole("button", { name: "Schedule once" }));
    expect(await screen.findByRole("status")).toHaveTextContent("One-time schedule created.");
    expect(invokeMock).toHaveBeenCalledWith("create_one_time_schedule", {
      workspaceId: workspace.id,
      profileId: profile.id,
      name: "Morning review",
      expectedTimezone: workspace.timezone,
      localDateTime: "2027-01-02T10:30",
      sourceUrls: ["https://www.facebook.com/groups/123"],
    });

    await act(async () => { await i18n.changeLanguage("vi"); });
    expect(await screen.findByRole("status")).toHaveTextContent("Đã tạo lịch một lần.");
  });
});
