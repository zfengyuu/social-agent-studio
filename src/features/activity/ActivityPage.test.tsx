import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import ActivityPage from "./ActivityPage";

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
  name: "=Formula Profile",
  status: "active" as const,
  archivedAt: null,
};
const event = {
  id: "activity:8",
  recordKind: "activity",
  eventType: "run_finished",
  workspaceId: workspace.id,
  profileId: profile.id,
  profileName: profile.name,
  batchId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  batchName: "Profile read batch",
  jobId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  jobRunId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  fromState: "running",
  toState: "unknown_result",
  errorCode: null,
  occurredAt: "2026-12-11T10:00:03.000Z",
  durationMs: 3000,
};
const detail = {
  runId: event.jobRunId,
  attempt: 1,
  state: "unknown_result",
  errorCode: null,
  startedAt: "2026-12-11T10:00:00.000Z",
  finishedAt: event.occurredAt,
  durationMs: 3000,
  jobId: event.jobId,
  profileId: profile.id,
  profileName: profile.name,
  batchId: event.batchId,
  batchName: event.batchName,
  sourceUrl: "https://www.facebook.com/groups/123",
  visibleText: "private page body sentinel",
  ariaSnapshot: "private accessibility snapshot sentinel",
  steps: [{
    stepKey: "read",
    state: "succeeded",
    errorCode: null,
    startedAt: "2026-12-11T10:00:00.000Z",
    finishedAt: event.occurredAt,
    durationMs: 3000,
    completeness: "complete",
    resultByteCount: 10,
    resultCharacterCount: 8,
  }],
};

type MockActivityEvent = Omit<typeof event, "jobRunId" | "toState"> & {
  jobRunId: string | null;
  toState: string;
};

type MockOptions = {
  events?: MockActivityEvent[];
  failFirstWorkspaceRead?: boolean;
};

function mockApi(options: MockOptions = {}) {
  let workspaceReads = 0;
  invokeMock.mockImplementation(async (command) => {
    if (command === "get_selected_workspace") {
      workspaceReads += 1;
      if (options.failFirstWorkspaceRead && workspaceReads === 1) {
        throw new Error("private database detail");
      }
      return workspace as never;
    }
    if (command === "list_profiles") return [profile] as never;
    if (command === "list_activity_events") return (options.events ?? [event]) as never;
    if (command === "get_activity_run_detail") return detail as never;
    if (command === "open_activity_source") return undefined as never;
    if (command === undefined) return undefined as never;
    throw new Error(`Unexpected command ${String(command)}`);
  });
}

function expectOnlyActivityCommands() {
  const allowed = new Set([
    "get_selected_workspace",
    "list_profiles",
    "list_activity_events",
    "get_activity_run_detail",
    "open_activity_source",
  ]);
  expect(
    invokeMock.mock.calls.map(([command]) => command).filter(Boolean)
      .every((command) => allowed.has(String(command))),
  ).toBe(true);
}

describe("ActivityPage", () => {
  beforeEach(() => invokeMock.mockReset());

  it("filters the selected workspace timeline and preserves unknown run detail", async () => {
    mockApi();
    render(<ActivityPage />);

    expect(await screen.findByRole("heading", { name: "Activity" })).toBeInTheDocument();
    const eventRow = screen.getAllByRole("row")[1];
    expect(eventRow).toBeDefined();
    expect(within(eventRow as HTMLElement).getByText("Unknown result")).toBeInTheDocument();
    const outcomeFilter = screen.getByRole("combobox", { name: "Outcome" });
    outcomeFilter.focus();
    fireEvent.change(outcomeFilter, {
      target: { value: "unknown_result" },
    });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("list_activity_events", {
      workspaceId: workspace.id,
      profileId: undefined,
      eventType: undefined,
      outcome: "unknown_result",
      limit: 250,
    }));
    expect(outcomeFilter).toHaveFocus();

    fireEvent.change(screen.getByRole("combobox", { name: "Profile" }), {
      target: { value: profile.id },
    });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("list_activity_events", {
      workspaceId: workspace.id,
      profileId: profile.id,
      eventType: undefined,
      outcome: "unknown_result",
      limit: 250,
    }));

    fireEvent.change(screen.getByRole("combobox", { name: "Event type" }), {
      target: { value: "run_finished" },
    });
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("list_activity_events", {
      workspaceId: workspace.id,
      profileId: profile.id,
      eventType: "run_finished",
      outcome: "unknown_result",
      limit: 250,
    }));

    fireEvent.click(screen.getByRole("button", { name: "View run details" }));
    expect(await screen.findByRole("heading", { name: "Run details" })).toBeInTheDocument();
    expect(screen.getByText("Structured run evidence" )).toBeInTheDocument();
    const detailRegion = screen.getByRole("region", { name: "Run details" });
    expect(within(detailRegion).getAllByText("3 seconds")).toHaveLength(2);
    expect(within(detailRegion).getByText("Unknown result")).toBeInTheDocument();
    expect(within(detailRegion).getByText(/Started:/)).toBeInTheDocument();
    expect(within(detailRegion).getByText(/Finished:/)).toBeInTheDocument();
    expect(screen.queryByText(/private page body sentinel|private accessibility snapshot sentinel/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open source page" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("open_activity_source", {
      workspaceId: workspace.id,
      jobId: event.jobId,
    }));
    expectOnlyActivityCommands();
  });

  it("shows an honest empty state and retries a failed workspace load", async () => {
    mockApi({ events: [], failFirstWorkspaceRead: true });
    render(<ActivityPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Activity history is unavailable.");
    fireEvent.click(screen.getByRole("button", { name: "Retry activity" }));
    expect(await screen.findByText("No activity recorded yet.")).toBeInTheDocument();
    expectOnlyActivityCommands();
  });

  it("renders success, failure, interrupted and unknown outcomes distinctly", async () => {
    mockApi({ events: [
      { ...event, id: "activity:success", jobRunId: null, toState: "succeeded" },
      { ...event, id: "activity:failure", jobRunId: null, toState: "failed" },
      { ...event, id: "activity:interrupted", jobRunId: null, toState: "interrupted" },
      event,
    ] });
    render(<ActivityPage />);

    expect(await screen.findByRole("heading", { name: "Activity" })).toBeInTheDocument();
    const eventRows = screen.getAllByRole("row").slice(1);
    expect(eventRows).toHaveLength(4);
    expect(within(eventRows[0] as HTMLElement).getByText("Succeeded")).toBeInTheDocument();
    expect(within(eventRows[1] as HTMLElement).getByText("Failed")).toBeInTheDocument();
    expect(within(eventRows[2] as HTMLElement).getByText("Interrupted")).toBeInTheDocument();
    expect(within(eventRows[3] as HTMLElement).getByText("Unknown result")).toBeInTheDocument();
  });
});
