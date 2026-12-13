import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppShell } from "@/components/app-shell";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { routeRegistry } from "@/routes/registry";
import { renderWithLocale } from "@/test/i18n-test-utils";

const settingsRoute = routeRegistry.find((route) => route.path === "/settings");

async function renderShell(locale: "vi" | "en") {
  if (!settingsRoute) throw new Error("Settings route must be registered");
  return renderWithLocale(
    <ThemeProvider>
      <TooltipProvider>
        <AppShell route={settingsRoute}><p>Settings content</p></AppShell>
      </TooltipProvider>
    </ThemeProvider>,
    locale,
  );
}

describe("localized application shell", () => {
  it.each([
    ["vi", "Điều hướng chính", "Tổng quan", "Cài đặt", "Mở tìm kiếm trang", "Tìm kiếm trang", "Tìm theo tên, nhóm, đường dẫn hoặc mã tính năng", "Hệ thống", "Bản xem trước"],
    ["en", "Main navigation", "Dashboard", "Settings", "Open route search", "Search routes", "Search by name, group, route or feature ID", "System", "Preview"],
  ] as const)("localizes shell controls and route metadata in %s", async (locale, navigationName, dashboard, settings, openSearch, searchTitle, searchPlaceholder, systemGroup, preview) => {
    await renderShell(locale);
    const navigation = screen.getByRole("navigation", { name: navigationName });
    expect(within(navigation).getByRole("link", { name: dashboard })).toHaveAttribute("href", "#/");
    expect(screen.getByRole("button", { name: systemGroup })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("navigation", { name: locale === "vi" ? "Đường dẫn trang" : "Breadcrumb" })).toHaveTextContent(settings);
    expect(screen.getByRole("button", { name: openSearch })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: locale === "vi" ? "Chuyển ngôn ngữ sang Tiếng Anh" : "Switch language to Vietnamese" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: openSearch }));
    const dialog = screen.getByRole("dialog", { name: searchTitle });
    const input = within(dialog).getByRole("textbox", { name: searchTitle });
    expect(input).toHaveAttribute("placeholder", searchPlaceholder);
    fireEvent.change(input, { target: { value: locale === "vi" ? "Tổng quan" : "Dashboard" } });
    expect(within(dialog).getByRole("link", { name: new RegExp(dashboard) })).toHaveAttribute("href", "#/");

    fireEvent.change(input, { target: { value: "/ads" } });
    expect(within(dialog).getByRole("link", { name: new RegExp(locale === "vi" ? "Quảng cáo" : "Ads") })).toHaveAttribute("href", "#/ads");
    expect(within(dialog).getByText(preview)).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "F00-07" } });
    expect(within(dialog).getByRole("link", { name: new RegExp(locale === "vi" ? "Chẩn đoán" : "Diagnostics") })).toHaveAttribute("href", "#/diagnostics");
  });

  it.each([
    ["vi", "Không tìm thấy trang phù hợp."],
    ["en", "No routes found."],
  ] as const)("localizes the empty route-search state in %s", async (locale, emptyMessage) => {
    await renderShell(locale);
    fireEvent.click(screen.getByRole("button", { name: locale === "vi" ? "Mở tìm kiếm trang" : "Open route search" }));
    const input = screen.getByRole("textbox", { name: locale === "vi" ? "Tìm kiếm trang" : "Search routes" });
    fireEvent.change(input, { target: { value: "no-such-route" } });
    expect(screen.getByRole("status")).toHaveTextContent(emptyMessage);
  });

  it.each([
    ["vi", "Bật/tắt điều hướng", "Điều hướng chính", "Duyệt các trang trong ứng dụng."],
    ["en", "Toggle navigation", "Main navigation", "Browse application pages."],
  ] as const)("localizes the mobile navigation sheet name and description in %s", async (locale, toggleName, navigationTitle, navigationDescription) => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    try {
      await renderShell(locale);
      fireEvent.click(screen.getByRole("button", { name: toggleName }));
      const dialog = await screen.findByRole("dialog", { name: navigationTitle });
      expect(dialog).toHaveAccessibleDescription(navigationDescription);
      expect(within(dialog).getByRole("navigation", { name: navigationTitle })).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    }
  });

  it("switches shell, theme, route search, and accessible names without a reload", async () => {
    await renderShell("vi");
    fireEvent.click(screen.getByRole("button", { name: "Chuyển ngôn ngữ sang Tiếng Anh" }));

    await waitFor(() => {
      expect(document.documentElement.lang).toBe("en");
      expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Open route search" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Switch to dark theme" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Switch language to Vietnamese" })).toHaveTextContent("EN");
    });
  });
});
