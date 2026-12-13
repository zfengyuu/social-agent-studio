import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { appErrorKey } from "@/lib/app-errors";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatDateTime, formatNumber } from "@/lib/locale-format";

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

function stateKey(state: ScheduleState): string {
  switch (state) {
    case "scheduled": return "scheduler.states.scheduled";
    case "running": return "scheduler.states.running";
    case "completed": return "scheduler.states.completed";
    case "failed": return "scheduler.states.failed";
    case "missed": return "scheduler.states.missed";
    case "cancelled": return "scheduler.states.cancelled";
  }
}

type UiMessage = { namespace: "operations" | "errors"; key: string };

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

function terminalReasonKey(schedule: ScheduleSummary): string | null {
  if (schedule.state === "cancelled") return "scheduler.reasons.cancelled";
  if (schedule.state === "failed") {
    const failures: Record<string, string> = {
      unsupported_source: "scheduler.reasons.failed.unsupportedSource",
      profile_not_running: "scheduler.reasons.failed.profileNotRunning",
      profile_busy: "scheduler.reasons.failed.profileBusy",
      profile_not_owned: "scheduler.reasons.failed.profileNotOwned",
      worker_input_blocked: "scheduler.reasons.failed.workerInputBlocked",
      read_timed_out: "scheduler.reasons.failed.readTimedOut",
      process_interrupted: "scheduler.reasons.failed.processInterrupted",
      read_failed: "scheduler.reasons.failed.readFailed",
      batch_cancelled: "scheduler.reasons.failed.batchCancelled",
      unknown_result: "scheduler.reasons.failed.unknownResult",
      dispatch_failed: "scheduler.reasons.failed.dispatchFailed",
    };
    return failures[schedule.failureReason ?? ""] ?? "scheduler.reasons.failed.readFailed";
  }
  if (schedule.state !== "missed") return null;
  const reasons: Record<string, string> = {
    app_closed: "scheduler.reasons.missed.appClosed",
    workspace_not_selected: "scheduler.reasons.missed.workspaceNotSelected",
    profile_inactive: "scheduler.reasons.missed.profileInactive",
    worker_unavailable: "scheduler.reasons.missed.workerUnavailable",
    profile_busy: "scheduler.reasons.missed.profileBusy",
    interrupted_after_enqueue: "scheduler.reasons.missed.interruptedAfterEnqueue",
    invalid_schedule_data: "scheduler.reasons.missed.invalidScheduleData",
  };
  return reasons[schedule.missedReason ?? ""] ?? "scheduler.reasons.missed.unsafeDispatch";
}

