import { useEffect, useMemo, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { appErrorMessage } from "@/lib/app-errors";

export type SchedulerWorkspace = {
  id: string;
  timezone: string;
};

type ProfileSummary = {
  id: string;
  name: string;
  status: "active" | "archived";
  archivedAt: string | null;
};

type ScheduleState = "scheduled" | "running" | "completed" | "failed" | "missed" | "cancelled";

type ScheduleSummary = {
  id: string;
  profileId: string;
  name: string;
  timezone: string;
  localDateTime: string;
  scheduledForUtc: string;
  offsetSeconds: number;
  sourceCount: number;
  state: ScheduleState;
  jobBatchId: string | null;
  missedReason: string | null;
  failureReason: string | null;
  createdAt: string;
};

type TimePreview = {
  timezone: string;
  localDateTime: string;
  scheduledForUtc: string;
  offsetSeconds: number;
};

type Props = {
  workspace: SchedulerWorkspace;
};

function safeError(error: unknown, fallback: string): string {
  return appErrorMessage(error, fallback);
}

function stateLabel(state: ScheduleState): string {
  return state.charAt(0).toUpperCase() + state.slice(1);
}

function utcOffsetLabel(offsetSeconds: number): string {
  const sign = offsetSeconds < 0 ? "−" : "+";
  const absoluteMinutes = Math.floor(Math.abs(offsetSeconds) / 60);
  const hours = String(Math.floor(absoluteMinutes / 60)).padStart(2, "0");
  const minutes = String(absoluteMinutes % 60).padStart(2, "0");
  return `UTC${sign}${hours}:${minutes}`;
}

function canonicalUtc(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

function terminalReason(schedule: ScheduleSummary): string | null {
  if (schedule.state === "cancelled") return "Cancelled before dispatch.";
  if (schedule.state === "failed") {
    const failures: Record<string, string> = {
      unsupported_source: "The source URL was rejected by the supported read policy.",
      profile_not_running: "The profile browser session was no longer running.",
      profile_busy: "The profile was busy while the read was running.",
      profile_not_owned: "This app no longer owned the profile session.",
      worker_input_blocked: "Worker input was paused or under manual control.",
      read_timed_out: "The page read timed out.",
      process_interrupted: "The read process was interrupted.",
      read_failed: "The read could not be completed.",
      batch_cancelled: "The queued read batch was cancelled.",
      unknown_result: "The read result could not be confirmed.",
      dispatch_failed: "The scheduled read could not be dispatched.",
    };
    return `${failures[schedule.failureReason ?? ""] ?? "The read batch failed."} No automatic retry was attempted.`;
  }
  if (schedule.state !== "missed") return null;
  const reasons: Record<string, string> = {
    app_closed: "The app was closed at the scheduled time.",
    workspace_not_selected: "The scheduled workspace was not selected at the scheduled time.",
    profile_inactive: "The profile was no longer active at the scheduled time.",
    worker_unavailable: "The profile worker was not ready at the scheduled time.",
    profile_busy: "Another read batch was queued or running for this profile.",
    interrupted_after_enqueue: "Dispatch was interrupted; the queued batch needs an explicit user action.",
    invalid_schedule_data: "The saved schedule data could not be safely dispatched.",
  };
  return reasons[schedule.missedReason ?? ""] ?? "The schedule could not be dispatched safely.";
}

export default function SchedulerPanel({ workspace }: Props) {
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [schedules, setSchedules] = useState<ScheduleSummary[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [name, setName] = useState("");
  const [localDateTime, setLocalDateTime] = useState("");
  const [urlLines, setUrlLines] = useState("");
  const [preview, setPreview] = useState<{ phase: "idle" | "loading" | "ready" | "error"; value?: TimePreview; error?: string }>({ phase: "idle" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const sourceUrls = useMemo(
    () => urlLines.split(/\r?\n/).map((value) => value.trim()).filter(Boolean),
    [urlLines],
  );
  const activeProfiles = profiles.filter((profile) => profile.status === "active" && profile.archivedAt === null);
  const canCreate = Boolean(
    selectedProfileId
      && name.trim().length > 0
      && name.trim().length <= 80
      && sourceUrls.length >= 1
      && sourceUrls.length <= 20
      && new Set(sourceUrls).size === sourceUrls.length
      && sourceUrls.every((value) => {
        try { return new URL(value).protocol === "https:"; } catch { return false; }
      })
      && preview.phase === "ready"
      && preview.value?.localDateTime === localDateTime
      && preview.value.timezone === workspace.timezone
      && loadError === null
      && !saving,
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setProfiles([]);
    setSchedules([]);
    setSelectedProfileId("");
    setName("");
    setUrlLines("");
    setLocalDateTime("");
    setPreview({ phase: "idle" });
    setLoadError(null);
    setActionError(null);
    setRefreshError(null);
    setNotice(null);
    Promise.all([
      invoke<ProfileSummary[]>("list_profiles", { archived: false }),
      invoke<ScheduleSummary[]>("list_schedules", { workspaceId: workspace.id }),
    ]).then(([loadedProfiles, loadedSchedules]) => {
      if (!active) return;
      setProfiles(loadedProfiles);
      setSchedules(loadedSchedules);
      setSelectedProfileId((current) => current || loadedProfiles.find((profile) => profile.status === "active" && profile.archivedAt === null)?.id || "");
    }).catch((error: unknown) => {
      if (active) setLoadError(safeError(error, "Schedules and profiles are unavailable."));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [workspace.id, retryToken]);

  useEffect(() => {
    let active = true;
    let requestPending = false;
    const refreshSchedules = async () => {
      if (requestPending) return;
      requestPending = true;
      try {
        const [loadedProfiles, loadedSchedules] = await Promise.all([
          invoke<ProfileSummary[]>("list_profiles", { archived: false }),
          invoke<ScheduleSummary[]>("list_schedules", { workspaceId: workspace.id }),
        ]);
        if (active) {
          setProfiles(loadedProfiles);
          setSchedules(loadedSchedules);
          setSelectedProfileId((current) => loadedProfiles.some(
            (profile) => profile.status === "active" && profile.archivedAt === null && profile.id === current,
          ) ? current : loadedProfiles.find(
            (profile) => profile.status === "active" && profile.archivedAt === null,
          )?.id ?? "");
          setLoadError(null);
          setRefreshError(null);
        }
      } catch (error) {
        if (active) setRefreshError(safeError(error, "Profiles and schedules could not be refreshed."));
      } finally {
        requestPending = false;
      }
    };
    const intervalId = window.setInterval(() => void refreshSchedules(), 5_000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [workspace.id]);

  useEffect(() => {
    if (!localDateTime) {
      setPreview({ phase: "idle" });
      return;
    }
    let active = true;
    setPreview({ phase: "loading" });
    invoke<TimePreview>("preview_schedule_time", {
      workspaceId: workspace.id,
      localDateTime,
    }).then((value) => {
      if (active) setPreview({ phase: "ready", value });
    }).catch((error: unknown) => {
      if (active) setPreview({ phase: "error", error: safeError(error, "The selected time could not be scheduled.") });
    });
    return () => { active = false; };
  }, [localDateTime, workspace.id, workspace.timezone]);

  async function createSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate) return;
    setSaving(true);
    setActionError(null);
    setNotice(null);
    try {
      const created = await invoke<ScheduleSummary>("create_one_time_schedule", {
        workspaceId: workspace.id,
        profileId: selectedProfileId,
        name: name.trim(),
        expectedTimezone: preview.value!.timezone,
        localDateTime,
        sourceUrls,
      });
      setSchedules((current) => [created, ...current.filter((schedule) => schedule.id !== created.id)]);
      setNotice("One-time schedule created.");
      setName("");
      setUrlLines("");
      setLocalDateTime("");
    } catch (error) {
      setActionError(safeError(error, "The schedule could not be created."));
    } finally {
      setSaving(false);
    }
  }

  async function cancelSchedule(scheduleId: string) {
    setCancellingId(scheduleId);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await invoke<ScheduleSummary>("cancel_schedule", {
        workspaceId: workspace.id,
        scheduleId,
      });
      setSchedules((current) => current.map((schedule) => schedule.id === updated.id ? updated : schedule));
      setNotice("Schedule cancelled.");
    } catch (error) {
      setActionError(safeError(error, "The schedule could not be cancelled."));
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <section aria-labelledby="scheduler-heading" className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="scheduler-heading" className="text-lg font-semibold">One-time schedules</h2>
          <p className="text-sm text-muted-foreground">Schedule a local profile-read batch for one selected time.</p>
        </div>
        <Badge variant="outline">F02-06</Badge>
      </div>

      <Alert role="note">
        <div className="space-y-1 text-sm leading-6">
          <p>Schedules are checked only while the app is open with the worker active.</p>
          <p>If the worker is unavailable at the scheduled time, the schedule is marked Missed and will not retry automatically.</p>
        </div>
      </Alert>

      {loadError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">{loadError}</p>
          <Button type="button" variant="outline" onClick={() => setRetryToken((value) => value + 1)}>Retry schedules</Button>
        </div>
      ) : null}
      {actionError ? <p role="alert" className="text-sm text-destructive">{actionError}</p> : null}
      {refreshError ? <p role="alert" className="text-sm text-destructive">{refreshError}</p> : null}
      {notice ? <p role="status" className="text-sm text-muted-foreground">{notice}</p> : null}

      <form onSubmit={(event) => void createSchedule(event)} className="grid gap-3 rounded-lg border border-border p-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="schedule-name" className="text-sm font-medium">Schedule name</label>
          <Input id="schedule-name" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="schedule-profile" className="text-sm font-medium">Profile</label>
          <select
            id="schedule-profile"
            value={selectedProfileId}
            onChange={(event) => setSelectedProfileId(event.target.value)}
            disabled={loading || activeProfiles.length === 0}
            className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {loading ? <option value="">Loading profiles…</option> : null}
            {!loading && activeProfiles.length === 0 ? <option value="">No active profiles</option> : null}
            {activeProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="schedule-local-time" className="text-sm font-medium">Local date and time</label>
          <Input
            id="schedule-local-time"
            type="datetime-local"
            step={60}
            value={localDateTime}
            onChange={(event) => setLocalDateTime(event.target.value)}
            aria-describedby="schedule-timezone schedule-time-preview"
          />
          <p id="schedule-timezone" className="text-xs text-muted-foreground">Workspace timezone: {workspace.timezone}</p>
          <p id="schedule-time-preview" className="min-h-5 text-xs text-muted-foreground" aria-live="polite">
            {preview.phase === "loading" ? "Resolving time…" : null}
            {preview.phase === "ready" && preview.value ? (
              <>Local {preview.value.localDateTime} {preview.value.timezone} ({utcOffsetLabel(preview.value.offsetSeconds)}) → {canonicalUtc(preview.value.scheduledForUtc)}</>
            ) : null}
            {preview.phase === "error" ? <span role="alert">{preview.error}</span> : null}
          </p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="schedule-source-urls" className="text-sm font-medium">Source URLs</label>
          <textarea
            id="schedule-source-urls"
            aria-label="Source URLs"
            value={urlLines}
            onChange={(event) => setUrlLines(event.target.value)}
            placeholder="One HTTPS page URL per line"
            rows={3}
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <p className="text-xs text-muted-foreground">Enter 1 to 20 unique HTTPS URLs for this profile-read batch.</p>
        </div>
        <div className="flex items-center gap-2 md:col-span-2">
          <Button type="submit" disabled={!canCreate}>{saving ? "Scheduling…" : "Schedule once"}</Button>
          {preview.phase === "error" ? <span className="text-xs text-destructive">Resolve the selected time before scheduling.</span> : null}
        </div>
        {activeProfiles.length === 0 && !loading ? <p className="text-sm text-muted-foreground md:col-span-2">Add an active profile before scheduling a batch.</p> : null}
      </form>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-medium">Schedules</h3>
          <Badge variant="secondary">{schedules.length}</Badge>
        </div>
        {loading ? <p role="status" className="text-sm text-muted-foreground">Loading schedules…</p> : null}
        {!loading && !loadError && schedules.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No schedules yet</EmptyTitle>
              <EmptyDescription>Created one-time schedules will appear here.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}
        {schedules.length > 0 ? (
          <ul aria-label="Schedules" className="space-y-2">
            {schedules.map((schedule) => (
              <li key={schedule.id}>
                <div role="group" aria-label={schedule.name} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{schedule.name}</p>
                      <Badge variant={schedule.state === "failed" || schedule.state === "missed" ? "destructive" : "outline"}>{stateLabel(schedule.state)}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {schedule.localDateTime} {schedule.timezone} ({utcOffsetLabel(schedule.offsetSeconds)}) · {canonicalUtc(schedule.scheduledForUtc)} · {schedule.sourceCount} sources
                    </p>
                    {schedule.state === "missed" ? <p className="text-xs text-muted-foreground">Missed schedules do not retry automatically.</p> : null}
                    {terminalReason(schedule) ? <p className="text-xs text-muted-foreground">{terminalReason(schedule)}</p> : null}
                  </div>
                  {schedule.state === "scheduled" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={cancellingId === schedule.id}
                      onClick={() => void cancelSchedule(schedule.id)}
                    >
                      {cancellingId === schedule.id ? "Cancelling…" : "Cancel schedule"}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
