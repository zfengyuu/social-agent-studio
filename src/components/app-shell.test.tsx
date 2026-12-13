import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { AppShell } from "@/components/app-shell";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { routeRegistry } from "@/routes/registry";

const settingsRoute = routeRegistry.find((route) => route.path === "/settings");

function renderAppShell() {
  if (!settingsRoute) throw new Error("Settings route must be registered");
  return render(
    <ThemeProvider>
      <TooltipProvider>
        <AppShell route={settingsRoute}>
          <p>Settings content</p>
        </AppShell>
      </TooltipProvider>
    </ThemeProvider>,
  );
}

function openPaletteWithShortcut() {
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const dialog = screen.getByRole("dialog", { name: "Search routes" });
  expect(screen.getByRole("textbox", { name: "Search routes" })).toHaveFocus();
  return dialog;
}

describe("global route search", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("does not display a placeholder as if it were the selected workspace", () => {
    renderAppShell();

    expect(screen.queryByText("Desktop workspace")).not.toBeInTheDocument();
    expect(screen.getByText("Local-first studio")).toBeInTheDocument();
    expect(screen.getByText("Workspace database stored on this device")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
  });

  it("groups secondary routes behind accessible collapsible sections", () => {
    renderAppShell();

    expect(screen.getByRole("button", { name: "System" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("link", { name: "Accounts" })).not.toBeInTheDocument();

    const manageSection = screen.getByRole("button", { name: "Manage" });
    expect(manageSection).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(manageSection);
    expect(screen.getByRole("link", { name: "Accounts" })).toHaveAttribute("href", "#/profiles");
    expect(screen.getByRole("link", { name: "Automation" })).toHaveAttribute("href", "#/automation");

    fireEvent.click(manageSection);
    expect(screen.queryByRole("link", { name: "Accounts" })).not.toBeInTheDocument();
  });

  it("opens with Ctrl/Cmd+K or the header button and closes with Escape", () => {
    renderAppShell();

    openPaletteWithShortcut();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Search routes" }), {
      key: "Escape",
    });
    expect(screen.queryByRole("dialog", { name: "Search routes" })).toBeNull();

    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(screen.getByRole("dialog", { name: "Search routes" })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Search routes" }), {
      key: "Escape",
    });

    fireEvent.click(screen.getByRole("button", { name: "Open route search" }));
    expect(screen.getByRole("dialog", { name: "Search routes" })).toBeInTheDocument();
  });

  it("filters route labels and reports when no route matches", () => {
    renderAppShell();
    openPaletteWithShortcut();

    const input = screen.getByRole("textbox", { name: "Search routes" });
    fireEvent.change(input, { target: { value: "settings" } });
    expect(screen.getByRole("link", { name: /settings/i })).toHaveAttribute(
      "href",
      "#/settings",
    );

    fireEvent.change(input, { target: { value: "F00-07" } });
    expect(screen.getByRole("link", { name: /diagnostics/i })).toHaveAttribute(
      "href",
      "#/diagnostics",
    );

    fireEvent.change(input, { target: { value: "not-a-route" } });
    expect(screen.getByText("No routes found.")).toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(window.location.hash).toBe("");
    expect(screen.getByRole("dialog", { name: "Search routes" })).toBeInTheDocument();
  });

  it("selects the first implemented match with Enter", () => {
    renderAppShell();
    openPaletteWithShortcut();

    const input = screen.getByRole("textbox", { name: "Search routes" });
    fireEvent.change(input, { target: { value: "settings" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(window.location.hash).toBe("#/settings");
    expect(screen.queryByRole("dialog", { name: "Search routes" })).toBeNull();
  });

  it("opens implemented screens and labels functionally blocked destinations as previews", () => {
    renderAppShell();
    openPaletteWithShortcut();

    const input = screen.getByRole("textbox", { name: "Search routes" });
    fireEvent.change(input, { target: { value: "dashboard" } });

    const dashboardResult = screen.getByRole("link", { name: /Dashboard/ });
    expect(dashboardResult).toHaveAttribute("href", "#/");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(window.location.hash).toBe("#/");
    expect(screen.queryByRole("dialog", { name: "Search routes" })).toBeNull();

    openPaletteWithShortcut();
    fireEvent.change(screen.getByRole("textbox", { name: "Search routes" }), { target: { value: "ads" } });
    expect(screen.getByRole("link", { name: /Ads/ })).toHaveAttribute("href", "#/ads");
    expect(screen.getByText("Preview")).toBeInTheDocument();
  });
});
