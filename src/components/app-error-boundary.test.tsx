import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppErrorBoundary } from "./app-error-boundary";
import { renderWithLocale } from "@/test/i18n-test-utils";

function BrokenPage(): never {
  throw new Error("private render error with local path and token");
}

describe("AppErrorBoundary", () => {
  afterEach(() => vi.restoreAllMocks());

  it("hides thrown exception details and links to local diagnostics", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <AppErrorBoundary resetKey="broken">
        <BrokenPage />
      </AppErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("This page ran into a problem.");
    expect(screen.getByRole("link", { name: "Open Diagnostics" })).toHaveAttribute(
      "href",
      "#/diagnostics",
    );
    expect(screen.queryByText(/private render error/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/token/i)).not.toBeInTheDocument();
  });

  it("renders localized recovery copy without exposing the thrown exception", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await renderWithLocale(
      <AppErrorBoundary resetKey="broken">
        <BrokenPage />
      </AppErrorBoundary>,
      "vi",
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Đã xảy ra sự cố khi mở trang này.");
    expect(screen.getByRole("link", { name: "Mở chẩn đoán" })).toHaveAttribute("href", "#/diagnostics");
    expect(screen.queryByText(/private render error/i)).not.toBeInTheDocument();
  });
});
