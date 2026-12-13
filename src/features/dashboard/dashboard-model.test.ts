import { describe, expect, it } from "vitest";
import { projectDashboardSnapshot } from "./dashboard-model";

describe("projectDashboardSnapshot", () => {
  it("retains only the active count and five allowlisted activity fields", () => {
    const profiles = [
      { id: "profile-a", name: "Private profile A", status: "active" as const, archivedAt: null },
      { id: "profile-b", name: "Private profile B", status: "archived" as const, archivedAt: "2026-12-01T00:00:00.000Z" },
    ];
    const events = Array.from({ length: 6 }, (_, index) => ({
      id: `event-${index + 1}`,
      eventType: "run_finished",
      profileId: "profile-a",
      profileName: "Visible profile name",
      workspaceId: "workspace-a",
      batchId: "private-batch-id",
      batchName: "Private batch content",
      jobId: "private-job-id",
      jobRunId: "private-run-id",
      fromState: "running",
      toState: "succeeded",
      errorCode: null,
      occurredAt: "2026-12-13T09:00:00.000Z",
      durationMs: 1200,
      sourceUrl: "https://example.invalid/private-source",
    }));

    const snapshot = projectDashboardSnapshot(profiles, events);

    expect(snapshot.activeProfileCount).toBe(1);
    expect(snapshot.recentActivity).toHaveLength(5);
    expect(snapshot.recentActivity[0]).toEqual({
      id: "event-1",
      eventType: "run_finished",
      profileName: "Visible profile name",
      toState: "succeeded",
      occurredAt: "2026-12-13T09:00:00.000Z",
    });
    expect(Object.keys(snapshot.recentActivity[0] ?? {}).sort()).toEqual([
      "eventType",
      "id",
      "occurredAt",
      "profileName",
      "toState",
    ]);
  });
});
