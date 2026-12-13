import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import WorkspaceSettingsPage from "./WorkspaceSettingsPage";
import { LanguageSwitcher } from "@/components/language-switcher";
import { renderWithLocale } from "@/test/i18n-test-utils";
import i18n from "@/i18n";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const databaseInfo = {
  path: "/Users/test/Library/Application Support/social-agent-studio.sqlite3",
  schemaVersion: 4,
  journalMode: "wal",
};

const workspaceA = {
  id: "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
  name: "Workspace A",
  timezone: "Asia/Ho_Chi_Minh",
  contentLanguage: "vi",
};

const workspaceB = {
  id: "06fd34be-af58-4a93-9288-01fb25b39b9a",
  name: "Workspace B",
  timezone: "Asia/Tokyo",
  contentLanguage: "en",
};

describe("WorkspaceSettingsPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("shows an empty state and the read-only local database path", async () => {
    invokeMock
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce(null as never)
      .mockResolvedValueOnce(databaseInfo as never);
    render(<WorkspaceSettingsPage />);

    expect(
      await screen.findByRole("heading", { name: "Workspace settings" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Create your first workspace to get started."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Database location")).toHaveValue(
      databaseInfo.path,
    );
    expect(screen.getByLabelText("Database location")).toHaveAttribute(
      "readonly",
    );
  });

  it("creates a workspace with the defaults and shows it as selected", async () => {
    const created = {
      ...workspaceA,
      name: "New workspace",
      timezone: "Asia/Ho_Chi_Minh",
      contentLanguage: "vi",
    };
    invokeMock
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce(null as never)
      .mockResolvedValueOnce(databaseInfo as never)
      .mockResolvedValueOnce(created as never)
      .mockResolvedValueOnce({ state: "missing" } as never);
    render(<WorkspaceSettingsPage />);

    await screen.findByRole("button", { name: "Create workspace" });
    expect(screen.getByLabelText("Workspace name")).toHaveValue(
      "New workspace",
    );
    expect(screen.getByLabelText("Timezone (IANA)")).toHaveValue(
      "Asia/Ho_Chi_Minh",
    );
    expect(screen.getByLabelText("Default content language")).toHaveValue("vi");
    fireEvent.click(screen.getByRole("button", { name: "Create workspace" }));

    expect(await screen.findByLabelText("Current workspace")).toHaveValue(
      created.id,
    );
    expect(
      screen.getByRole("option", { name: "New workspace" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Timezone (IANA)")).toHaveValue(
      "Asia/Ho_Chi_Minh",
    );
  });

  it("loads another workspace's own settings after switching selection", async () => {
    invokeMock.mockImplementation(async (command, args) => {
      const payload = args as { workspaceId?: string } | undefined;
      if (command === "list_workspaces")
        return [
          { id: workspaceA.id, name: workspaceA.name, isSelected: true },
          { id: workspaceB.id, name: workspaceB.name, isSelected: false },
        ] as never;
      if (command === "get_selected_workspace") return workspaceA as never;
      if (command === "get_database_info") return databaseInfo as never;
      if (command === "get_ai_provider_key_status")
        return { state: "missing" } as never;
      if (
        command === "select_workspace" &&
        payload?.workspaceId === workspaceB.id
      )
        return workspaceB as never;
      throw new Error(`Unexpected workspace command ${command}`);
    });
    render(<WorkspaceSettingsPage />);

    const selector = await screen.findByLabelText("Current workspace");
    fireEvent.change(selector, { target: { value: workspaceB.id } });

    await waitFor(() => {
      expect(screen.getByLabelText("Timezone (IANA)")).toHaveValue(
        "Asia/Tokyo",
      );
      expect(screen.getByLabelText("Default content language")).toHaveValue(
        "en",
      );
    });
    expect(invokeMock).toHaveBeenCalledWith("select_workspace", {
      workspaceId: workspaceB.id,
    });
  });

  it("shows timezone validation errors without claiming settings were saved", async () => {
    invokeMock
      .mockResolvedValueOnce([
        { id: workspaceA.id, name: workspaceA.name, isSelected: true },
      ] as never)
      .mockResolvedValueOnce(workspaceA as never)
      .mockResolvedValueOnce(databaseInfo as never)
      .mockResolvedValueOnce({ state: "missing" } as never)
      .mockRejectedValueOnce({
        code: "invalid_timezone",
        message: "raw detail that must not be shown",
        retryable: false,
      } as never);
    render(<WorkspaceSettingsPage />);

    await screen.findByLabelText("Timezone (IANA)");
    fireEvent.change(screen.getByLabelText("Timezone (IANA)"), {
      target: { value: "Mars/Olympus_Mons" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose a valid IANA timezone.",
    );
    expect(
      screen.queryByText("Workspace settings saved."),
    ).not.toBeInTheDocument();
  });

  it("saves the selected workspace's language and timezone", async () => {
    const saved = {
      ...workspaceA,
      timezone: "Europe/London",
      contentLanguage: "en",
    };
    invokeMock
      .mockResolvedValueOnce([
        { id: workspaceA.id, name: workspaceA.name, isSelected: true },
      ] as never)
      .mockResolvedValueOnce(workspaceA as never)
      .mockResolvedValueOnce(databaseInfo as never)
      .mockResolvedValueOnce({ state: "missing" } as never)
      .mockResolvedValueOnce(saved as never);
    render(<WorkspaceSettingsPage />);

    await screen.findByLabelText("Timezone (IANA)");
    fireEvent.change(screen.getByLabelText("Timezone (IANA)"), {
      target: { value: "Europe/London" },
    });
    fireEvent.change(screen.getByLabelText("Default content language"), {
      target: { value: "en" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    expect(await screen.findByText("Workspace settings saved.")).toBeInTheDocument();
    expect(screen.getByLabelText("Timezone (IANA)")).toHaveValue(
      "Europe/London",
    );
    expect(screen.getByLabelText("Default content language")).toHaveValue("en");
  });

  it("retranslates a saved settings notice when the UI locale changes", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "list_workspaces") return [{ id: workspaceA.id, name: workspaceA.name, isSelected: true }] as never;
      if (command === "get_selected_workspace") return workspaceA as never;
      if (command === "get_database_info") return databaseInfo as never;
      if (command === "get_ai_provider_key_status") return { state: "missing" } as never;
      if (command === "update_selected_workspace_settings") return workspaceA as never;
      throw new Error(`Unexpected workspace command ${String(command)}`);
    });
    render(<WorkspaceSettingsPage />);

    await screen.findByLabelText("Timezone (IANA)");
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Workspace settings saved.")).toBeInTheDocument();

    await i18n.changeLanguage("vi");
    expect(await screen.findByText("Đã lưu cài đặt không gian làm việc.")).toBeInTheDocument();
  });

  it("does not expose unexpected load error details", async () => {
    invokeMock
      .mockRejectedValueOnce({
        message: "private SQL and stored workspace value",
      })
      .mockResolvedValueOnce(null as never)
      .mockResolvedValueOnce(databaseInfo as never);
    render(<WorkspaceSettingsPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Workspace data is unavailable.",
    );
    expect(screen.queryByText(/private SQL/)).not.toBeInTheDocument();
  });

  it("keeps workspace content language independent from the live UI locale", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "list_workspaces") return [{ id: workspaceA.id, name: workspaceA.name, isSelected: true }] as never;
      if (command === "get_selected_workspace") return workspaceA as never;
      if (command === "get_database_info") return databaseInfo as never;
      if (command === "get_ai_provider_key_status") return { state: "missing" } as never;
      throw new Error(`Unexpected command ${String(command)}`);
    });
    await renderWithLocale(<><LanguageSwitcher /><WorkspaceSettingsPage /></>, "vi");

    expect(await screen.findByRole("heading", { name: "Cài đặt không gian làm việc" })).toBeInTheDocument();
    expect(screen.getByLabelText("Ngôn ngữ nội dung mặc định")).toHaveValue("vi");
    fireEvent.click(screen.getByRole("button", { name: "Chuyển ngôn ngữ sang Tiếng Anh" }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Workspace settings" })).toBeInTheDocument();
      expect(screen.getByLabelText("Default content language")).toHaveValue("vi");
    });
    expect(invokeMock).not.toHaveBeenCalledWith("update_selected_workspace_settings", expect.anything());
  });
});
