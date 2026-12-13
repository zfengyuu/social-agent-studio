import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import DiagnosticsPage from "./DiagnosticsPage";
import { renderWithLocale } from "@/test/i18n-test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

const healthyReport = {
  appVersion: "0.1.0",
  operatingSystem: "macos",
  architecture: "aarch64",
  database: { status: "available", schemaVersion: 4, journalMode: "wal" },
};

describe("DiagnosticsPage", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it("shows local database health and copies only the received allowlisted report", async () => {
    invokeMock.mockResolvedValueOnce({
      ...healthyReport,
      path: "/Users/private/local.sqlite3",
      workspaceName: "private workspace",
      apiKey: "private-token-canary",
    } as never);
    render(<DiagnosticsPage />);

    expect(await screen.findByText("Database available")).toBeInTheDocument();
    expect(screen.getByText("Schema version 4")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));

    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        JSON.stringify(healthyReport, null, 2),
      ),
    );
    expect(await screen.findByText("Diagnostics copied."))
      .toBeInTheDocument();
    expect(invokeMock).toHaveBeenCalledWith("get_diagnostics");
  });

  it("localizes database health labels while preserving technical values", async () => {
    invokeMock.mockResolvedValueOnce(healthyReport as never);
    await renderWithLocale(<DiagnosticsPage />, "vi");

    expect(await screen.findByRole("heading", { name: "Chẩn đoán" })).toBeInTheDocument();
    expect(screen.getByText("Cơ sở dữ liệu hoạt động")).toBeInTheDocument();
    expect(screen.getByText("Phiên bản lược đồ 4")).toBeInTheDocument();
    expect(screen.getByText("WAL")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sao chép chẩn đoán" })).toBeInTheDocument();
  });

  it("shows an actionable unavailable state and retries without exposing backend details", async () => {
    invokeMock
      .mockResolvedValueOnce({ ...healthyReport, database: { status: "unavailable" } } as never)
      .mockResolvedValueOnce(healthyReport as never);
    render(<DiagnosticsPage />);

    expect(
      await screen.findByText(/cannot access its local database/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry database" }));

    expect(await screen.findByText("Database available")).toBeInTheDocument();
    expect(invokeMock).toHaveBeenNthCalledWith(2, "retry_database");
  });

  it("keeps a selectable report when clipboard permission is unavailable", async () => {
    const clipboard = vi.mocked(navigator.clipboard.writeText);
    clipboard.mockRejectedValueOnce(new Error("permission text with private detail"));
    invokeMock.mockResolvedValueOnce(healthyReport as never);
    render(<DiagnosticsPage />);

    await screen.findByText("Database available");
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));

    const report = await screen.findByLabelText("Redacted diagnostics report");
    expect(report).toHaveValue(JSON.stringify(healthyReport, null, 2));
    expect(screen.getByRole("alert")).toHaveTextContent(/copy this redacted report manually/i);
    expect(screen.queryByText("permission text with private detail")).not.toBeInTheDocument();
  });

  it("redacts unknown diagnostics errors", async () => {
    invokeMock.mockRejectedValueOnce({ message: "private-key-token-canary" } as never);
    render(<DiagnosticsPage />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Diagnostics could not be loaded. Retry.",
    );
    expect(screen.queryByText("private-key-token-canary")).not.toBeInTheDocument();
  });
});
