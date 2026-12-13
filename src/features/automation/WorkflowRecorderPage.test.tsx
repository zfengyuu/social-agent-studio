import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import WorkflowRecorderPage from "./WorkflowRecorderPage";
import type { WorkflowRecording } from "./recorder";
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
const recordingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const emptyRecording: WorkflowRecording = {
  id: recordingId,
  name: "Local test workflow",
  state: "draft",
  version: 1,
  fixtureId: "local_sample_v1",
  steps: [],
};
const singleStepRecording: WorkflowRecording = {
  ...emptyRecording,
  steps: [{ ordinal: 0, action: "click", targetKey: "save-local-sample", optionKey: null }],
};

function mockApi(options: {
  recording?: WorkflowRecording;
  saveError?: unknown;
} = {}) {
  invokeMock.mockImplementation(async (command, rawArgs) => {
    if (command === undefined) return undefined as never;
    const args = rawArgs as Record<string, unknown> | undefined;
    if (command === "get_selected_workspace") return workspace as never;
    if (command === "get_workflow_recording") {
      expect(args).toEqual({ workspaceId: workspace.id, recordingId });
      return (options.recording ?? emptyRecording) as never;
    }
    if (command === "save_workflow_recording") {
      if (options.saveError) throw options.saveError;
      const steps = args?.steps as Array<{ action: string; targetKey: string; optionKey: string | null }>;
      return {
        ...emptyRecording,
        version: Number(args?.expectedVersion) + 1,
        steps: steps.map((step, ordinal) => ({ ...step, ordinal })),
      } as never;
    }
    throw new Error(`Unexpected command: ${command}`);
  });
}

