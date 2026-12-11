import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { appErrorMessage } from "@/lib/app-errors";
import { serializeActivityCsv } from "./csv";

type WorkspaceSummary = {
  id: string;
  name: string;
  timezone: string;
  contentLanguage: "en" | "vi";
};

type ProfileSummary = {
  id: string;
  name: string;
  status: "active" | "archived";
  archivedAt: string | null;
};

type ActivityEvent = {
  id: string;
  recordKind: "activity" | "audit";
  eventType: string;
  workspaceId: string;
  profileId: string;
  profileName: string;
  batchId: string;
  batchName: string;
  jobId: string | null;
  jobRunId: string | null;
  fromState: string | null;
  toState: string;
  errorCode: string | null;
  occurredAt: string;
  durationMs: number | null;
};

type ActivityStepDetail = {
  stepKey: string;
  state: string;
  errorCode: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  completeness: string | null;
  resultByteCount: number | null;
  resultCharacterCount: number | null;
};

type ActivityRunDetail = {
  runId: string;
  attempt: number;
  state: string;
  errorCode: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  jobId: string;
  profileId: string;
  profileName: string;
  batchId: string;
  batchName: string;
  sourceUrl: string | null;
  steps: ActivityStepDetail[];
};

const OUTCOMES = [
  ["success", "Success"],
  ["failure", "Failure"],
  ["unknown_result", "Unknown result"],
  ["interrupted", "Interrupted"],
  ["active", "Active"],
  ["cancelled", "Cancelled"],
] as const;

const EVENT_TYPES = [
  ["batch_created", "Batch created"],
  ["batch_state_changed", "Batch state changed"],
  ["job_created", "Job created"],
  ["job_state_changed", "Job state changed"],
  ["run_started", "Run started"],
  ["run_finished", "Run finished"],
  ["step_state_changed", "Step state changed"],
  ["migration_snapshot", "Migration snapshot"],
  ["batch_paused", "Batch paused"],
  ["batch_resumed", "Batch resumed"],
  ["batch_cancelled", "Batch cancelled"],
] as const;

function stateLabel(state: string): string {
  const labels: Record<string, string> = {
    queued: "Queued",
    running: "Running",
    paused: "Paused",
    cancelled: "Cancelled",
    completed: "Completed",
    succeeded: "Succeeded",
    failed: "Failed",
    unknown_result: "Unknown result",
    interrupted: "Interrupted",
    accepted: "Accepted",
    success: "Success",
    failure: "Failure",
    active: "Active",
  };
  return labels[state] ?? state.replace(/_/gu, " ");
}

function eventLabel(eventType: string): string {
  return EVENT_TYPES.find(([value]) => value === eventType)?.[1]
    ?? eventType.replace(/_/gu, " ");
}

function formattedDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function formattedDuration(value: number | null): string {
  if (value === null) return "Not recorded";
  if (value < 1000) return `${value} ms`;
  if (value < 60_000) return `${(value / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} seconds`;
  const minutes = Math.floor(value / 60_000);
  const seconds = Math.floor((value % 60_000) / 1000);
  return seconds ? `${minutes} min ${seconds} sec` : `${minutes} min`;
}

function errorMessage(error: unknown): string {
  return appErrorMessage(error, "Activity history is unavailable.");
}

