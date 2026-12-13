import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileEvidencePanel } from "@/features/profiles/ProfileEvidencePanel";
import { renderWithLocale } from "@/test/i18n-test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

const evidence = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  profileId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  sourceUrl: "https://www.facebook.com/post?story_fbid=9",
  title: "Fixture page",
  httpStatus: 200,
  completeness: "complete",
  capturedAt: "2026-12-11T00:00:00.000Z",
  expiresAt: "2027-01-10T00:00:00.000Z",
  byteSize: 128,
  available: true,
};

describe("ProfileEvidencePanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invokeMock.mockImplementation(async (command) => {
      if (command === "list_profile_evidence") return [];
      if (command === "capture_profile_evidence") return evidence;
      if (command === "get_profile_evidence_preview") return "data:image/png;base64,abc";
      if (command === "delete_profile_evidence") return { cleanupPending: true };
      throw new Error(`Unexpected command: ${command}`);
    });
  });

  it("requires a fresh privacy warning before every explicit capture", async () => {
    render(<ProfileEvidencePanel profileId={evidence.profileId} canCapture />);
    await screen.findByText("No screenshots saved for this profile.");

    fireEvent.click(screen.getByRole("button", { name: "Capture screenshot" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/may contain names, messages, or other personal data/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/stored locally/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/not automatically redacted/i);
    fireEvent.click(screen.getByRole("button", { name: "Capture and save locally" }));

    expect(await screen.findByText("Fixture page")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("capture_profile_evidence", {
      profileId: evidence.profileId,
    });

    fireEvent.click(screen.getByRole("button", { name: "Capture screenshot" }));
    expect(screen.getByRole("button", { name: "Capture and save locally" })).toBeInTheDocument();
  });

  it("previews available evidence and confirms deletion while reporting queued cleanup", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "list_profile_evidence") return [evidence];
      if (command === "get_profile_evidence_preview") return "data:image/png;base64,abc";
      if (command === "delete_profile_evidence") return { cleanupPending: true };
      throw new Error(`Unexpected command: ${command}`);
    });
    render(<ProfileEvidencePanel profileId={evidence.profileId} canCapture={false} />);
    const card = await screen.findByRole("article", { name: "Fixture page" });

    fireEvent.click(within(card).getByRole("button", { name: "Show screenshot" }));
    expect(await within(card).findByRole("img", { name: "Screenshot of Fixture page" })).toHaveAttribute(
      "src",
      "data:image/png;base64,abc",
    );

    fireEvent.click(within(card).getByRole("button", { name: "Delete screenshot" }));
    fireEvent.click(within(card).getByRole("button", { name: "Confirm delete" }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("delete_profile_evidence", {
      profileId: evidence.profileId,
      evidenceId: evidence.id,
    }));
    expect(await screen.findByText(/file cleanup is pending/i)).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Fixture page" })).not.toBeInTheDocument();
  });

  it("ignores a late evidence response after switching profiles", async () => {
    let resolveFirst!: (items: typeof evidence[]) => void;
    const firstProfileResponse = new Promise<typeof evidence[]>((resolve) => {
      resolveFirst = resolve;
    });
    invokeMock.mockImplementation(async (command, args) => {
      if (command !== "list_profile_evidence") throw new Error(`Unexpected command: ${command}`);
      const requestedProfileId = (args as { profileId: string }).profileId;
      return requestedProfileId === "profile-one" ? firstProfileResponse : [];
    });
    const { rerender } = render(
      <ProfileEvidencePanel profileId="profile-one" canCapture={false} />,
    );
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("list_profile_evidence", {
      profileId: "profile-one",
    }));

    rerender(<ProfileEvidencePanel profileId="profile-two" canCapture={false} />);
    expect(await screen.findByText("No screenshots saved for this profile.")).toBeInTheDocument();
    resolveFirst([evidence]);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("list_profile_evidence", {
      profileId: "profile-two",
    }));
    expect(screen.queryByRole("article", { name: "Fixture page" })).not.toBeInTheDocument();
  });

  it("localizes evidence controls without rewriting screenshot metadata", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "list_profile_evidence") return [evidence];
      if (command === "get_profile_evidence_preview") return "data:image/png;base64,abc";
      throw new Error(`Unexpected command: ${String(command)}`);
    });
    await renderWithLocale(<ProfileEvidencePanel profileId={evidence.profileId} canCapture={false} />, "vi");

    expect(await screen.findByRole("heading", { name: "Bằng chứng và ảnh chụp màn hình" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hiện ảnh chụp màn hình" })).toBeInTheDocument();
    expect(screen.getByText("Fixture page")).toBeInTheDocument();
    expect(screen.getByText(evidence.sourceUrl)).toBeInTheDocument();
  });
});
