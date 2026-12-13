import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import JobQueuePage from "./JobQueuePage";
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
  name: "Research profile",
  status: "active" as const,
  archivedAt: null,
};
const baseJob = {
  id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  ordinal: 0,
  sourceUrl: "https://www.facebook.com/groups/123",
  state: "queued",
};
const batch = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  profileId: profile.id,
  name: "Read batch",
  state: "queued",
  createdAt: "2026-12-11T01:00:00.000Z",
  updatedAt: "2026-12-11T01:00:00.000Z",
  jobs: [baseJob],
};

type ApiOptions = {
  selectedWorkspace?: typeof workspace | null;
  profiles?: typeof profile[];
  batches?: typeof batch[];
  browserStatus?: {
    browserStatus: "closed" | "launching" | "running" | "busy";
    ownerLabel: string | null;
    controlMode: "worker" | "paused" | "manual" | null;
  };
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
    if (command === "list_job_batches") return (options.batches ?? []) as never;
    if (command === "get_profile_browser_status")
      return (options.browserStatus ?? {
        browserStatus: "running",
        ownerLabel: "This app",
        controlMode: "worker",
      }) as never;
    if (command === "create_profile_read_batch")
      return { ...batch, state: "queued" } as never;
    if (command === "run_job_batch")
      return {
        batch: { ...batch, state: "completed", jobs: [{ ...baseJob, state: "succeeded" }] },
        results: [
          {
            jobId: baseJob.id,
            state: "succeeded",
            title: "Group page",
            sourceUrl: baseJob.sourceUrl,
            visibleText: "Page-controlled text",
            ariaSnapshot: "Page-controlled snapshot",
            completeness: "complete",
            errorCode: null,
          },
        ],
      } as never;
    if (command === "pause_job_batch") return { ...batch, state: "paused" } as never;
    if (command === "resume_job_batch") return { ...batch, state: "queued" } as never;
    if (command === "cancel_job_batch") return { ...batch, state: "cancelled" } as never;
    throw new Error(`Unexpected command ${String(command)}`);
  });
}

