import { lazy, Suspense, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { I18nextProvider, useTranslation } from "react-i18next";
import i18n from "@/i18n";
import { AppShell } from "@/components/app-shell";
import { AppErrorBoundary } from "@/components/app-error-boundary";
import { ThemeProvider } from "@/components/theme-provider";
import { Badge } from "@/components/ui/badge";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import DashboardPage from "@/features/dashboard/DashboardPage";
import TargetsPage from "@/features/targets/TargetsPage";
import {
  resolveRoute,
  routePathFromLocation,
  type RouteDefinition,
} from "@/routes/registry";

const DesignSystemPreview = lazy(async () => {
  const module = await import("@/components/design-system-preview");
  return { default: module.DesignSystemPreview };
});
const WorkspaceSettingsPage = lazy(() => import("@/features/workspace/WorkspaceSettingsPage"));
const ProfilesPage = lazy(() => import("@/features/profiles/ProfilesPage"));
const ProfileDetailsPage = lazy(() => import("@/features/profiles/ProfileDetailsPage"));
const DiagnosticsPage = lazy(() => import("@/features/diagnostics/DiagnosticsPage"));
const ExtensionsPage = lazy(() => import("@/features/extensions/ExtensionsPage"));
const NetworkSettingsPage = lazy(() => import("@/features/network/NetworkSettingsPage"));
const AutomationPage = lazy(() => import("@/features/automation/AutomationPage"));
const JobQueuePage = lazy(() => import("@/features/jobs/JobQueuePage"));
const ActionApprovalsPage = lazy(() => import("@/features/approvals/ActionApprovalsPage"));
const ActivityPage = lazy(() => import("@/features/activity/ActivityPage"));
const WorkflowRecorderPage = lazy(() => import("@/features/automation/WorkflowRecorderPage"));
const IntegrationsPage = lazy(() => import("@/features/integrations/IntegrationsPage"));
const InboxPage = lazy(() => import("@/features/preview/social/InboxPage"));
const ContentPage = lazy(() => import("@/features/preview/social/ContentPage"));
const PostsPage = lazy(() => import("@/features/preview/social/PostsPage"));
const AnalysisPage = lazy(() => import("@/features/preview/social/AnalysisPage"));
const AgentPage = lazy(() => import("@/features/preview/intelligence/AgentPage"));
const OfficePage = lazy(() => import("@/features/preview/intelligence/OfficePage"));
const BrainPage = lazy(() => import("@/features/preview/intelligence/BrainPage"));
const ProductsPage = lazy(() => import("@/features/preview/intelligence/ProductsPage"));
const SkillsPage = lazy(() => import("@/features/preview/intelligence/SkillsPage"));
const AdsPage = lazy(() => import("@/features/preview/ads/AdsPage"));

function RouteLoading({ route }: { route: RouteDefinition | undefined }) {
  const { t: navigationT } = useTranslation("navigation");
  const { t } = useTranslation("common");
  const pageName = route ? navigationT(route.labelKey).toLowerCase() : t("page");
  return (
    <section className="mx-auto w-full max-w-6xl p-5 lg:p-8" aria-live="polite">
      <p role="status">{t("loadingPage", { page: pageName })}</p>
    </section>
  );
}

function RouteContent({ route, path }: { route: RouteDefinition | undefined; path: string }) {
  const { t } = useTranslation("navigation");
  if (!route) {
    return (
      <section className="mx-auto flex w-full max-w-4xl flex-col gap-3 p-5 lg:p-8">
        <Badge variant="destructive" className="w-fit">
          {t("notFoundBadge")}
        </Badge>
        <h1 className="text-3xl font-semibold tracking-tight">{t("pageNotFound")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("routeNotFoundMessage")}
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

  if (route.path === "/inbox") return <InboxPage />;
  if (route.path === "/content") return <ContentPage />;
  if (route.path === "/posts") return <PostsPage />;
  if (route.path === "/analysis") return <AnalysisPage />;
  if (route.path === "/agent") return <AgentPage />;
  if (route.path === "/office") return <OfficePage />;
  if (route.path === "/brain") return <BrainPage />;
  if (route.path === "/products") return <ProductsPage />;
  if (route.path === "/skills") return <SkillsPage />;
  if (route.path === "/ads") return <AdsPage />;

  if (route.path === "/targets") {
    return <TargetsPage />;
  }

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-3 p-5 lg:p-8">
      <Badge variant="destructive" className="w-fit">{t("routeUnavailableBadge")}</Badge>
      <h1 className="text-3xl font-semibold tracking-tight">{t(route.labelKey)}</h1>
      <p className="text-sm text-muted-foreground">{t("routeUnavailableMessage")}</p>
    </section>
  );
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
    <I18nextProvider i18n={i18n}>
      <ThemeProvider>
        <AppErrorBoundary key={path} resetKey={path}>
          <TooltipProvider>
            <AppShell route={route}>
              <Suspense fallback={<RouteLoading route={route} />}>
                <RouteContent route={route} path={path} />
              </Suspense>
            </AppShell>
            <Toaster position="bottom-right" />
          </TooltipProvider>
        </AppErrorBoundary>
      </ThemeProvider>
    </I18nextProvider>
  );
}

export default App;