export default function ActivityPage() {
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [profileId, setProfileId] = useState("");
  const [eventType, setEventType] = useState("");
  const [outcome, setOutcome] = useState("");
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<ActivityRunDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    async function loadActivity() {
      setLoading(true);
      setActionError(null);
      setNotice(null);
      setDetail(null);
      try {
        const selectedWorkspace = await invoke<WorkspaceSummary | null>("get_selected_workspace");
        if (!active) return;
        setWorkspace(selectedWorkspace);
        if (!selectedWorkspace) {
          setError(null);
          setProfiles([]);
          setEvents([]);
          return;
        }
        const [activeProfiles, timeline] = await Promise.all([
          invoke<ProfileSummary[]>("list_profiles", { archived: false }),
          invoke<ActivityEvent[]>("list_activity_events", {
            workspaceId: selectedWorkspace.id,
            profileId: profileId || undefined,
            eventType: eventType || undefined,
            outcome: outcome || undefined,
            limit: 250,
          }),
        ]);
        if (!active) return;
        setError(null);
        setProfiles(activeProfiles.filter((profile) => profile.status === "active"));
        setEvents(timeline);
      } catch (loadError) {
        if (!active) return;
        setWorkspace(null);
        setProfiles([]);
        setEvents([]);
        setError(errorMessage(loadError));
      } finally {
        if (active) {
          setLoading(false);
          setHasLoaded(true);
        }
      }
    }
    void loadActivity();
    return () => { active = false; };
  }, [reloadKey, profileId, eventType, outcome]);

  const csvRows = useMemo(() => events.map((event) => ({
    occurredAt: event.occurredAt,
    event: eventLabel(event.eventType),
    profile: event.profileName,
    batch: event.batchName,
    outcome: event.toState,
    errorCode: event.errorCode,
    durationMs: event.durationMs,
  })), [events]);

  async function showRunDetails(event: ActivityEvent) {
    if (!workspace || !event.jobRunId) return;
    setDetailLoading(true);
    setActionError(null);
    setNotice(null);
    try {
      const result = await invoke<ActivityRunDetail>("get_activity_run_detail", {
        workspaceId: workspace.id,
        runId: event.jobRunId,
      });
      setDetail(result);
    } catch (detailError) {
      setDetail(null);
      setActionError(errorMessage(detailError));
    } finally {
      setDetailLoading(false);
    }
  }

  async function openSource() {
    if (!workspace || !detail?.sourceUrl) return;
    setActionError(null);
    setNotice(null);
    try {
      await invoke("open_activity_source", {
        workspaceId: workspace.id,
        jobId: detail.jobId,
      });
      setNotice("Source page opened in your system browser.");
    } catch (openError) {
      setActionError(errorMessage(openError));
    }
  }

  function exportCsv() {
    const blob = new Blob([serializeActivityCsv(csvRows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "social-agent-studio-activity.csv";
    link.click();
    URL.revokeObjectURL(url);
  }

  if (loading && !hasLoaded) {
    return <section className="mx-auto w-full max-w-6xl p-5 lg:p-8" aria-live="polite">Loading activity…</section>;
  }

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-5 lg:p-8" aria-busy={loading}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">Activity</h1>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            Local audit history and structured run evidence for the selected workspace. Page content and credentials are never stored here.
          </p>
          {workspace && <p className="text-xs text-muted-foreground">Workspace: {workspace.name}</p>}
        </div>
        <Button variant="outline" onClick={exportCsv} disabled={loading || events.length === 0}>
          Export filtered CSV
        </Button>
      </header>

      {loading && <p className="text-sm text-muted-foreground" role="status">Updating activity…</p>}
      {error && (
        <Alert variant="destructive">
          <AlertTitle>Activity history is unavailable.</AlertTitle>
          <AlertDescription className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => setReloadKey((value) => value + 1)}>
              Retry activity
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {actionError && <Alert variant="destructive"><AlertDescription>{actionError}</AlertDescription></Alert>}
      {notice && <p className="text-sm text-muted-foreground" role="status">{notice}</p>}

      {!workspace && !error ? (
        <Empty className="rounded-xl border bg-card">
          <EmptyHeader>
            <EmptyTitle>Select a workspace</EmptyTitle>
            <EmptyDescription>Choose a workspace before viewing activity history.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}

      {workspace && !error && (
        <>
          <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-3">
            <label className="grid gap-1.5 text-sm">
              <span>Profile</span>
              <select
                aria-label="Profile"
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={profileId}
                onChange={(event) => setProfileId(event.currentTarget.value)}
              >
                <option value="">All profiles</option>
                {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1.5 text-sm">
              <span>Event type</span>
              <select
                aria-label="Event type"
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={eventType}
                onChange={(event) => setEventType(event.currentTarget.value)}
              >
                <option value="">All event types</option>
                {EVENT_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="grid gap-1.5 text-sm">
              <span>Outcome</span>
              <select
                aria-label="Outcome"
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={outcome}
                onChange={(event) => setOutcome(event.currentTarget.value)}
              >
                <option value="">All outcomes</option>
                {OUTCOMES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>

          {events.length === 0 ? (
            <Empty className="rounded-xl border bg-card">
              <EmptyHeader>
                <EmptyTitle>No activity recorded yet.</EmptyTitle>
                <EmptyDescription>New queue and run events will appear here for this workspace.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-hidden rounded-xl border bg-card">
              <div className="border-b px-4 py-3 text-sm text-muted-foreground" aria-live="polite">
                {events.length} {events.length === 1 ? "event" : "events"} · newest first
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">Time</th>
                      <th className="px-4 py-3 font-medium">Event</th>
                      <th className="px-4 py-3 font-medium">Profile / batch</th>
                      <th className="px-4 py-3 font-medium">Outcome</th>
                      <th className="px-4 py-3 font-medium">Duration</th>
                      <th className="px-4 py-3 font-medium">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {events.map((event) => (
                      <tr key={event.id} className="align-top hover:bg-muted/30">
                        <td className="whitespace-nowrap px-4 py-3"><time dateTime={event.occurredAt}>{formattedDate(event.occurredAt)}</time></td>
                        <td className="px-4 py-3">{eventLabel(event.eventType)}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{event.profileName}</div>
                          <div className="text-xs text-muted-foreground">{event.batchName}</div>
                        </td>
                        <td className="px-4 py-3"><Badge variant="outline">{stateLabel(event.toState)}</Badge></td>
                        <td className="whitespace-nowrap px-4 py-3">{formattedDuration(event.durationMs)}</td>
                        <td className="px-4 py-3">
                          {event.jobRunId ? (
                            <Button variant="outline" size="sm" onClick={() => void showRunDetails(event)} disabled={detailLoading}>
                              View run details
                            </Button>
                          ) : event.errorCode ? <span className="text-xs text-muted-foreground">{event.errorCode}</span> : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {detail && (
            <section className="rounded-xl border bg-card p-5" aria-labelledby="activity-run-details">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 id="activity-run-details" className="text-xl font-semibold">Run details</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{detail.profileName} · {detail.batchName} · attempt {detail.attempt}</p>
                </div>
                <Button variant="outline" onClick={() => void openSource()} disabled={!detail.sourceUrl}>
                  Open source page
                </Button>
              </div>
              <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div><div className="text-xs text-muted-foreground">Outcome</div><div className="mt-1">{stateLabel(detail.state)}</div></div>
                <div><div className="text-xs text-muted-foreground">Duration</div><div className="mt-1">{formattedDuration(detail.durationMs)}</div></div>
                <div><div className="text-xs text-muted-foreground">Started</div><div className="mt-1">{formattedDate(detail.startedAt)}</div></div>
                <div><div className="text-xs text-muted-foreground">Finished</div><div className="mt-1">{detail.finishedAt ? formattedDate(detail.finishedAt) : "Still running"}</div></div>
              </div>
              {detail.errorCode && <p className="mt-3 text-sm">Error code: <code>{detail.errorCode}</code></p>}
              <div className="mt-5 border-t pt-4">
                <h3 className="font-medium">Structured run evidence</h3>
                <p className="mt-1 text-xs text-muted-foreground">Step state and capture metadata only. Page content and screenshots are not shown here.</p>
                {detail.steps.length === 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground">No structured step evidence was recorded for this run.</p>
                ) : (
                  <ul className="mt-3 divide-y rounded-lg border">
                    {detail.steps.map((step) => (
                      <li key={step.stepKey} className="grid gap-2 p-3 text-sm sm:grid-cols-[1fr_1fr_1fr]">
                        <div><span className="text-muted-foreground">Step: </span>{step.stepKey}</div>
                        <div><span className="text-muted-foreground">State: </span>{stateLabel(step.state)}</div>
                        <div><span className="text-muted-foreground">Duration: </span>{formattedDuration(step.durationMs)}</div>
                        <div><span className="text-muted-foreground">Started: </span>{step.startedAt ? formattedDate(step.startedAt) : "Not recorded"}</div>
                        <div><span className="text-muted-foreground">Finished: </span>{step.finishedAt ? formattedDate(step.finishedAt) : "Not recorded"}</div>
                        {step.errorCode && <div><span className="text-muted-foreground">Error: </span><code>{step.errorCode}</code></div>}
                        {step.completeness && <div><span className="text-muted-foreground">Completeness: </span>{step.completeness}</div>}
                        {(step.resultByteCount !== null || step.resultCharacterCount !== null) && (
                          <div><span className="text-muted-foreground">Captured metadata: </span>
                            {step.resultByteCount ?? "—"} bytes · {step.resultCharacterCount ?? "—"} characters
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}
        </>
      )}
    </section>
  );
}
