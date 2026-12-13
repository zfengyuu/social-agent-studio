import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IntegrationsPage from "./IntegrationsPage";
import { renderWithLocale } from "@/test/i18n-test-utils";
import i18n from "@/i18n";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const workspaceId = "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f";
const model = {
  providerKey: "openai",
  modelId: "gpt-5.4-mini",
  displayName: "GPT-5.4 mini",
  maxOutputTokens: 16,
};
const connectedUsage = {
  modelId: model.modelId,
  inputTokens: 12,
  outputTokens: 2,
  totalTokens: 14,
  latencyMs: 321,
  createdAt: "2026-12-12T12:00:00.000Z",
};

function setup(options: {
  workspace?: { id: string } | null;
  keyState?: "saved" | "missing" | "unavailable";
  initiallyConfigured?: boolean;
  result?: { status: string; usage: typeof connectedUsage | null };
} = {}) {
  let keyState = options.keyState ?? "saved";
  let configuration = options.initiallyConfigured
    ? {
        providerKey: "openai",
        modelId: model.modelId,
        displayName: model.displayName,
        lastTestState: "not_tested",
        lastTestAt: null,
      }
    : null;
  let usage: typeof connectedUsage[] = [];
  const result = options.result ?? { status: "connected", usage: connectedUsage };
  invokeMock.mockImplementation(async (command) => {
    if (command === undefined) return undefined as never;
    if (command === "get_selected_workspace") return (options.workspace === undefined
      ? { id: workspaceId }
      : options.workspace) as never;
    if (command === "list_ai_models") return [model] as never;
    if (command === "get_ai_provider_configuration") return configuration as never;
    if (command === "list_ai_provider_usage") return usage as never;
    if (command === "get_ai_provider_key_status") return { state: keyState } as never;
    if (command === "save_ai_provider_key") {
      keyState = "saved";
      return { state: keyState } as never;
    }
    if (command === "configure_ai_provider") {
      configuration = {
        providerKey: "openai",
        modelId: model.modelId,
        displayName: model.displayName,
        lastTestState: "not_tested",
        lastTestAt: null,
      };
      return configuration as never;
    }
    if (command === "test_ai_provider") {
      configuration = { ...configuration!, lastTestState: result.status };
      usage = result.usage ? [result.usage] : [];
      return result as never;
    }
    throw new Error(`Unexpected command: ${String(command)}`);
  });
}

