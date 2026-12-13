import type { ReactNode } from "react";
import {
  Activity,
  Brain,
  Boxes,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronDown,
  CircleCheck,
  Database,
  FileText,
  HeartPulse,
  Inbox,
  LayoutDashboard,
  ListTodo,
  Megaphone,
  Network,
  Package,
  Palette,
  Plug,
  Puzzle,
  Settings,
  Sparkles,
  Target,
  UserRound,
  UsersRound,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ThemeToggle } from "@/components/theme-toggle";
import { LanguageSwitcher } from "@/components/language-switcher";
import { GlobalSearchPalette } from "@/components/global-search-palette";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { routeHref, routeRegistry, type RouteDefinition } from "@/routes/registry";

const routeIcons: Record<string, LucideIcon> = {
  "/": LayoutDashboard,
  "/profiles": UserRound,
  "/automation": Workflow,
  "/jobs": ListTodo,
  "/activity": Activity,
  "/inbox": Inbox,
  "/approvals": CircleCheck,
  "/content": FileText,
  "/posts": CalendarDays,
  "/targets": Target,
  "/analysis": ChartNoAxesCombined,
  "/agent": Sparkles,
  "/office": UsersRound,
  "/brain": Brain,
  "/products": Package,
  "/skills": Boxes,
  "/ads": Megaphone,
  "/network": Network,
  "/extensions": Puzzle,
  "/integrations": Plug,
  "/settings": Settings,
  "/diagnostics": HeartPulse,
  "/design-system": Palette,
};

const navSections = [
  { id: "manage", labelKey: "groups.manage", groups: ["profiles", "operations"] },
  { id: "social", labelKey: "groups.social", groups: ["social"] },
  { id: "intelligence", labelKey: "groups.intelligence", groups: ["intelligence"] },
  { id: "growth", labelKey: "groups.growth", groups: ["growth"] },
  { id: "system", labelKey: "groups.system", groups: ["system"] },
] as const;
const homeRoute = routeRegistry.find((route) => route.path === "/" && route.navigation);

function navigableSections() {
  const routes = routeRegistry.filter((route) => route.navigation && route.path !== "/");
  return navSections
    .map((section) => ({
      ...section,
      routes: routes.filter((route) => section.groups.some((group) => group === route.groupKey)),
    }))
    .filter((section) => section.routes.length > 0);
}

function sectionForRoute(route: RouteDefinition | undefined): string | null {
  if (!route || route.path === "/") return null;
  return navSections.find((section) => section.groups.some((group) => group === route.groupKey))?.id ?? null;
}

function NavigationItem({ item, active }: { item: RouteDefinition; active: boolean }) {
  const { t } = useTranslation("navigation");
  const Icon = routeIcons[item.path] ?? LayoutDashboard;
  const label = t(item.labelKey);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        render={
          <a
            href={routeHref(item.path)}
            aria-label={label}
            aria-current={active ? "page" : undefined}
          />
        }
        tooltip={label}
      >
        <Icon aria-hidden="true" />
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function AppShell({
  route,
  children,
}: {
  route: RouteDefinition | undefined;
  children: ReactNode;
}) {
  const { t } = useTranslation("navigation");
  const { t: commonT } = useTranslation("common");
  const sections = navigableSections();
  const activeSection = sectionForRoute(route);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(
    () => new Set(activeSection ? [activeSection] : []),
  );

  useEffect(() => {
    if (activeSection) {
      setExpandedSections((current) => new Set(current).add(activeSection));
    }
  }, [activeSection]);

  function toggleSection(sectionId: string) {
    setExpandedSections((current) => {
      const next = new Set(current);
      if (next.has(sectionId)) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
  }

  return (
    <SidebarProvider className="min-h-svh bg-background text-foreground">
      <Sidebar collapsible="icon">
        <SidebarHeader className="gap-3 px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground">
              <Boxes aria-hidden="true" className="size-5" />
            </div>
            <div className="min-w-0 group-data-[collapsible=icon]:hidden">
              <p className="truncate text-sm font-semibold">Social Agent Studio</p>
              <p className="text-xs text-muted-foreground">{commonT("localFirstStudio")}</p>
            </div>
          </div>
        </SidebarHeader>

        <SidebarContent className="px-2">
          <nav aria-label={t("mainNavigation")}>
            <SidebarGroup className="pb-1">
              <SidebarGroupContent>
                <SidebarMenu>
                  {homeRoute ? (
                    <NavigationItem
                      key={homeRoute.path}
                      item={homeRoute}
                      active={homeRoute.path === route?.path}
                    />
                  ) : null}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>

            {sections.map(({ id, labelKey, routes }) => {
              const expanded = expandedSections.has(id);
              const panelId = `navigation-${id}`;
              return (
                <SidebarGroup key={id} className="py-1">
                  <SidebarGroupLabel className="px-2 text-[11px] uppercase tracking-[0.1em]">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      onClick={() => toggleSection(id)}
                      className="flex h-8 w-full items-center justify-between rounded-md text-left hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:hidden"
                    >
                      <span>{t(labelKey)}</span>
                      <ChevronDown
                        aria-hidden="true"
                        className={`size-3.5 transition-transform ${expanded ? "rotate-0" : "-rotate-90"}`}
                      />
                    </button>
                  </SidebarGroupLabel>
                  <SidebarGroupContent id={panelId} hidden={!expanded}>
                    <SidebarMenu>
                      {routes.map((item) => (
                        <NavigationItem
                          key={item.path}
                          item={item}
                          active={item.path === route?.path}
                        />
                      ))}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              );
            })}
          </nav>
        </SidebarContent>

        <SidebarFooter className="px-4 py-3">
          <div className="flex items-center gap-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
            <Database aria-hidden="true" className="size-3.5 shrink-0" />
            {t("databaseStoredLocally")}
          </div>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-h-svh">
        <header className="flex min-h-16 items-center justify-between gap-4 border-b border-border px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger aria-label={t("toggleNavigation")} />
            <nav className="sr-only sm:not-sr-only" aria-label={t("breadcrumb")}>
              <ol className="flex min-w-0 items-center gap-2 text-sm">
                <li className="shrink-0 text-muted-foreground">{t("workspace")}</li>
                <li aria-hidden="true" className="shrink-0 text-muted-foreground">
                  /
                </li>
                <li aria-current="page" className="truncate font-medium">
                  {route ? t(route.labelKey) : t("pageNotFound")}
                </li>
              </ol>
            </nav>
          </div>
          <div className="flex items-center gap-2">
            <GlobalSearchPalette />
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </header>
        <div className="min-h-0 flex-1">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
