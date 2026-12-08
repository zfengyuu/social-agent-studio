import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import SecretSettingsPanel from "./SecretSettingsPanel";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

describe("SecretSettingsPanel", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
  });

  it("masks a missing key, clears the entry after save, and renders status only", async () => {
    const canary = "provider-key-canary-never-store-or-render";
    invokeMock
      .mockResolvedValueOnce({ state: "missing" } as never)
      .mockResolvedValueOnce({ state: "saved", secret: canary, secretRef: "must-not-render" } as never);
    render(<SecretSettingsPanel workspaceId="workspace-a" />);

    expect(await screen.findByText("Missing")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("get_ai_provider_key_status", {
      workspaceId: "workspace-a",
    });
    const input = screen.getByLabelText("AI provider API key");
    expect(input).toHaveAttribute("type", "password");
    fireEvent.change(input, { target: { value: canary } });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));

    await waitFor(() => expect(input).toHaveValue(""));
    expect(invokeMock).toHaveBeenCalledWith("save_ai_provider_key", {
      apiKey: canary,
      workspaceId: "workspace-a",
    });
    expect(await screen.findByText("Saved in macOS Keychain")).toBeInTheDocument();
    expect(screen.queryByText(canary)).not.toBeInTheDocument();
    expect(screen.queryByText("must-not-render")).not.toBeInTheDocument();
    expect(localStorage.length).toBe(0);
  });

  it("shows unavailable status and redacts unexpected backend errors", async () => {
    const canary = "private-key-in-error-canary";
    invokeMock
      .mockResolvedValueOnce({ state: "unavailable" } as never)
      .mockRejectedValueOnce({ message: canary } as never);
    render(<SecretSettingsPanel workspaceId="workspace-a" />);

    expect(await screen.findByText("Keychain unavailable")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("AI provider API key"), {
      target: { value: "new-provider-key" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The key could not be saved. Check Keychain status and retry.",
    );
    expect(screen.queryByText(canary)).not.toBeInTheDocument();
  });

  it("requires explicit confirmation before removing a saved key", async () => {
    invokeMock
      .mockResolvedValueOnce({ state: "saved" } as never)
      .mockResolvedValueOnce({ state: "missing" } as never);
    render(<SecretSettingsPanel workspaceId="workspace-a" />);

    expect(await screen.findByText("Saved in macOS Keychain")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove key" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm removal" }));

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("remove_ai_provider_key", {
        workspaceId: "workspace-a",
      }),
    );
    expect(await screen.findByText("Missing")).toBeInTheDocument();
  });

  it("does not request or show key status without a selected workspace", async () => {
    render(<SecretSettingsPanel workspaceId={null} />);

    expect(screen.getByText("Select a workspace before adding a provider key.")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("clears an unsaved password entry when the selected workspace changes", async () => {
    invokeMock
      .mockResolvedValueOnce({ state: "missing" } as never)
      .mockResolvedValueOnce({ state: "missing" } as never);
    const { rerender } = render(<SecretSettingsPanel workspaceId="workspace-a" />);

    const input = await screen.findByLabelText("AI provider API key");
    await screen.findByText("Missing");
    fireEvent.change(input, { target: { value: "temporary-workspace-a-key" } });
    expect(input).toHaveValue("temporary-workspace-a-key");

    rerender(<SecretSettingsPanel workspaceId="workspace-b" />);

    await waitFor(() => expect(input).toHaveValue(""));
    expect(screen.queryByText("temporary-workspace-a-key")).not.toBeInTheDocument();
  });
});
