import { screen } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProfileDetailsPage from "./ProfileDetailsPage";
import { renderWithLocale } from "@/test/i18n-test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const profile = {
  id: "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
  name: "Market team",
  status: "active" as const,
  archivedAt: null,
  createdAt: "2026-12-10T10:00:00.000Z",
  updatedAt: "2026-12-11T10:00:00.000Z",
  notes: "User-entered private note",
  folderName: "Retail",
  tags: ["launch-q4"],
};

describe("ProfileDetailsPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_profile_browser_status") return { browserStatus: "closed", ownerLabel: null, controlMode: null } as never;
      if (command === "get_profile_detail") return profile as never;
      if (command === "list_social_accounts" || command === "list_social_identities" || command === "list_identity_targets"
        || command === "list_profile_incidents" || command === "list_profile_session_history" || command === "list_profile_evidence") return [] as never;
      throw new Error(`Unexpected command ${String(command)}`);
    });
  });

  it("localizes profile sections while preserving profile names, tags and notes", async () => {
    await renderWithLocale(<ProfileDetailsPage profileId={profile.id} />, "vi");

    expect(await screen.findByRole("heading", { name: "Market team" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tổ chức" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ghi chú" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Trung tâm sự cố" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Lịch sử phiên trình duyệt" })).toBeInTheDocument();
    expect(screen.getByText("Retail")).toBeInTheDocument();
    expect(screen.getByText("launch-q4")).toBeInTheDocument();
    expect(screen.getByLabelText("Ghi chú cho Market team")).toHaveValue("User-entered private note");
    expect(invokeMock).not.toHaveBeenCalledWith("update_profile_notes", expect.anything());
  });

  it("shows English controls while keeping profile data in its stored form", async () => {
    await renderWithLocale(<ProfileDetailsPage profileId={profile.id} />, "en");

    expect(await screen.findByRole("heading", { name: "Market team" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Organization" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Notes" })).toBeInTheDocument();
    expect(screen.getByText("Retail")).toBeInTheDocument();
    expect(screen.getByText("launch-q4")).toBeInTheDocument();
    expect(screen.getByLabelText("Notes for Market team")).toHaveValue("User-entered private note");
    expect(invokeMock).not.toHaveBeenCalledWith("update_profile_notes", expect.anything());
  });
});
