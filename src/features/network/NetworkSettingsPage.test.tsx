import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import NetworkSettingsPage from "./NetworkSettingsPage";
import { renderWithLocale } from "@/test/i18n-test-utils";
import i18n from "@/i18n";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);
const workspaceId = "11111111-1111-4111-8111-111111111111";
const config = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Office",
  protocol: "http" as const,
  host: "proxy.example.com",
  port: 8080,
  location: "HQ",
  credentialsSaved: false,
  lastTestAt: null,
  lastTestState: null,
  lastTestLatencyMs: null,
  assignedProfileIds: [],
};
const profile = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "Studio",
  status: "active" as const,
};

function setupMock() {
  let configs = [config];
  invokeMock.mockImplementation(async (command, args) => {
    if (command === "get_selected_workspace") return { id: workspaceId } as never;
    if (command === "list_network_configs") return { configs, credentialCleanupPending: false } as never;
    if (command === "list_profiles") return [profile] as never;
    if (command === "create_network_config") {
      const commandArgs = typeof args === "object" && args !== null && !Array.isArray(args)
        && typeof (args as Record<string, unknown>).input === "object"
        && (args as Record<string, unknown>).input !== null
        ? (args as { input: Record<string, unknown> }).input
        : {};
      configs = [{ ...config, name: String(commandArgs.name ?? "New proxy"), credentialsSaved: Boolean(commandArgs.username) }];
      return configs[0] as never;
    }
    if (command === "test_network_config") return { connected: false, latencyMs: null } as never;
    return undefined as never;
  });
}

describe("NetworkSettingsPage", () => {
  beforeEach(() => invokeMock.mockReset());

  it("loads workspace proxies and explains the explicit connectivity test", async () => {
    setupMock();
    render(<NetworkSettingsPage />);

    expect(await screen.findByRole("heading", { name: "Network settings" })).toBeInTheDocument();
    expect(await screen.findByText("proxy.example.com:8080 · HQ")).toBeInTheDocument();
    expect(screen.getByText(/only after you select Test connection/)).toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("list_network_configs", { workspaceId });
  });

  it("localizes network controls and keeps configured proxy data intact", async () => {
    setupMock();
    await renderWithLocale(<NetworkSettingsPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Cài đặt mạng" })).toBeInTheDocument();
    expect(await screen.findByText("proxy.example.com:8080 · HQ")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Kiểm tra kết nối" })).toBeInTheDocument();
    expect(screen.getByLabelText("Tên")).toBeInTheDocument();
    expect(screen.getByLabelText("Mật khẩu")).toHaveAttribute("type", "password");
  });

  it("retranslates a connection result when the UI locale changes", async () => {
    setupMock();
    render(<NetworkSettingsPage />);
    await screen.findByText("proxy.example.com:8080 · HQ");
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText("Connection failed. Check the proxy settings and try again.")).toBeInTheDocument();

    await i18n.changeLanguage("vi");
    expect(await screen.findByText("Kết nối thất bại. Hãy kiểm tra cài đặt proxy rồi thử lại.")).toBeInTheDocument();
  });

  it("stores HTTPS credentials through the command then clears both entry fields", async () => {
    setupMock();
    render(<NetworkSettingsPage />);
    await screen.findByText("proxy.example.com:8080 · HQ");

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Private HTTPS" } });
    fireEvent.change(screen.getByLabelText("Protocol"), { target: { value: "https" } });
    fireEvent.change(screen.getByLabelText("Proxy host"), { target: { value: "secure.example.com" } });
    fireEvent.change(screen.getByLabelText("Port"), { target: { value: "443" } });
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "proxy-user" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "proxy-secret-canary" } });
    fireEvent.click(screen.getByRole("button", { name: "Save proxy" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("create_network_config", { input: expect.objectContaining({
        workspaceId,
        protocol: "https",
        username: "proxy-user",
        password: "proxy-secret-canary",
      }) });
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Username")).toHaveValue("");
      expect(screen.getByLabelText("Password")).toHaveValue("");
    });
    expect(await screen.findByRole("heading", { level: 3, name: "Private HTTPS" })).toBeInTheDocument();
    expect(screen.getByText("Keychain credentials saved")).toBeInTheDocument();
  });

  it("records a failed explicit check and reports profile session assignment rejection safely", async () => {
    setupMock();
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return { id: workspaceId } as never;
      if (command === "list_network_configs") return { configs: [config], credentialCleanupPending: false } as never;
      if (command === "list_profiles") return [profile] as never;
      if (command === "test_network_config") return { connected: false, latencyMs: null } as never;
      if (command === "set_profile_network_config") throw { code: "network_profile_active" };
      return undefined as never;
    });
    render(<NetworkSettingsPage />);
    await screen.findByText("proxy.example.com:8080 · HQ");
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    expect(await screen.findByText("Connection failed. Check the proxy settings and try again.")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Proxy for Studio" }), {
      target: { value: config.id },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Close the assigned browser profile before changing its network configuration.");
    expect(invokeMock).toHaveBeenCalledWith("test_network_config", { workspaceId, configId: config.id });
  });

  it("shows the empty selection state when no workspace is selected", async () => {
    invokeMock.mockResolvedValue(null as never);
    render(<NetworkSettingsPage />);

    expect(await screen.findByText("Select a workspace before managing network settings.")).toBeInTheDocument();
  });

  it("reports queued credential cleanup even when no proxy remains", async () => {
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return { id: workspaceId } as never;
      if (command === "list_network_configs") {
        return { configs: [], credentialCleanupPending: true } as never;
      }
      if (command === "list_profiles") return [profile] as never;
      return undefined as never;
    });
    render(<NetworkSettingsPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The proxy change completed, but Keychain credential cleanup is still pending.",
    );
    expect(await screen.findByText("No proxy configurations yet.")).toBeInTheDocument();
  });

  it("warns after a committed edit when Keychain cleanup remains pending", async () => {
    let configs = [config];
    let cleanupPending = false;
    invokeMock.mockImplementation(async (command) => {
      if (command === "get_selected_workspace") return { id: workspaceId } as never;
      if (command === "list_network_configs") {
        return { configs, credentialCleanupPending: cleanupPending } as never;
      }
      if (command === "list_profiles") return [profile] as never;
      if (command === "update_network_config") {
        configs = [{ ...config, host: "updated.example.com" }];
        cleanupPending = true;
        return { config: configs[0], credentialCleanupPending: true } as never;
      }
      return undefined as never;
    });
    render(<NetworkSettingsPage />);
    await screen.findByText("proxy.example.com:8080 · HQ");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Proxy host"), {
      target: { value: "updated.example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The proxy change completed, but Keychain credential cleanup is still pending.",
    );
    expect(await screen.findByText("updated.example.com:8080 · HQ")).toBeInTheDocument();
  });
});
