import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  ArrowRight,
  CircleCheck,
  Database,
  ListTodo,
  UsersRound,
  Workflow,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { appErrorMessage } from "@/lib/app-errors";
import { routeHref } from "@/routes/registry";
import {
  projectDashboardSnapshot,
  type DashboardActivity,
  type DashboardActivityResponse,
  type DashboardProfileResponse,
} from "./dashboard-model";

type WorkspaceSummary = {
  id: string;
  name: string;
  timezone: string;
  contentLanguage: "en" | "vi";
};

function readable(value: string): string {
  const words = value.replace(/_/gu, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function formattedDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function DashboardPage() {
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [activeProfileCount, setActiveProfileCount] = useState(0);
  const [events, setEvents] = useState<DashboardActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;

    async function loadOverview() {
      setLoading(true);
      setError(null);
      try {
        const selectedWorkspace = await invoke<WorkspaceSummary | null>("get_selected_workspace");
        if (!active) return;
        setWorkspace(selectedWorkspace);

        if (!selectedWorkspace) {
          setActiveProfileCount(0);
          setEvents([]);
          return;
        }

        const [profileResponse, eventResponse] = await Promise.all([
          invoke<DashboardProfileResponse[]>("list_profiles", { archived: false }),
          invoke<DashboardActivityResponse[]>("list_activity_events", {
            workspaceId: selectedWorkspace.id,
            limit: 5,
          }),
        ]);
        if (!active) return;
        const snapshot = projectDashboardSnapshot(profileResponse, eventResponse);
        setActiveProfileCount(snapshot.activeProfileCount);
        setEvents(snapshot.recentActivity);
      } catch (loadError) {
        if (!active) return;
        setWorkspace(null);
        setActiveProfileCount(0);
        setEvents([]);
        setError(appErrorMessage(loadError, "Workspace data is unavailable."));
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadOverview();
    return () => { active = false; };
  }, [reloadKey]);

  if (loading) {
    return (
      <main className="mx-auto w-full max-w-7xl p-4 lg:p-6" aria-live="polite" aria-busy="true">
        <p role="status" className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">
          Loading workspace overview…
        </p>
      </main>
    );
  }

  if (error) {
    return (
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6" aria-busy={loading}>
        <header>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">Workspace</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Workspace overview</h1>
        </header>
        <Alert variant="destructive" className="rounded-lg">
          <AlertTitle>Workspace data could not be loaded</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <div className="flex items-center gap-2">
              <a className="text-sm font-medium underline underline-offset-4" href={routeHref("/diagnostics")}>
                Open diagnostics
              </a>
              <Button variant="outline" onClick={() => setReloadKey((value) => value + 1)} disabled={loading}>
                Retry
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      </main>
    );
  }

  if (!workspace) {
    return (
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6">
        <header>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">Workspace</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Workspace overview</h1>
        </header>
        <Empty className="min-h-[42vh] rounded-xl border bg-card px-6 py-10">
          <EmptyHeader>
            <span className="mx-auto grid size-11 place-items-center rounded-xl bg-accent text-accent-foreground">
              <Database aria-hidden="true" className="size-5" />
            </span>
            <EmptyTitle>Choose a workspace</EmptyTitle>
            <EmptyDescription>Select a workspace to see its local overview.</EmptyDescription>
          </EmptyHeader>
          <a
            className="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            href={routeHref("/settings")}
          >
            Open workspace settings
          </a>
        </Empty>
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 lg:gap-6 lg:p-6" aria-busy={loading}>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">Workspace</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Workspace overview</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            <span>{workspace.name}</span> <span aria-hidden="true">·</span> Stored on this device
          </p>
        </div>
        <Badge variant="outline" className="h-7 gap-1.5 rounded-full px-2.5 text-xs font-medium">
          <Database aria-hidden="true" className="size-3.5" /> Local workspace
        </Badge>
      </header>

      <nav aria-label="Workspace shortcuts" className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2">
        <a
          className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          href={routeHref("/profiles")}
        >
          <UsersRound aria-hidden="true" className="size-4" /> Open accounts
        </a>
        <a className="inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href={routeHref("/automation")}>
          <Workflow aria-hidden="true" className="size-4" /> Automation
        </a>
        <a className="inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href={routeHref("/jobs")}>
          <ListTodo aria-hidden="true" className="size-4" /> Job queue
        </a>
        <a className="inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href={routeHref("/approvals")}>
          <CircleCheck aria-hidden="true" className="size-4" /> Approvals
        </a>
      </nav>

      <div className="grid gap-4 lg:grid-cols-[minmax(17rem,0.75fr)_minmax(0,1.65fr)]">
        <section className="rounded-xl border bg-card" aria-labelledby="dashboard-profiles-title">
          <div className="flex items-start justify-between gap-3 border-b px-4 py-3.5">
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">Workspace setup</p>
              <h2 id="dashboard-profiles-title" className="mt-1 text-sm font-semibold">Active browser profiles</h2>
            </div>
            <UsersRound aria-hidden="true" className="mt-0.5 size-4 text-muted-foreground" />
          </div>
          <div className="px-4 py-5">
            <p className="text-4xl font-semibold tracking-tight tabular-nums">{activeProfileCount}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {activeProfileCount === 1 ? "active profile" : "active profiles"} in this workspace
            </p>
            {activeProfileCount === 0 && (
              <p className="mt-4 rounded-md bg-muted/50 px-3 py-2 text-xs leading-5 text-muted-foreground">
                No active profiles yet. Open Accounts to create a local profile.
              </p>
            )}
          </div>
          <div className="border-t px-4 py-3">
            <a className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline" href={routeHref("/profiles")}>
              Manage accounts <ArrowRight aria-hidden="true" className="size-3.5" />
            </a>
          </div>
        </section>

        <section className="overflow-hidden rounded-xl border bg-card" aria-labelledby="dashboard-activity-title">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5">
            <div className="flex items-center gap-2.5">
              <Activity aria-hidden="true" className="size-4 text-muted-foreground" />
              <h2 id="dashboard-activity-title" className="text-sm font-semibold">Recent activity</h2>
            </div>
            <a className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline" href={routeHref("/activity")}>
              View all <ArrowRight aria-hidden="true" className="size-3.5" />
            </a>
          </div>

          {events.length === 0 ? (
            <div className="flex min-h-36 flex-col justify-center px-4 py-6">
              <p className="text-sm font-medium">No activity recorded yet.</p>
              <p className="mt-1 text-xs text-muted-foreground">Persisted local job events will appear here.</p>
            </div>
          ) : (
            <ul className="divide-y px-4">
              {events.map((event) => (
                <li key={event.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                      <Activity aria-hidden="true" className="size-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{readable(event.eventType)}</p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">{event.profileName}</p>
                    </div>
                  </div>
                  <div className="ml-11 flex items-center gap-3 sm:ml-0">
                    <Badge variant={event.toState === "failed" ? "destructive" : "outline"} className="h-5 rounded-full px-2 text-[10px]">
                      {readable(event.toState)}
                    </Badge>
                    <time className="text-xs tabular-nums text-muted-foreground" dateTime={event.occurredAt}>
                      {formattedDate(event.occurredAt)}
                    </time>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

    </main>
  );
}