describe("JobQueuePage", () => {
  beforeEach(async () => {
    invokeMock.mockReset();
    await i18n.changeLanguage("en");
  });

  it("loads the selected workspace, active profiles, and empty queue", async () => {
    mockApi();
    render(<JobQueuePage />);

    expect(await screen.findByRole("heading", { name: "Job queue" })).toBeInTheDocument();
    expect(screen.getByText("No read batches yet.")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_profiles", { archived: false });
    expect(invokeMock).toHaveBeenCalledWith("list_job_batches", { workspaceId: workspace.id });
    expect(await screen.findByText(/open in worker mode in this app/)).toBeInTheDocument();
  });

  it("shows loading and an honest load error", async () => {
    let rejectProfiles: ((error: Error) => void) | undefined;
    invokeMock.mockImplementation((command) => {
      if (command === "get_selected_workspace") return Promise.resolve(workspace) as never;
      if (command === "list_profiles")
        return new Promise((_, reject) => { rejectProfiles = reject; }) as never;
      return Promise.resolve([]) as never;
    });
    render(<JobQueuePage />);
    expect(screen.getByText("Loading job queue…")).toBeInTheDocument();
    await waitFor(() => expect(rejectProfiles).toBeTypeOf("function"));
    rejectProfiles?.(new Error("profile list failed"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Job queue is unavailable.");
  });

  it("validates one to twenty supported URL lines before enqueue", async () => {
    mockApi();
    render(<JobQueuePage />);
    const urls = await screen.findByRole("textbox", { name: "Source URLs" });
    fireEvent.change(urls, { target: { value: "https://www.facebook.com/groups/123\n\nhttps://www.youtube.com/watch?v=abc" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Batch name" }), { target: { value: "Research" } });
    fireEvent.click(screen.getByRole("button", { name: "Add read batch" }));

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("create_profile_read_batch", {
      input: {
        workspaceId: workspace.id,
        profileId: profile.id,
        name: "Research",
        idempotencyKey: expect.any(String),
        sourceUrls: [
          "https://www.facebook.com/groups/123",
          "https://www.youtube.com/watch?v=abc",
        ],
      },
    }));
    expect(screen.getByText("Batch queued.")).toBeInTheDocument();
  });

  it("reuses the idempotency key when an accepted create loses its response", async () => {
    const acceptedBatches = new Map<string, typeof batch>();
    const requestKeys: string[] = [];
    let acceptedCount = 0;
    const createOperation = (args: unknown) => {
      const input = (args as { input: { idempotencyKey: string; name: string } }).input;
      requestKeys.push(input.idempotencyKey);
      const existing = acceptedBatches.get(input.idempotencyKey);
      if (existing) return existing;

      const accepted = { ...batch, id: `${batch.id}-${acceptedCount}`, name: input.name };
      acceptedCount += 1;
      acceptedBatches.set(input.idempotencyKey, accepted);
      if (acceptedCount === 1) throw new Error("response lost after backend acceptance");
      return accepted;
    };
    mockApi({ operations: { create_profile_read_batch: createOperation } });
    render(<JobQueuePage />);
    await screen.findByRole("heading", { name: "Job queue" });
    fireEvent.change(screen.getByRole("textbox", { name: "Batch name" }), {
      target: { value: "Ambiguous request" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Source URLs" }), {
      target: { value: "https://www.facebook.com/groups/123" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Add read batch" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Job queue is unavailable.");
    fireEvent.click(screen.getByRole("button", { name: "Add read batch" }));

    await screen.findByText("Batch queued.");
    expect(requestKeys).toHaveLength(2);
    expect(requestKeys[1]).toBe(requestKeys[0]);
    expect(acceptedCount).toBe(1);
    expect(screen.getAllByRole("article", { name: /Ambiguous request/ })).toHaveLength(1);
  });

  it("rotates the idempotency key when the create payload changes", async () => {
    const requestKeys: string[] = [];
    let attempt = 0;
    mockApi({ operations: {
      create_profile_read_batch: (args) => {
        const input = (args as { input: { idempotencyKey: string; name: string } }).input;
        requestKeys.push(input.idempotencyKey);
        attempt += 1;
        if (attempt === 1) throw new Error("response lost after acceptance");
        return { ...batch, name: input.name };
      },
    } });
    render(<JobQueuePage />);
    await screen.findByRole("heading", { name: "Job queue" });
    const nameInput = screen.getByRole("textbox", { name: "Batch name" });
    fireEvent.change(nameInput, { target: { value: "First payload" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Source URLs" }), {
      target: { value: "https://www.facebook.com/groups/123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add read batch" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Job queue is unavailable.");

    fireEvent.change(nameInput, { target: { value: "Edited payload" } });
    fireEvent.click(screen.getByRole("button", { name: "Add read batch" }));
    await screen.findByText("Batch queued.");

    expect(requestKeys).toHaveLength(2);
    expect(requestKeys[1]).not.toBe(requestKeys[0]);
  });

  it("starts a fresh idempotency key after a successful create", async () => {
    const requestKeys: string[] = [];
    mockApi({ operations: {
      create_profile_read_batch: (args) => {
        const input = (args as { input: { idempotencyKey: string } }).input;
        requestKeys.push(input.idempotencyKey);
        return { ...batch, id: `${batch.id}-${requestKeys.length}` };
      },
    } });
    render(<JobQueuePage />);
    await screen.findByRole("heading", { name: "Job queue" });
    const nameInput = screen.getByRole("textbox", { name: "Batch name" });
    const urlInput = screen.getByRole("textbox", { name: "Source URLs" });

    fireEvent.change(nameInput, { target: { value: "Same payload" } });
    fireEvent.change(urlInput, { target: { value: "https://www.facebook.com/groups/123" } });
    fireEvent.click(screen.getByRole("button", { name: "Add read batch" }));
    await waitFor(() => expect(requestKeys).toHaveLength(1));
    await waitFor(() => expect(nameInput).toHaveValue(""));

    fireEvent.change(nameInput, { target: { value: "Same payload" } });
    fireEvent.change(urlInput, { target: { value: "https://www.facebook.com/groups/123" } });
    fireEvent.click(screen.getByRole("button", { name: "Add read batch" }));
    await waitFor(() => expect(requestKeys).toHaveLength(2));

    expect(requestKeys[1]).not.toBe(requestKeys[0]);
  });

  it("rejects too many URL lines without invoking the create command", async () => {
    mockApi();
    render(<JobQueuePage />);
    await screen.findByRole("heading", { name: "Job queue" });
    fireEvent.change(screen.getByRole("textbox", { name: "Batch name" }), { target: { value: "Too many" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Source URLs" }), {
      target: { value: Array.from({ length: 21 }, (_, index) => `https://www.facebook.com/groups/${index + 1}`).join("\n") },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add read batch" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("between 1 and 20 URLs");
    expect(invokeMock).not.toHaveBeenCalledWith("create_profile_read_batch", expect.anything());
  });

  it("never launches a browser and disables run for a closed or foreign session", async () => {
    mockApi({ browserStatus: { browserStatus: "busy", ownerLabel: "Another app instance", controlMode: "worker" }, batches: [batch] });
    render(<JobQueuePage />);

    const run = await screen.findByRole("button", { name: "Run batch" });
    expect(run).toBeDisabled();
    expect(screen.getByText(/Open this profile in Accounts/)).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("launch_profile_browser", expect.anything());
  });

  it("runs only with the owned worker session and labels result content untrusted until cleared", async () => {
    mockApi({ batches: [batch] });
    render(<JobQueuePage />);
    const run = await screen.findByRole("button", { name: "Run batch" });
    await waitFor(() => expect(run).toBeEnabled());
    fireEvent.click(run);

    expect(await screen.findByText("Page-controlled text")).toBeInTheDocument();
    expect(screen.getByText("Page-controlled snapshot")).toBeInTheDocument();
    expect(screen.getAllByText("Untrusted page content").length).toBeGreaterThan(0);
    expect(invokeMock).toHaveBeenCalledWith("run_job_batch", {
      workspaceId: workspace.id,
      batchId: batch.id,
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear read results" }));
    expect(screen.queryByText("Page-controlled text")).not.toBeInTheDocument();
    expect(screen.queryByText("Page-controlled snapshot")).not.toBeInTheDocument();
  });

  it("exposes pause, resume, and cancel only for matching queue states", async () => {
    mockApi({ batches: [batch] });
    const { rerender } = render(<JobQueuePage />);
    const card = await screen.findByRole("article", { name: /Read batch/ });
    fireEvent.click(within(card).getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("pause_job_batch", {
      workspaceId: workspace.id,
      batchId: batch.id,
    }));
    expect(await screen.findByText("Paused")).toBeInTheDocument();

    rerender(<JobQueuePage />);
    // A paused batch can be resumed; the live response is refreshed from the backend.
    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("resume_job_batch", {
      workspaceId: workspace.id,
      batchId: batch.id,
    }));
  });

  it("cancels queued work and offers no external write action", async () => {
    mockApi({ batches: [batch] });
    render(<JobQueuePage />);
    const card = await screen.findByRole("article", { name: /Read batch/ });
    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("cancel_job_batch", {
      workspaceId: workspace.id,
      batchId: batch.id,
    }));
    expect(await within(card).findByText("Cancelled")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /publish|post|send/i })).not.toBeInTheDocument();
  });

  it("renders terminal UNKNOWN_RESULT without a retry control", async () => {
    const unknownBatch = { ...batch, state: "unknown_result", jobs: [{ ...baseJob, state: "unknown_result" }] };
    mockApi({ batches: [unknownBatch] });
    render(<JobQueuePage />);

    expect((await screen.findAllByText("Unknown result")).length).toBe(2);
    expect(screen.queryByRole("button", { name: "Run batch" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("localizes queue controls and states while keeping batch names, URLs, and IDs intact", async () => {
    const completedBatch = {
      ...batch,
      state: "completed",
      jobs: [{ ...baseJob, state: "succeeded" }],
    };
    mockApi({ batches: [completedBatch] });
    await renderWithLocale(<JobQueuePage />, "vi");

    expect(await screen.findByRole("heading", { name: "Hàng đợi tác vụ" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Thêm lô đọc" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Tên lô" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "URL nguồn" })).toBeInTheDocument();
    const card = screen.getByRole("article", { name: new RegExp(`${batch.name} lô đọc`) });
    expect(within(card).getByText(batch.name)).toBeInTheDocument();
    expect(within(card).getByText((_, element) => element?.tagName === "P" && Boolean(element.textContent?.includes(profile.name)))).toBeInTheDocument();
    expect(within(card).getByText(baseJob.sourceUrl)).toHaveAttribute("href", baseJob.sourceUrl);
    expect(within(card).getByText("Đã hoàn tất")).toBeInTheDocument();
    expect(within(card).getByText("Đã đọc thành công")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("run_job_batch", expect.anything());

    await act(async () => { await i18n.changeLanguage("en"); });
    expect(await screen.findByRole("heading", { name: "Job queue" })).toBeInTheDocument();
    expect(within(card).getByText("Completed")).toBeInTheDocument();
    expect(within(card).getByText("Succeeded")).toBeInTheDocument();
    expect(within(card).getByText(baseJob.sourceUrl)).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith(expect.stringMatching(/publish|send|reply/i), expect.anything());
  });

  it("retranslates a queued notice after changing locale without changing the create command", async () => {
    mockApi({ operations: { create_profile_read_batch: () => batch } });
    await renderWithLocale(<JobQueuePage />, "en");
    fireEvent.change(await screen.findByRole("textbox", { name: "Batch name" }), { target: { value: "Research" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Source URLs" }), {
      target: { value: "https://www.facebook.com/groups/123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add read batch" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Batch queued.");
    expect(invokeMock).toHaveBeenCalledWith("create_profile_read_batch", {
      input: {
        workspaceId: workspace.id,
        profileId: profile.id,
        name: "Research",
        idempotencyKey: expect.any(String),
        sourceUrls: ["https://www.facebook.com/groups/123"],
      },
    });
    await act(async () => { await i18n.changeLanguage("vi"); });
    expect(await screen.findByRole("status")).toHaveTextContent("Đã thêm lô đọc vào hàng đợi.");
  });
});