describe("IntegrationsPage", () => {
  beforeEach(() => invokeMock.mockReset());

  it("saves a curated model and runs only after the explicit charge-labeled test action", async () => {
    setup();
    render(<IntegrationsPage />);

    expect(await screen.findByRole("heading", { name: "Integrations" })).toBeInTheDocument();
    expect(screen.getByText(/fixed probe with no workspace content/i)).toBeInTheDocument();
    expect(screen.getByText(/may incur a small token charge/i)).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("test_ai_provider", expect.anything());

    const saveButton = screen.getByRole("button", { name: "Save provider and model" });
    await waitFor(() => expect(saveButton).toBeEnabled());
    fireEvent.click(saveButton);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("configure_ai_provider", {
      workspaceId,
      providerKey: "openai",
      modelId: model.modelId,
    }));
    const testButton = await screen.findByRole("button", { name: "Test connection (may incur token charges)" });
    fireEvent.click(testButton);

    expect(await screen.findByText("The connection test succeeded. Only token counts and latency were saved.")).toBeInTheDocument();
    expect(await screen.findByText(/14 tokens \(12 input, 2 output\)/)).toBeInTheDocument();
    expect(screen.getByText(/321 ms/)).toBeInTheDocument();
    expect(screen.queryByText(/private-output-canary|secret-canary/)).not.toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("test_ai_provider", { workspaceId });
  });

  it("localizes provider guidance and keeps the external test explicitly gated", async () => {
    setup({ initiallyConfigured: true });
    await renderWithLocale(<IntegrationsPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Tích hợp" })).toBeInTheDocument();
    const testButton = await screen.findByRole("button", { name: "Kiểm tra kết nối (có thể phát sinh phí token)" });
    await waitFor(() => expect(testButton).toBeEnabled());
    expect(screen.getByText(/chỉ gửi yêu cầu kiểm tra cố định, không chứa nội dung không gian làm việc/i)).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("test_ai_provider", { workspaceId });
  });

  it("retranslates a safe save error when the UI locale changes", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === undefined) return undefined as never;
      if (command === "get_selected_workspace") return { id: workspaceId } as never;
      if (command === "list_ai_models") return [model] as never;
      if (command === "get_ai_provider_configuration") return null as never;
      if (command === "list_ai_provider_usage") return [] as never;
      if (command === "get_ai_provider_key_status") return { state: "missing" } as never;
      if (command === "configure_ai_provider") throw new Error("private provider and workspace details");
      throw new Error(`Unexpected command: ${String(command)}`);
    });
    render(<IntegrationsPage />);

    const saveButton = await screen.findByRole("button", { name: "Save provider and model" });
    await waitFor(() => expect(saveButton).toBeEnabled());
    fireEvent.click(saveButton);
    expect(await screen.findByText("The AI provider selection could not be saved.")).toBeInTheDocument();
    await i18n.changeLanguage("vi");
    expect(await screen.findByText("Không thể lưu lựa chọn nhà cung cấp AI.")).toBeInTheDocument();
    expect(screen.queryByText(/private provider and workspace details/)).not.toBeInTheDocument();
  });

  it("keeps the test disabled until the Keychain key has been saved and clears the entry field", async () => {
    setup({ keyState: "missing" });
    render(<IntegrationsPage />);
    const saveModel = await screen.findByRole("button", { name: "Save provider and model" });
    await waitFor(() => expect(saveModel).toBeEnabled());
    fireEvent.click(saveModel);
    const testButton = await screen.findByRole("button", { name: "Test connection (may incur token charges)" });
    expect(testButton).toBeDisabled();

    const keyInput = screen.getByLabelText("AI provider API key");
    fireEvent.change(keyInput, { target: { value: "private-key-canary" } });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(keyInput).toHaveValue(""));
    await waitFor(() => expect(testButton).toBeEnabled());
    expect(screen.queryByDisplayValue("private-key-canary")).not.toBeInTheDocument();
  });

  it("shows fixed invalid-key guidance without exposing raw provider errors", async () => {
    setup({
      initiallyConfigured: true,
      result: { status: "invalid_key", usage: null },
    });
    render(<IntegrationsPage />);
    const testButton = await screen.findByRole("button", { name: "Test connection (may incur token charges)" });
    await waitFor(() => expect(testButton).toBeEnabled());
    fireEvent.click(testButton);
    expect(await screen.findByText("OpenAI rejected the saved key. Check it in Keychain and try again.")).toBeInTheDocument();
    expect(screen.queryByText(/raw provider error|private-key-canary/)).not.toBeInTheDocument();
  });

  it("explains that a timed-out provider request may still have been processed", async () => {
    setup({
      initiallyConfigured: true,
      result: { status: "timeout", usage: null },
    });
    render(<IntegrationsPage />);
    const testButton = await screen.findByRole("button", { name: "Test connection (may incur token charges)" });
    await waitFor(() => expect(testButton).toBeEnabled());
    fireEvent.click(testButton);
    expect(await screen.findByText("The request timed out and may still have been processed. No automatic retry was sent.")).toBeInTheDocument();
  });

  it("shows an empty-workspace state without querying provider or key data", async () => {
    setup({ workspace: null });
    render(<IntegrationsPage />);
    expect(await screen.findByText("Select a workspace before configuring an AI provider.")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("list_ai_models", expect.anything());
    expect(invokeMock).not.toHaveBeenCalledWith("test_ai_provider", expect.anything());
  });
});