describe("WorkflowRecorderPage", () => {
  beforeEach(async () => {
    invokeMock.mockReset();
    await i18n.changeLanguage("en");
  });

  it("records only redacted fixture metadata, reviews, saves a version, and replays locally", async () => {
    mockApi();
    render(<WorkflowRecorderPage recordingId={recordingId} />);

    expect(await screen.findByRole("heading", { name: "Local workflow recorder" })).toBeInTheDocument();
    expect(screen.getByText(/This screen does not open profiles/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));

    fireEvent.input(screen.getByRole("textbox", { name: "Sample title" }), {
      target: { value: "Do not persist this title" },
    });
    fireEvent.input(screen.getByLabelText("Password (excluded)"), {
      target: { value: "dummy-password-not-saved" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Sample category" }), {
      target: { value: "review" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save local sample" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));

    const review = await screen.findByRole("region", { name: "Recording review" });
    expect(within(review).getByText("Fill Sample title · value redacted")).toBeInTheDocument();
    expect(within(review).getByText("Choose Sample category · Review")).toBeInTheDocument();
    expect(within(review).getByText("Click Save local sample")).toBeInTheDocument();
    expect(screen.queryByText("Do not persist this title")).not.toBeInTheDocument();
    expect(screen.queryByText("dummy-password-not-saved")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save recording version" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("save_workflow_recording", {
      workspaceId: workspace.id,
      recordingId,
      expectedVersion: 1,
      steps: [
        { action: "fill_redacted", targetKey: "sample-title", optionKey: null },
        { action: "select_option", targetKey: "sample-category", optionKey: "review" },
        { action: "click", targetKey: "save-local-sample", optionKey: null },
      ],
    }));
    expect(screen.getByText("Saved version 2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Replay saved version" }));
    expect(screen.getByRole("textbox", { name: "Sample title" })).toHaveValue("Recorded sample");
    expect(screen.getByRole("combobox", { name: "Sample category" })).toHaveValue("review");
    expect(screen.getByRole("status")).toHaveTextContent("Fixture saved locally");
    expect(invokeMock.mock.calls.map(([command]) => command)).toEqual([
      "get_selected_workspace",
      "get_workflow_recording",
      "save_workflow_recording",
    ]);
    expect(invokeMock.mock.calls.some(([command]) => /browser|profile|queue|approval|publish|execute/i.test(command))).toBe(false);
  });

  it("keeps the redacted review available and offers a retry when saving fails", async () => {
    mockApi({ saveError: { code: "database_unavailable" } });
    render(<WorkflowRecorderPage recordingId={recordingId} />);
    await screen.findByRole("heading", { name: "Local workflow recorder" });
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    fireEvent.input(screen.getByRole("textbox", { name: "Sample title" }), {
      target: { value: "Only transient text" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    fireEvent.click(screen.getByRole("button", { name: "Save recording version" }));

    expect(await screen.findByText("The local database is unavailable. Check app data access and retry.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Recording review" })).toBeInTheDocument();
    expect(screen.queryByText("Only transient text")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry save" })).toBeEnabled();
  });

  it("does not discard an unsaved review when retrying a failed save", async () => {
    mockApi({ saveError: { code: "database_unavailable" } });
    render(<WorkflowRecorderPage recordingId={recordingId} />);
    await screen.findByRole("heading", { name: "Local workflow recorder" });
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    fireEvent.input(screen.getByRole("textbox", { name: "Sample title" }), {
      target: { value: "Transient text" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    fireEvent.click(screen.getByRole("button", { name: "Save recording version" }));
    await screen.findByText("The local database is unavailable. Check app data access and retry.");

    expect(screen.queryByRole("button", { name: /^Retry$/ })).not.toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Recording review" })).toBeInTheDocument();
    expect(screen.getByText("Fill Sample title · value redacted")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry save" })).toBeEnabled();
  });

  it("keeps a stale-version conflict retryable and does not overwrite the newer recording", async () => {
    mockApi({ saveError: { code: "workflow_recording_changed" } });
    render(<WorkflowRecorderPage recordingId={recordingId} />);
    await screen.findByRole("heading", { name: "Local workflow recorder" });
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    fireEvent.input(screen.getByRole("textbox", { name: "Sample title" }), {
      target: { value: "Transient value" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    fireEvent.click(screen.getByRole("button", { name: "Save recording version" }));

    expect(await screen.findByText("This recording changed. Reload it before saving another version.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Recording review" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load latest version" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Retry save" })).not.toBeInTheDocument();
    expect(screen.queryByText("Transient value")).not.toBeInTheDocument();
  });

  it("loads a newer version without discarding the pending review after a stale-version conflict", async () => {
    const latestRecording: WorkflowRecording = { ...emptyRecording, version: 2 };
    let loadAttempts = 0;
    let saveAttempts = 0;
    invokeMock.mockImplementation(async (command, rawArgs) => {
      if (command === undefined) return undefined as never;
      if (command === "get_selected_workspace") return workspace as never;
      if (command === "get_workflow_recording") {
        loadAttempts += 1;
        return (loadAttempts === 1 ? emptyRecording : latestRecording) as never;
      }
      if (command === "save_workflow_recording") {
        saveAttempts += 1;
        if (saveAttempts === 1) throw { code: "workflow_recording_changed" };
        const args = rawArgs as Record<string, unknown> | undefined;
        const steps = args?.steps as Array<{ action: string; targetKey: string; optionKey: string | null }>;
        return {
          ...latestRecording,
          version: 3,
          steps: steps.map((step, ordinal) => ({ ...step, ordinal })),
        } as never;
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    render(<WorkflowRecorderPage recordingId={recordingId} />);
    await screen.findByRole("heading", { name: "Local workflow recorder" });
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    fireEvent.input(screen.getByRole("textbox", { name: "Sample title" }), {
      target: { value: "Pending redacted review" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    fireEvent.click(screen.getByRole("button", { name: "Save recording version" }));
    expect(await screen.findByText("This recording changed. Reload it before saving another version.")).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: "Load latest version" }));
    expect(await screen.findByText("Loaded version 2 · pending review preserved")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Recording review" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save recording version" }));
    expect(await screen.findByText("Saved version 3")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("save_workflow_recording", expect.objectContaining({ expectedVersion: 2 }));
  });

  it("stops at 50 distinct steps and keeps the first save label accurate", async () => {
    mockApi();
    render(<WorkflowRecorderPage recordingId={recordingId} />);
    await screen.findByRole("heading", { name: "Local workflow recorder" });
    fireEvent.click(screen.getByRole("button", { name: "Start recording" }));
    const saveFixture = screen.getByRole("button", { name: "Save local sample" });
    for (let index = 0; index < 50; index += 1) fireEvent.click(saveFixture);
    expect(screen.getByText("Recording 50 of 50 steps")).toBeInTheDocument();

    fireEvent.click(saveFixture);
    expect(screen.getByText("Recording stopped at the 50-step limit.")).toBeInTheDocument();
    expect(screen.getByText("Not recording")).toBeInTheDocument();
    const review = screen.getByRole("region", { name: "Recording review" });
    expect(within(review).getAllByRole("listitem")).toHaveLength(50);
    expect(within(review).getByRole("button", { name: "Save recording version" })).toBeEnabled();
  });

  it("does not load a recorder draft when there is no selected workspace", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === undefined) return undefined as never;
      if (command === "get_selected_workspace") return null as never;
      throw new Error(`Unexpected command: ${command}`);
    });
    render(<WorkflowRecorderPage recordingId={recordingId} />);

    expect(await screen.findByText("Select a workspace before opening a local recorder draft.")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("get_workflow_recording", expect.anything());
  });

  it("retries a failed recorder load and clears the load alert after recovery", async () => {
    let loadAttempts = 0;
    invokeMock.mockImplementation(async (command) => {
      if (command === undefined) return undefined as never;
      if (command === "get_selected_workspace") return workspace as never;
      if (command === "get_workflow_recording") {
        loadAttempts += 1;
        if (loadAttempts === 1) throw { code: "database_unavailable" };
        return emptyRecording as never;
      }
      throw new Error(`Unexpected command: ${command}`);
    });
    render(<WorkflowRecorderPage recordingId={recordingId} />);

    expect(await screen.findByText("The local database is unavailable. Check app data access and retry.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Retry$/ }));
    expect(await screen.findByRole("button", { name: "Start recording" })).toBeEnabled();
    expect(loadAttempts).toBe(2);
    expect(screen.queryByText("The local database is unavailable. Check app data access and retry.")).not.toBeInTheDocument();
  });

  it("refuses to replay persisted steps with an unknown fixture or action", async () => {
    mockApi({ recording: {
      ...emptyRecording,
      fixtureId: "remote" as WorkflowRecording["fixtureId"],
      steps: [{
        ordinal: 0,
        action: "run_script" as WorkflowRecording["steps"][number]["action"],
        targetKey: "sample-title",
        optionKey: null,
      }],
    } });
    render(<WorkflowRecorderPage recordingId={recordingId} />);

    expect(await screen.findByText("This draft contains an unsupported local recording.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Replay saved version" })).not.toBeInTheDocument();
  });

  it("localizes recorder controls and result notices while preserving redacted step data", async () => {
    mockApi();
    await renderWithLocale(<WorkflowRecorderPage recordingId={recordingId} />, "vi");

    expect(await screen.findByRole("heading", { name: "Trình ghi quy trình cục bộ" })).toBeInTheDocument();
    expect(screen.getByText(/Màn hình này không mở hồ sơ, website, worker trình duyệt, hàng đợi hoặc hành động mạng xã hội/i)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Điều khiển bản ghi" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Bắt đầu ghi" }));

    fireEvent.input(screen.getByRole("textbox", { name: "Tiêu đề mẫu" }), {
      target: { value: "Do not persist this title" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Danh mục mẫu" }), {
      target: { value: "review" },
    });
    fireEvent.input(screen.getByLabelText("Mật khẩu (loại trừ)"), {
      target: { value: "dummy-password-not-saved" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lưu mẫu cục bộ" }));
    fireEvent.click(screen.getByRole("button", { name: "Dừng ghi" }));

    const review = await screen.findByRole("region", { name: "Xem xét bản ghi" });
    expect(within(review).getByText("Nhập Tiêu đề mẫu · giá trị đã ẩn")).toBeInTheDocument();
    expect(within(review).getByText("Chọn Danh mục mẫu · Đánh giá")).toBeInTheDocument();
    expect(within(review).getByText("Nhấn Lưu mẫu cục bộ")).toBeInTheDocument();
    expect(screen.queryByText("Do not persist this title")).not.toBeInTheDocument();
    expect(screen.queryByText("dummy-password-not-saved")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Lưu phiên bản bản ghi" }));
    expect(await screen.findByText("Đã lưu phiên bản 2")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("save_workflow_recording", {
      workspaceId: workspace.id,
      recordingId,
      expectedVersion: 1,
      steps: [
        { action: "fill_redacted", targetKey: "sample-title", optionKey: null },
        { action: "select_option", targetKey: "sample-category", optionKey: "review" },
        { action: "click", targetKey: "save-local-sample", optionKey: null },
      ],
    });
    const replay = screen.getByRole("button", { name: "Phát lại phiên bản đã lưu" });
    expect(replay).toBeEnabled();
    fireEvent.click(replay);
    expect(await screen.findByRole("status")).toHaveTextContent("Đã lưu mẫu cục bộ");

    await i18n.changeLanguage("en");
    expect(await screen.findByRole("heading", { name: "Local workflow recorder" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start recording" })).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent("Fixture saved locally");
    expect(screen.getByText("Version 2")).toBeInTheDocument();
  });

  it("localizes safe recorder errors and keeps the redacted review retryable", async () => {
    mockApi({ saveError: { code: "database_unavailable" } });
    await renderWithLocale(<WorkflowRecorderPage recordingId={recordingId} />, "vi");
    await screen.findByRole("heading", { name: "Trình ghi quy trình cục bộ" });
    fireEvent.click(screen.getByRole("button", { name: "Bắt đầu ghi" }));
    fireEvent.input(screen.getByRole("textbox", { name: "Tiêu đề mẫu" }), {
      target: { value: "Transient input" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Dừng ghi" }));
    fireEvent.click(screen.getByRole("button", { name: "Lưu phiên bản bản ghi" }));

    expect(await screen.findByText("Cơ sở dữ liệu cục bộ không khả dụng. Hãy kiểm tra quyền truy cập dữ liệu ứng dụng rồi thử lại.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Thử lưu lại" })).toBeEnabled();
    expect(screen.getByRole("region", { name: "Xem xét bản ghi" })).toBeInTheDocument();
    expect(screen.queryByText("Transient input")).not.toBeInTheDocument();
  });

  it("uses singular saved and in-progress step labels in both locales", async () => {
    mockApi({ recording: singleStepRecording });
    await renderWithLocale(<WorkflowRecorderPage recordingId={recordingId} />, "vi");
    await screen.findByText("Local test workflow · 1 bước đã lưu");
    await i18n.changeLanguage("en");
    expect(await screen.findByText("Local test workflow · 1 saved step")).toBeInTheDocument();

    await i18n.changeLanguage("vi");

    fireEvent.click(screen.getByRole("button", { name: "Bắt đầu ghi" }));
    fireEvent.input(screen.getByRole("textbox", { name: "Tiêu đề mẫu" }), {
      target: { value: "Temporary title" },
    });
    expect(screen.getByText("Đang ghi 1/50 bước")).toBeInTheDocument();

    await i18n.changeLanguage("en");
    expect(screen.getByText("Recording 1 step (limit 50)")).toBeInTheDocument();
    expect(screen.queryByText("Temporary title")).not.toBeInTheDocument();
  });
});
