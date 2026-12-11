import type { ReactNode } from "react";
import {
  Activity,
  Brain,
  Boxes,
  CalendarDays,
  ChartNoAxesCombined,
  CircleCheck,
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
import { ThemeToggle } from "@/components/theme-toggle";
import { GlobalSearchPalette } from "@/components/global-search-palette";
import { Badge } from "@/components/ui/badge";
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

function navigableGroups() {
  const routes = routeRegistry.filter((route) => route.navigation);
  const groups = [...new Set(routes.map((route) => route.group))];
  return groups.map((group) => ({
    group,
    routes: routes.filter((route) => route.group === group),
  }));
}

export function AppShell({
  route,
  children,
}: {
  route: RouteDefinition | undefined;
  children: ReactNode;
}) {
  const groups = navigableGroups();

  return (
    <SidebarProvider className="min-h-svh bg-background text-foreground">
      <Sidebar collapsible="icon">
        <SidebarHeader className="gap-4 px-4 py-5">
          <div className="flex items-center gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground">
              <Boxes aria-hidden="true" className="size-5" />
            </div>
            <div className="min-w-0 group-data-[collapsible=icon]:hidden">
              <p className="truncate text-sm font-semibold">Social Agent Studio</p>
              <p className="text-xs text-muted-foreground">Local workspace</p>
            </div>
          </div>
          <Badge variant="outline" className="w-fit group-data-[collapsible=icon]:hidden">
            Desktop workspace
          </Badge>
        </SidebarHeader>

        <SidebarContent className="px-2">
          <nav aria-label="Main navigation">
            {groups.map(({ group, routes }) => (
              <SidebarGroup key={group}>
                <SidebarGroupLabel>{group}</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {routes.map((item) => {
                      const Icon = routeIcons[item.path] ?? LayoutDashboard;
                      const active = item.path === route?.path;

                      return (
                        <SidebarMenuItem key={item.path}>
                          <SidebarMenuButton
                            isActive={active}
                            render={
                              <a
                                href={routeHref(item.path)}
                                aria-label={item.label}
                                aria-current={active ? "page" : undefined}
                              />
                            }
                            tooltip={item.label}
                          >
                            <Icon aria-hidden="true" />
                            <span>{item.label}</span>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      );
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ))}
          </nav>
        </SidebarContent>

        <SidebarFooter className="px-4 py-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
            <span aria-hidden="true" className="size-2 rounded-full bg-emerald-600" />
            Local-first workspace
          </div>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-h-svh">
        <header className="flex min-h-16 items-center justify-between gap-4 border-b border-border px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger aria-label="Toggle navigation" />
            <nav aria-label="Breadcrumb">
              <ol className="flex min-w-0 items-center gap-2 text-sm">
                <li className="shrink-0 text-muted-foreground">Workspace</li>
                <li aria-hidden="true" className="shrink-0 text-muted-foreground">
                  /
                </li>
                <li aria-current="page" className="truncate font-medium">
                  {route?.label ?? "Page not found"}
                </li>
              </ol>
            </nav>
          </div>
          <div className="flex items-center gap-2">
            <GlobalSearchPalette />
            <ThemeToggle />
          </div>
        </header>
        <div className="min-h-0 flex-1">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
