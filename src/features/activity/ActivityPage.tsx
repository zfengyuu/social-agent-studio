import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { appErrorKey } from "@/lib/app-errors";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatDateTime, formatDuration, formatNumber } from "@/lib/locale-format";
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

function exportEventLabel(eventType: string): string {
  return EVENT_TYPES.find(([value]) => value === eventType)?.[1]
    ?? eventType.replace(/_/gu, " ");
}

export default function ActivityPage() {
  const { t, i18n } = useTranslation("operations");
  const { t: errorsT } = useTranslation("errors");
  const locale = uiLocaleFromLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [profileId, setProfileId] = useState("");
  const [eventType, setEventType] = useState("");
  const [outcome, setOutcome] = useState("");
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [detail, setDetail] = useState<ActivityRunDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionErrorKey, setActionErrorKey] = useState<string | null>(null);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    async function loadActivity() {
      setLoading(true);
      setActionErrorKey(null);
      setNoticeKey(null);
      setDetail(null);
      try {
        const selectedWorkspace = await invoke<WorkspaceSummary | null>("get_selected_workspace");
        if (!active) return;
        setWorkspace(selectedWorkspace);
        if (!selectedWorkspace) {
          setErrorKey(null);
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
        setErrorKey(null);
        setProfiles(activeProfiles.filter((profile) => profile.status === "active"));
        setEvents(timeline);
      } catch (loadError) {
        if (!active) return;
        setWorkspace(null);
        setProfiles([]);
        setEvents([]);
        setErrorKey(appErrorKey(loadError, "activityHistoryUnavailable"));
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
    event: exportEventLabel(event.eventType),
    profile: event.profileName,
    batch: event.batchName,
    outcome: event.toState,
    errorCode: event.errorCode,
    durationMs: event.durationMs,
  })), [events]);

  async function showRunDetails(event: ActivityEvent) {
    if (!workspace || !event.jobRunId) return;
    setDetailLoading(true);
    setActionErrorKey(null);
    setNoticeKey(null);
    try {
      const result = await invoke<ActivityRunDetail>("get_activity_run_detail", {
        workspaceId: workspace.id,
        runId: event.jobRunId,
      });
      setDetail(result);
    } catch (detailError) {
      setDetail(null);
      setActionErrorKey(appErrorKey(detailError, "activityHistoryUnavailable"));
    } finally {
      setDetailLoading(false);
    }
  }

  async function openSource() {
    if (!workspace || !detail?.sourceUrl) return;
    setActionErrorKey(null);
    setNoticeKey(null);
    try {
      await invoke("open_activity_source", {
        workspaceId: workspace.id,
        jobId: detail.jobId,
      });
      setNoticeKey("activity.sourceOpened");
    } catch (openError) {
      setActionErrorKey(appErrorKey(openError, "activityHistoryUnavailable"));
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

  const translatedValue = (key: string, fallback: string) =>
    i18n.exists(key, { ns: "operations" }) ? t(key) : fallback;
  const localizedStateLabel = (state: string) =>
    translatedValue(`activity.states.${state}`, stateLabel(state));
  const localizedEventLabel = (eventType: string) =>
    translatedValue(`activity.eventTypes.${eventType}`, exportEventLabel(eventType));
  const localizedOutcomeLabel = (outcomeValue: string, fallback: string) =>
    translatedValue(`activity.outcomes.${outcomeValue}`, fallback);
  const durationLabel = (value: number | null) => {
    if (value === null) return t("activity.notRecorded");
    if (value < 1_000) {
      return `${formatNumber(value, locale)} ${t("activity.duration.milliseconds")}`;
    }
    return formatDuration(value, locale, (unit, count) => t(`activity.duration.${unit}`, { count }));
  };

  if (loading && !hasLoaded) {
    return <section className="mx-auto w-full max-w-7xl p-4 lg:p-6" aria-live="polite">{t("activity.loading")}</section>;
  }

  return (
    <section className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6" aria-busy={loading}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">{t("activity.title")}</h1>
          <p className="max-w-3xl text-sm leading-5 text-muted-foreground">
            {t("activity.description")}
          </p>
          {workspace && <p className="text-xs text-muted-foreground">{t("activity.workspaceLabel", { name: workspace.name })}</p>}
        </div>
        <Button variant="outline" onClick={exportCsv} disabled={loading || events.length === 0}>
          {t("activity.exportFilteredCsv")}
        </Button>
      </header>

      {loading && <p className="text-sm text-muted-foreground" role="status">{t("activity.updating")}</p>}
      {errorKey && (
        <Alert variant="destructive">
          <AlertTitle>{t("activity.loadError")}</AlertTitle>
          <AlertDescription className="mt-2 flex flex-wrap items-center justify-between gap-3">
            <span>{errorsT(errorKey)}</span>
            <Button variant="outline" size="sm" onClick={() => setReloadKey((value) => value + 1)}>
              {t("activity.retryActivity")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {actionErrorKey && <Alert variant="destructive"><AlertDescription>{errorsT(actionErrorKey)}</AlertDescription></Alert>}
      {noticeKey && <p className="text-sm text-muted-foreground" role="status">{t(noticeKey)}</p>}

      {!workspace && !errorKey ? (
        <Empty className="rounded-xl border bg-card">
          <EmptyHeader>
            <EmptyTitle>{t("activity.selectWorkspace")}</EmptyTitle>
            <EmptyDescription>{t("activity.chooseWorkspaceDescription")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}

      {workspace && !errorKey && (
        <>
          <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-3">
            <label className="grid gap-1.5 text-sm">
              <span>{t("activity.filters.profile")}</span>
              <select
                aria-label={t("activity.filters.profile")}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={profileId}
                onChange={(event) => setProfileId(event.currentTarget.value)}
              >
                <option value="">{t("activity.filters.allProfiles")}</option>
                {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1.5 text-sm">
              <span>{t("activity.filters.eventType")}</span>
              <select
                aria-label={t("activity.filters.eventType")}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={eventType}
                onChange={(event) => setEventType(event.currentTarget.value)}
              >
                <option value="">{t("activity.filters.allEventTypes")}</option>
                {EVENT_TYPES.map(([value, label]) => <option key={value} value={value}>{localizedEventLabel(value) || label}</option>)}
              </select>
            </label>
            <label className="grid gap-1.5 text-sm">
              <span>{t("activity.filters.outcome")}</span>
              <select
                aria-label={t("activity.filters.outcome")}
                className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={outcome}
                onChange={(event) => setOutcome(event.currentTarget.value)}
              >
                <option value="">{t("activity.filters.allOutcomes")}</option>
                {OUTCOMES.map(([value, label]) => <option key={value} value={value}>{localizedOutcomeLabel(value, label)}</option>)}
              </select>
            </label>
          </div>

          {events.length === 0 ? (
            <Empty className="rounded-xl border bg-card">
              <EmptyHeader>
                <EmptyTitle>{t("activity.noActivity")}</EmptyTitle>
                <EmptyDescription>{t("activity.emptyDescription")}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-hidden rounded-xl border bg-card">
              <div className="border-b px-4 py-3 text-sm text-muted-foreground" aria-live="polite">
                {t("activity.eventCount", {
                  count: events.length,
                  formattedCount: formatNumber(events.length, locale),
                })}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">{t("activity.columns.time")}</th>
                      <th className="px-4 py-3 font-medium">{t("activity.columns.event")}</th>
                      <th className="px-4 py-3 font-medium">{t("activity.columns.profileBatch")}</th>
                      <th className="px-4 py-3 font-medium">{t("activity.columns.outcome")}</th>
                      <th className="px-4 py-3 font-medium">{t("activity.columns.duration")}</th>
                      <th className="px-4 py-3 font-medium">{t("activity.columns.details")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {events.map((event) => (
                      <tr key={event.id} className="align-top hover:bg-muted/30">
                        <td className="whitespace-nowrap px-4 py-3"><time dateTime={event.occurredAt}>{formatDateTime(event.occurredAt, locale)}</time></td>
                        <td className="px-4 py-3">{localizedEventLabel(event.eventType)}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{event.profileName}</div>
                          <div className="text-xs text-muted-foreground">{event.batchName}</div>
                        </td>
                        <td className="px-4 py-3"><Badge variant="outline">{localizedStateLabel(event.toState)}</Badge></td>
                        <td className="whitespace-nowrap px-4 py-3">{durationLabel(event.durationMs)}</td>
                        <td className="px-4 py-3">
                          {event.jobRunId ? (
                            <Button variant="outline" size="sm" onClick={() => void showRunDetails(event)} disabled={detailLoading}>
                              {t("activity.viewRunDetails")}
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
                  <h2 id="activity-run-details" className="text-xl font-semibold">{t("activity.runDetails")}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{t("activity.runSummary", {
                    profile: detail.profileName,
                    batch: detail.batchName,
                    attempt: formatNumber(detail.attempt, locale),
                  })}</p>
                </div>
                <Button variant="outline" onClick={() => void openSource()} disabled={!detail.sourceUrl}>
                  {t("activity.openSourcePage")}
                </Button>
              </div>
              <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div><div className="text-xs text-muted-foreground">{t("activity.columns.outcome")}</div><div className="mt-1">{localizedStateLabel(detail.state)}</div></div>
                <div><div className="text-xs text-muted-foreground">{t("activity.columns.duration")}</div><div className="mt-1">{durationLabel(detail.durationMs)}</div></div>
                <div><div className="text-xs text-muted-foreground">{t("activity.started")}</div><div className="mt-1">{formatDateTime(detail.startedAt, locale)}</div></div>
                <div><div className="text-xs text-muted-foreground">{t("activity.finished")}</div><div className="mt-1">{detail.finishedAt ? formatDateTime(detail.finishedAt, locale) : t("activity.stillRunning")}</div></div>
              </div>
              {detail.errorCode && <p className="mt-3 text-sm">{t("activity.errorCode")}: <code>{detail.errorCode}</code></p>}
              <div className="mt-5 border-t pt-4">
                <h3 className="font-medium">{t("activity.structuredEvidence")}</h3>
                <p className="mt-1 text-xs text-muted-foreground">{t("activity.evidenceDisclosure")}</p>
                {detail.steps.length === 0 ? (
                  <p className="mt-3 text-sm text-muted-foreground">{t("activity.noStepEvidence")}</p>
                ) : (
                  <ul className="mt-3 divide-y rounded-lg border">
                    {detail.steps.map((step) => (
                      <li key={step.stepKey} className="grid gap-2 p-3 text-sm sm:grid-cols-[1fr_1fr_1fr]">
                        <div><span className="text-muted-foreground">{t("activity.stepLabel")}: </span>{step.stepKey}</div>
                        <div><span className="text-muted-foreground">{t("activity.stateLabel")}: </span>{localizedStateLabel(step.state)}</div>
                        <div><span className="text-muted-foreground">{t("activity.columns.duration")}: </span>{durationLabel(step.durationMs)}</div>
                        <div><span className="text-muted-foreground">{t("activity.started")}: </span>{step.startedAt ? formatDateTime(step.startedAt, locale) : t("activity.notRecorded")}</div>
                        <div><span className="text-muted-foreground">{t("activity.finished")}: </span>{step.finishedAt ? formatDateTime(step.finishedAt, locale) : t("activity.notRecorded")}</div>
                        {step.errorCode && <div><span className="text-muted-foreground">{t("activity.errorLabel")}: </span><code>{step.errorCode}</code></div>}
                        {step.completeness && <div><span className="text-muted-foreground">{t("activity.completenessLabel")}: </span>{translatedValue(`activity.completeness.${step.completeness}`, step.completeness)}</div>}
                        {(step.resultByteCount !== null || step.resultCharacterCount !== null) && (
                          <div><span className="text-muted-foreground">{t("activity.capturedMetadata")}: </span>
                            {step.resultByteCount === null ? "—" : formatNumber(step.resultByteCount, locale)} {t("activity.bytes")} · {step.resultCharacterCount === null ? "—" : formatNumber(step.resultCharacterCount, locale)} {t("activity.characters")}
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
