import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AppShell } from "@/components/app-shell";
import { AppErrorBoundary } from "@/components/app-error-boundary";
import { DesignSystemPreview } from "@/components/design-system-preview";
import { ThemeProvider } from "@/components/theme-provider";
import { Badge } from "@/components/ui/badge";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import WorkspaceSettingsPage from "@/features/workspace/WorkspaceSettingsPage";
import ProfilesPage from "@/features/profiles/ProfilesPage";
import ProfileDetailsPage from "@/features/profiles/ProfileDetailsPage";
import DiagnosticsPage from "@/features/diagnostics/DiagnosticsPage";
import ExtensionsPage from "@/features/extensions/ExtensionsPage";
import NetworkSettingsPage from "@/features/network/NetworkSettingsPage";
import AutomationPage from "@/features/automation/AutomationPage";
import JobQueuePage from "@/features/jobs/JobQueuePage";
import ActionApprovalsPage from "@/features/approvals/ActionApprovalsPage";
import ActivityPage from "@/features/activity/ActivityPage";
import WorkflowRecorderPage from "@/features/automation/WorkflowRecorderPage";
import IntegrationsPage from "@/features/integrations/IntegrationsPage";
import TargetsPage from "@/features/targets/TargetsPage";
import DashboardPage from "@/features/dashboard/DashboardPage";
import {
  resolveRoute,
  routePathFromLocation,
  type RouteDefinition,
} from "@/routes/registry";

function RoutePlaceholder({ route }: { route: RouteDefinition }) {
  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-5 lg:p-8">
      <div className="space-y-3">
        <Badge variant="outline" className="w-fit">
          Not implemented
        </Badge>
        <h1 className="text-3xl font-semibold tracking-tight">{route.label}</h1>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
          This screen is planned but not implemented. It has no actions or connected data.
        </p>
      </div>

      <div className="rounded-xl border border-border bg-card p-5">
        <h2 className="text-sm font-medium">Owning features</h2>
        <div className="mt-3 flex flex-wrap gap-2" aria-label="Owning feature IDs">
          {route.featureIds.map((featureId) => (
            <Badge key={featureId} variant="secondary">
              {featureId}
            </Badge>
          ))}
        </div>
      </div>
    </section>
  );
}

function RouteContent({ route, path }: { route: RouteDefinition | undefined; path: string }) {
  if (!route) {
    return (
      <section className="mx-auto flex w-full max-w-4xl flex-col gap-3 p-5 lg:p-8">
        <Badge variant="destructive" className="w-fit">
          Not found
        </Badge>
        <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
        <p className="text-sm text-muted-foreground">
          This route is not registered in the application.
        </p>
      </section>
    );
  }

  if (route.implemented && route.path === "/design-system") {
    return <DesignSystemPreview />;
  }

  if (route.path === "/") {
    return <DashboardPage />;
  }

  if (route.path === "/settings") {
    return <WorkspaceSettingsPage />;
  }

  if (route.path === "/profiles") {
    return <ProfilesPage />;
  }

  if (route.path === "/profiles/:id") {
    const pathSegments = path.split("/").filter(Boolean);
    const profileId = pathSegments[pathSegments.length - 1] ?? "";
    return <ProfileDetailsPage profileId={profileId} />;
  }

  if (route.path === "/diagnostics") {
    return <DiagnosticsPage />;
  }

  if (route.path === "/extensions") {
    return <ExtensionsPage />;
  }

  if (route.path === "/network") {
    return <NetworkSettingsPage />;
  }

  if (route.path === "/automation") {
    return <AutomationPage />;
  }

  if (route.path === "/automation/recorder/:id") {
    const pathSegments = path.split("/").filter(Boolean);
    const recordingId = pathSegments[pathSegments.length - 1] ?? "";
    return <WorkflowRecorderPage recordingId={recordingId} />;
  }

  if (route.path === "/jobs") {
    return <JobQueuePage />;
  }

  if (route.path === "/approvals") {
    return <ActionApprovalsPage />;
  }

  if (route.path === "/activity") {
    return <ActivityPage />;
  }

  if (route.path === "/integrations") {
    return <IntegrationsPage />;
  }

  if (route.path === "/targets") {
    return <TargetsPage />;
  }

  return <RoutePlaceholder route={route} />;
}

function useRoutePath() {
  const [path, setPath] = useState(() => routePathFromLocation(window.location));

  useEffect(() => {
    const updatePath = () => setPath(routePathFromLocation(window.location));
    window.addEventListener("hashchange", updatePath);
    window.addEventListener("popstate", updatePath);

    return () => {
      window.removeEventListener("hashchange", updatePath);
      window.removeEventListener("popstate", updatePath);
    };
  }, []);

  return path;
}

function App() {
  const path = useRoutePath();
  const route = resolveRoute(path);

  useEffect(() => {
    const heartbeat = () => {
      if (!("__TAURI_INTERNALS__" in window)) return;
      void invoke("heartbeat_profile_leases").catch(() => undefined);
    };
    heartbeat();
    const timer = window.setInterval(heartbeat, 5_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <ThemeProvider>
      <AppErrorBoundary key={path} resetKey={path}>
        <TooltipProvider>
          <AppShell route={route}>
            <RouteContent route={route} path={path} />
          </AppShell>
          <Toaster position="bottom-right" />
        </TooltipProvider>
      </AppErrorBoundary>
    </ThemeProvider>
  );
}

export default App;