export default function SchedulerPanel({ workspace }: Props) {
  const { t, i18n } = useTranslation("operations");
  const { t: errorsT } = useTranslation("errors");
  const locale = uiLocaleFromLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [schedules, setSchedules] = useState<ScheduleSummary[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [name, setName] = useState("");
  const [localDateTime, setLocalDateTime] = useState("");
  const [urlLines, setUrlLines] = useState("");
  const [preview, setPreview] = useState<{ phase: "idle" | "loading" | "ready" | "error"; value?: TimePreview; error?: UiMessage }>({ phase: "idle" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<UiMessage | null>(null);
  const [actionError, setActionError] = useState<UiMessage | null>(null);
  const [refreshError, setRefreshError] = useState<UiMessage | null>(null);
  const [notice, setNotice] = useState<UiMessage | null>(null);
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

  function messageText(message: UiMessage): string {
    return message.namespace === "errors" ? errorsT(message.key) : t(message.key);
  }

  function localizedError(error: unknown, fallbackKey: string): UiMessage {
    return { namespace: "errors", key: appErrorKey(error, fallbackKey) };
  }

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
      if (active) setLoadError(localizedError(error, "scheduleProfilesUnavailable"));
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
        if (active) setRefreshError(localizedError(error, "schedulesRefreshUnavailable"));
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
      if (active) setPreview({ phase: "error", error: localizedError(error, "scheduleTimeUnavailable") });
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
      setNotice({ namespace: "operations", key: "scheduler.notices.created" });
      setName("");
      setUrlLines("");
      setLocalDateTime("");
    } catch (error) {
      setActionError(localizedError(error, "scheduleCreateFailed"));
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
      setNotice({ namespace: "operations", key: "scheduler.notices.cancelled" });
    } catch (error) {
      setActionError(localizedError(error, "scheduleCancelFailed"));
    } finally {
      setCancellingId(null);
    }
  }

  return (
    <section aria-labelledby="scheduler-heading" className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="scheduler-heading" className="text-lg font-semibold">{t("scheduler.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("scheduler.description")}</p>
        </div>
        <Badge variant="outline">F02-06</Badge>
      </div>

      <Alert role="note">
        <div className="space-y-1 text-sm leading-6">
          <p>{t("scheduler.workerDisclosure")}</p>
          <p>{t("scheduler.missedDisclosure")}</p>
        </div>
      </Alert>

      {loadError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">{messageText(loadError)}</p>
          <Button type="button" variant="outline" onClick={() => setRetryToken((value) => value + 1)}>{t("scheduler.retry")}</Button>
        </div>
      ) : null}
      {actionError ? <p role="alert" className="text-sm text-destructive">{messageText(actionError)}</p> : null}
      {refreshError ? <p role="alert" className="text-sm text-destructive">{messageText(refreshError)}</p> : null}
      {notice ? <p role="status" className="text-sm text-muted-foreground">{messageText(notice)}</p> : null}

      <form onSubmit={(event) => void createSchedule(event)} className="grid gap-3 rounded-lg border border-border p-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="schedule-name" className="text-sm font-medium">{t("scheduler.scheduleName")}</label>
          <Input id="schedule-name" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="schedule-profile" className="text-sm font-medium">{t("scheduler.profile")}</label>
          <select
            id="schedule-profile"
            value={selectedProfileId}
            onChange={(event) => setSelectedProfileId(event.target.value)}
            disabled={loading || activeProfiles.length === 0}
            className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {loading ? <option value="">{t("scheduler.loadingProfiles")}</option> : null}
            {!loading && activeProfiles.length === 0 ? <option value="">{t("scheduler.noActiveProfiles")}</option> : null}
            {activeProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="schedule-local-time" className="text-sm font-medium">{t("scheduler.localDateTime")}</label>
          <Input
            id="schedule-local-time"
            type="datetime-local"
            step={60}
            value={localDateTime}
            onChange={(event) => setLocalDateTime(event.target.value)}
            aria-describedby="schedule-timezone schedule-time-preview"
          />
          <p id="schedule-timezone" className="text-xs text-muted-foreground">{t("scheduler.workspaceTimezone", { timezone: workspace.timezone })}</p>
          <p id="schedule-time-preview" className="min-h-5 text-xs text-muted-foreground" aria-live="polite">
            {preview.phase === "loading" ? t("scheduler.resolvingTime") : null}
            {preview.phase === "ready" && preview.value ? (
              <>
                {t("scheduler.localPreviewLabel")} <time dateTime={canonicalUtc(preview.value.scheduledForUtc)} aria-label={t("scheduler.localInstant", { localDateTime: preview.value.localDateTime, timezone: preview.value.timezone })}>{formatDateTime(preview.value.scheduledForUtc, locale, preview.value.timezone)}</time> {preview.value.timezone} ({utcOffsetLabel(preview.value.offsetSeconds)})
                {" · "}{t("scheduler.utcLabel")} <time dateTime={canonicalUtc(preview.value.scheduledForUtc)} aria-label={t("scheduler.utcInstant")}>{formatDateTime(preview.value.scheduledForUtc, locale, "UTC")}</time>
              </>
            ) : null}
            {preview.phase === "error" && preview.error ? <span role="alert">{messageText(preview.error)}</span> : null}
          </p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="schedule-source-urls" className="text-sm font-medium">{t("scheduler.sourceUrls")}</label>
          <textarea
            id="schedule-source-urls"
            aria-label={t("scheduler.sourceUrls")}
            value={urlLines}
            onChange={(event) => setUrlLines(event.target.value)}
            placeholder={t("scheduler.sourceUrlsPlaceholder")}
            rows={3}
            className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <p className="text-xs text-muted-foreground">{t("scheduler.sourceUrlsDescription", { min: formatNumber(1, locale), max: formatNumber(20, locale) })}</p>
        </div>
        <div className="flex items-center gap-2 md:col-span-2">
        <Button type="submit" disabled={!canCreate}>{saving ? t("scheduler.scheduling") : t("scheduler.scheduleOnce")}</Button>
          {preview.phase === "error" ? <span className="text-xs text-destructive">{t("scheduler.resolveTimeFirst")}</span> : null}
        </div>
        {activeProfiles.length === 0 && !loading ? <p className="text-sm text-muted-foreground md:col-span-2">{t("scheduler.addProfileFirst")}</p> : null}
      </form>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-medium">{t("scheduler.schedulesTitle")}</h3>
          <Badge variant="secondary">{t("scheduler.scheduleCount", { count: schedules.length, formattedCount: formatNumber(schedules.length, locale) })}</Badge>
        </div>
        {loading ? <p role="status" className="text-sm text-muted-foreground">{t("scheduler.loadingSchedules")}</p> : null}
        {!loading && !loadError && schedules.length === 0 ? (
          <Empty>
            <EmptyHeader>
            <EmptyTitle>{t("scheduler.emptyTitle")}</EmptyTitle>
            <EmptyDescription>{t("scheduler.emptyDescription")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}
        {schedules.length > 0 ? (
          <ul aria-label={t("scheduler.schedulesTitle")} className="space-y-2">
            {schedules.map((schedule) => (
              <li key={schedule.id}>
                <div role="group" aria-label={schedule.name} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{schedule.name}</p>
                      <Badge variant={schedule.state === "failed" || schedule.state === "missed" ? "destructive" : "outline"}>{t(stateKey(schedule.state))}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t("scheduler.localPreviewLabel")} <time dateTime={canonicalUtc(schedule.scheduledForUtc)} aria-label={t("scheduler.localInstant", { localDateTime: schedule.localDateTime, timezone: schedule.timezone })}>{formatDateTime(schedule.scheduledForUtc, locale, schedule.timezone)}</time> {schedule.timezone} ({utcOffsetLabel(schedule.offsetSeconds)})
                      {" · "}{t("scheduler.utcLabel")} <time dateTime={canonicalUtc(schedule.scheduledForUtc)} aria-label={t("scheduler.utcInstant")}>{formatDateTime(schedule.scheduledForUtc, locale, "UTC")}</time>
                      {" · "}{t("scheduler.sourceCount", { count: schedule.sourceCount, formattedCount: formatNumber(schedule.sourceCount, locale) })}
                    </p>
                    {schedule.state === "missed" ? <p className="text-xs text-muted-foreground">{t("scheduler.missedNoRetry")}</p> : null}
                    {terminalReasonKey(schedule) ? <p className="text-xs text-muted-foreground">{schedule.state === "failed"
                      ? t("scheduler.reasons.failedSummary", { reason: t(terminalReasonKey(schedule)!) })
                      : t(terminalReasonKey(schedule)!)}</p> : null}
                  </div>
                  {schedule.state === "scheduled" ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={cancellingId === schedule.id}
                      onClick={() => void cancelSchedule(schedule.id)}
                    >
                      {cancellingId === schedule.id ? t("scheduler.cancelling") : t("scheduler.cancelSchedule")}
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
