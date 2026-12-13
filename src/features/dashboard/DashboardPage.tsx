import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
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

function QuickLink({ href, title, description }: { href: string; title: string; description: string }) {
  return (
    <a
      aria-label={`Open ${title.toLowerCase()}`}
      className="group flex min-h-24 flex-col justify-between rounded-xl border bg-card p-4 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      href={routeHref(href)}
    >
      <span className="font-medium group-hover:text-accent-foreground">{title}</span>
      <span className="mt-2 text-sm text-muted-foreground">{description}</span>
    </a>
  );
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
        if (active) {
          setLoading(false);
        }
      }
    }

    void loadOverview();
    return () => { active = false; };
  }, [reloadKey]);

  if (loading) {
    return (
      <section className="mx-auto w-full max-w-6xl p-5 lg:p-8" aria-live="polite" aria-busy="true">
        Loading workspace overview…
      </section>
    );
  }

  if (error) {
    return (
      <section className="mx-auto w-full max-w-6xl p-5 lg:p-8" aria-busy={loading}>
        <Alert variant="destructive">
          <AlertTitle>Workspace data could not be loaded</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <Button variant="outline" onClick={() => setReloadKey((value) => value + 1)} disabled={loading}>
              Retry
            </Button>
          </AlertDescription>
        </Alert>
      </section>
    );
  }

  if (!workspace) {
    return (
      <section className="mx-auto w-full max-w-6xl p-5 lg:p-8">
        <Empty className="min-h-[50vh] rounded-2xl border bg-card px-6 py-12">
          <EmptyHeader>
            <EmptyTitle>Choose a workspace</EmptyTitle>
            <EmptyDescription>Select a workspace to see its local overview.</EmptyDescription>
          </EmptyHeader>
          <a className="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href={routeHref("/settings")}>
            Open workspace settings
          </a>
        </Empty>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-5 lg:p-8" aria-busy={loading}>
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border bg-gradient-to-br from-accent/80 via-card to-card p-6 lg:p-8">
        <div className="max-w-2xl">
          <Badge variant="outline" className="mb-4">Local workspace</Badge>
          <h1 className="text-3xl font-semibold tracking-tight">Workspace overview</h1>
          <p className="mt-2 text-lg text-muted-foreground">{workspace.name}</p>
          <p className="mt-4 text-sm leading-6 text-muted-foreground">
            A clear view of the workspace data stored on this device and the places to continue.
          </p>
        </div>
        <a className="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href={routeHref("/profiles")}>
          Manage profiles
        </a>
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.7fr)]">
        <section
          className="flex flex-col justify-between gap-6 rounded-2xl border bg-card p-5"
          aria-labelledby="dashboard-profiles-title"
        >
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Workspace setup</p>
            <h2 id="dashboard-profiles-title" className="mt-3 text-lg font-semibold">Active browser profiles</h2>
            <p className="mt-5 text-5xl font-semibold tracking-tight">{activeProfileCount}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {activeProfileCount === 1 ? "profile in this workspace" : "profiles in this workspace"}
            </p>
          </div>
          <div>
            {activeProfileCount === 0 && (
              <p className="mb-3 text-sm text-muted-foreground">No active profiles yet. Add one when you are ready.</p>
            )}
            <a className="text-sm font-medium text-primary underline-offset-4 hover:underline" href={routeHref("/profiles")}>
              Manage profiles
            </a>
          </div>
        </section>

        <section className="rounded-2xl border bg-card p-5" aria-labelledby="dashboard-activity-title">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Local operations</p>
              <h2 id="dashboard-activity-title" className="mt-2 text-lg font-semibold">Recent activity</h2>
            </div>
            <a className="text-sm font-medium text-primary underline-offset-4 hover:underline" href={routeHref("/activity")}>
              Open activity
            </a>
          </div>

          {events.length === 0 ? (
            <div className="mt-5 rounded-xl border border-dashed p-5">
              <p className="font-medium">No activity recorded yet.</p>
              <p className="mt-1 text-sm text-muted-foreground">Persisted local job events will appear here.</p>
            </div>
          ) : (
            <ul className="mt-4 divide-y">
              {events.map((event) => (
                <li key={event.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1">
                  <div className="min-w-0">
                    <p className="font-medium">{readable(event.eventType)}</p>
                    <p className="mt-1 truncate text-sm text-muted-foreground">{event.profileName}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge variant="outline">{readable(event.toState)}</Badge>
                    <time className="text-xs text-muted-foreground" dateTime={event.occurredAt}>
                      {formattedDate(event.occurredAt)}
                    </time>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="dashboard-next-steps-title">
        <div className="mb-3">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">Continue</p>
          <h2 id="dashboard-next-steps-title" className="mt-1 text-lg font-semibold">Open a workspace area</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <QuickLink href="/profiles" title="Profiles" description="Review local browser profiles and accounts." />
          <QuickLink href="/automation" title="Automation" description="Browse the available local workflows." />
          <QuickLink href="/jobs" title="Job queue" description="Review queued and completed local work." />
          <QuickLink href="/integrations" title="Integrations" description="View AI provider setup and saved status." />
        </div>
      </section>
    </section>
  );
}
