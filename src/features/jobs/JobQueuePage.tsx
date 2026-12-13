import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { appErrorKey } from "@/lib/app-errors";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatNumber } from "@/lib/locale-format";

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

type BrowserSessionStatus = {
  browserStatus: "closed" | "launching" | "running" | "busy";
  ownerLabel: string | null;
  controlMode: "worker" | "paused" | "manual" | null;
};

type JobSummary = {
  id: string;
  ordinal: number;
  sourceUrl: string;
  state: string;
};

type JobBatch = {
  id: string;
  profileId: string;
  name: string;
  state: string;
  createdAt: string;
  updatedAt: string;
  jobs: JobSummary[];
};

type JobReadOutput = {
  jobId: string;
  state: string;
  title: string | null;
  sourceUrl: string | null;
  visibleText: string | null;
  ariaSnapshot: string | null;
  completeness: string | null;
  errorCode: string | null;
};

function stateKey(state: string): string {
  switch (state) {
    case "queued": return "jobs.states.queued";
    case "running": return "jobs.states.running";
    case "paused": return "jobs.states.paused";
    case "cancelled": return "jobs.states.cancelled";
    case "completed": return "jobs.states.completed";
    case "succeeded": return "jobs.states.succeeded";
    case "failed": return "jobs.states.failed";
    case "unknown_result": return "jobs.states.unknownResult";
    default: return "jobs.states.unknown";
  }
}

type UiMessage = { namespace: "operations" | "errors"; key: string };

function isOwnedWorker(status: BrowserSessionStatus | undefined): boolean {
  return status?.browserStatus === "running"
    && status.ownerLabel === "This app"
    && status.controlMode === "worker";
}

function idempotencyKey(): string {
  return crypto.randomUUID();
}

function createPayloadFingerprint(
  workspaceId: string,
  profileId: string,
  name: string,
  sourceUrls: string[],
): string {
  return JSON.stringify([workspaceId, profileId, name, sourceUrls]);
}

export default function JobQueuePage() {
  const { t, i18n } = useTranslation("operations");
  const { t: errorsT } = useTranslation("errors");
  const locale = uiLocaleFromLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [batches, setBatches] = useState<JobBatch[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [sessionStatus, setSessionStatus] = useState<BrowserSessionStatus | undefined>();
  const [name, setName] = useState("");
  const [urlLines, setUrlLines] = useState("");
  const [results, setResults] = useState<Record<string, JobReadOutput>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningBatchId, setRunningBatchId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<UiMessage | null>(null);
  const [actionError, setActionError] = useState<UiMessage | null>(null);
  const [notice, setNotice] = useState<UiMessage | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const idempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const draftSourceUrls = urlLines.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  const draftFingerprint = createPayloadFingerprint(
    workspace?.id ?? "",
    selectedProfileId,
    name.trim(),
    draftSourceUrls,
  );

  useEffect(() => {
    if (idempotencyRef.current?.fingerprint !== draftFingerprint) {
      idempotencyRef.current = { fingerprint: draftFingerprint, key: idempotencyKey() };
    }
  }, [draftFingerprint]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const selectedWorkspace = await invoke<WorkspaceSummary | null>("get_selected_workspace");
        if (!active) return;
        setWorkspace(selectedWorkspace);
        if (!selectedWorkspace) {
          setProfiles([]);
          setBatches([]);
          setSelectedProfileId("");
          return;
        }
        const [activeProfiles, queue] = await Promise.all([
          invoke<ProfileSummary[]>("list_profiles", { archived: false }),
          invoke<JobBatch[]>("list_job_batches", { workspaceId: selectedWorkspace.id }),
        ]);
        if (!active) return;
        const availableProfiles = activeProfiles.filter((profile) => profile.status === "active");
        setProfiles(availableProfiles);
        setBatches(queue);
        setSelectedProfileId((current) =>
          availableProfiles.some((profile) => profile.id === current)
            ? current
            : availableProfiles[0]?.id ?? "",
        );
      } catch (loadError) {
        if (!active) return;
        setError({ namespace: "errors", key: appErrorKey(loadError, "jobQueueUnavailable") });
        setProfiles([]);
        setBatches([]);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [reloadKey]);

  useEffect(() => {
    let active = true;
    setSessionStatus(undefined);
    if (!selectedProfileId) return () => { active = false; };
    void invoke<BrowserSessionStatus>("get_profile_browser_status", {
      profileId: selectedProfileId,
    }).then((status) => {
      if (active) setSessionStatus(status);
    }).catch(() => {
      if (active) setSessionStatus(undefined);
    });
    return () => { active = false; };
  }, [selectedProfileId, reloadKey]);

  const selectedProfile = useMemo(
    () => profiles.find((profile) => profile.id === selectedProfileId),
    [profiles, selectedProfileId],
  );

  function messageText(message: UiMessage): string {
    return message.namespace === "errors" ? errorsT(message.key) : t(message.key);
  }

  async function createBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace || !selectedProfileId) return;
    const sourceUrls = draftSourceUrls;
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 80) {
      setActionError({ namespace: "operations", key: "jobs.validation.batchName" });
      return;
    }
    if (sourceUrls.length < 1 || sourceUrls.length > 20) {
      setActionError({ namespace: "operations", key: "jobs.validation.urlCount" });
      return;
    }
    if (new Set(sourceUrls).size !== sourceUrls.length) {
      setActionError({ namespace: "operations", key: "jobs.validation.duplicateUrls" });
      return;
    }
    if (sourceUrls.some((value) => {
      try { return new URL(value).protocol !== "https:"; } catch { return true; }
    })) {
      setActionError({ namespace: "operations", key: "jobs.validation.httpsUrl" });
      return;
    }

    setSaving(true);
    setActionError(null);
    setNotice(null);
    const fingerprint = createPayloadFingerprint(
      workspace.id,
      selectedProfileId,
      trimmedName,
      sourceUrls,
    );
    const requestKey = idempotencyRef.current?.fingerprint === fingerprint
      ? idempotencyRef.current.key
      : idempotencyKey();
    idempotencyRef.current = { fingerprint, key: requestKey };
    try {
      const created = await invoke<JobBatch>("create_profile_read_batch", {
        input: {
          workspaceId: workspace.id,
          profileId: selectedProfileId,
          name: trimmedName,
          idempotencyKey: requestKey,
          sourceUrls,
        },
      });
      setBatches((current) => [created, ...current.filter((batch) => batch.id !== created.id)]);
      idempotencyRef.current = null;
      setName("");
      setUrlLines("");
      setNotice({ namespace: "operations", key: "jobs.notices.batchQueued" });
    } catch (createError) {
      setActionError({ namespace: "errors", key: appErrorKey(createError, "jobQueueUnavailable") });
    } finally {
      setSaving(false);
    }
  }

  async function runBatch(batch: JobBatch) {
    if (!workspace || !isOwnedWorker(sessionStatus)) return;
    setRunningBatchId(batch.id);
    setActionError(null);
    setNotice(null);
    try {
      const response = await invoke<{ batch: JobBatch; results: JobReadOutput[] }>("run_job_batch", {
        workspaceId: workspace.id,
        batchId: batch.id,
      });
      setBatches((current) => current.map((item) => item.id === batch.id ? response.batch : item));
      setResults((current) => {
        const next = { ...current };
        for (const result of response.results) next[result.jobId] = result;
        return next;
      });
      setNotice({ namespace: "operations", key: "jobs.notices.batchRunFinished" });
    } catch (runError) {
      setActionError({ namespace: "errors", key: appErrorKey(runError, "jobQueueUnavailable") });
      setReloadKey((current) => current + 1);
    } finally {
      setRunningBatchId(null);
    }
  }

  async function controlBatch(batch: JobBatch, action: "pause" | "resume" | "cancel") {
    if (!workspace) return;
    setBusyAction(`${action}:${batch.id}`);
    setActionError(null);
    setNotice(null);
    const command = `${action}_job_batch`;
    try {
      const updated = await invoke<JobBatch>(command, {
        workspaceId: workspace.id,
        batchId: batch.id,
      });
      setBatches((current) => current.map((item) => item.id === batch.id ? updated : item));
    } catch (controlError) {
      setActionError({ namespace: "errors", key: appErrorKey(controlError, "jobQueueUnavailable") });
      setReloadKey((current) => current + 1);
    } finally {
      setBusyAction(null);
    }
  }

  if (loading) {
    return <section className="mx-auto w-full max-w-7xl p-4 lg:p-6" aria-live="polite" aria-busy="true">{t("jobs.loading")}</section>;
  }

  return (
    <section className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{t("jobs.title")}</h1>
          <Badge variant="outline">{t("jobs.readOnly")}</Badge>
        </div>
        <p className="max-w-3xl text-sm leading-5 text-muted-foreground">
          {t("jobs.description")}
        </p>
      </header>

      {error ? (
        <Alert role="alert" className="flex items-center justify-between gap-3">
          <span>{messageText(error)}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => setReloadKey((current) => current + 1)}>{t("jobs.reload")}</Button>
        </Alert>
      ) : null}

      {!workspace && !error ? (
        <Empty>
          <EmptyHeader>
          <EmptyTitle>{t("jobs.noWorkspaceTitle")}</EmptyTitle>
          <EmptyDescription>{t("jobs.selectWorkspace")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}

      {workspace ? (
        <form className="space-y-4 rounded-xl border border-border bg-card p-4" onSubmit={(event) => void createBatch(event)}>
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">{t("jobs.addBatchTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("jobs.addBatchDescription")}</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="job-batch-name" className="text-sm font-medium">{t("jobs.batchName")}</label>
              <Input id="job-batch-name" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder={t("jobs.batchNamePlaceholder")} autoComplete="off" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="job-profile" className="text-sm font-medium">{t("jobs.profile")}</label>
              <select
                id="job-profile"
                aria-label={t("jobs.profile")}
                value={selectedProfileId}
                onChange={(event) => setSelectedProfileId(event.target.value)}
                disabled={profiles.length === 0}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {profiles.length === 0 ? <option value="">{t("jobs.noActiveProfiles")}</option> : null}
                {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
              </select>
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="job-source-urls" className="text-sm font-medium">{t("jobs.sourceUrls")}</label>
            <textarea
              id="job-source-urls"
              aria-label={t("jobs.sourceUrls")}
              value={urlLines}
              onChange={(event) => setUrlLines(event.target.value)}
              rows={5}
              placeholder={t("jobs.sourceUrlsPlaceholder")}
              className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <p className="text-xs text-muted-foreground">{t("jobs.sourceUrlsDescription", {
              min: formatNumber(1, locale),
              max: formatNumber(20, locale),
            })}</p>
          </div>
          {profiles.length === 0 ? <p className="text-sm text-muted-foreground">{t("jobs.createProfileFirst")}</p> : null}
          {selectedProfile ? (
            <div className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm">
              <p>
                {t("jobs.sessionStatus", {
                  profile: selectedProfile.name,
                  status: t(isOwnedWorker(sessionStatus) ? "jobs.session.workerReady" : "jobs.session.notReady"),
                })}
              </p>
              {!isOwnedWorker(sessionStatus) ? (
                <p className="mt-1 text-muted-foreground">{t("jobs.openProfileInAccounts")}</p>
              ) : null}
            </div>
          ) : null}
          {actionError ? <p role="alert" className="text-sm text-destructive">{messageText(actionError)}</p> : null}
          {notice ? <p role="status" className="text-sm text-foreground">{messageText(notice)}</p> : null}
          <Button type="submit" disabled={saving || !workspace || profiles.length === 0 || !selectedProfileId}>
            {saving ? t("jobs.adding") : t("jobs.addBatchAction")}
          </Button>
        </form>
      ) : null}

      {workspace ? (
        <section aria-labelledby="queued-batches-heading" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="queued-batches-heading" className="text-lg font-semibold">{t("jobs.batchesTitle")}</h2>
              <p className="text-sm text-muted-foreground">{t("jobs.batchesDescription")}</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => setReloadKey((current) => current + 1)}>{t("jobs.refreshQueue")}</Button>
          </div>
          {batches.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>{t("jobs.emptyBatchesTitle")}</EmptyTitle>
                <EmptyDescription>{t("jobs.emptyBatchesDescription")}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="space-y-3">
              {batches.map((batch) => {
                const canRun = batch.state === "queued" && isOwnedWorker(
                  batch.profileId === selectedProfileId ? sessionStatus : undefined,
                );
                const profileName = profiles.find((profile) => profile.id === batch.profileId)?.name ?? t("jobs.profileFallback");
                const resultItems = batch.jobs.map((job) => ({ job, result: results[job.id] }));
                return (
                  <article key={batch.id} aria-label={`${batch.name} ${t("jobs.batchLabel")}`} className="space-y-4 rounded-xl border border-border bg-card p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <h3 className="font-semibold">{batch.name}</h3>
                        <p className="text-sm text-muted-foreground">{t("jobs.jobCount", {
                          profile: profileName,
                          count: batch.jobs.length,
                          formattedCount: formatNumber(batch.jobs.length, locale),
                        })}</p>
                      </div>
                      <Badge variant={batch.state === "failed" || batch.state === "unknown_result" ? "destructive" : "secondary"}>{t(stateKey(batch.state))}</Badge>
                    </div>
                    <ul className="space-y-2">
                      {batch.jobs.map((job) => (
                        <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                          <a className="max-w-full break-all text-primary underline-offset-4 hover:underline" href={job.sourceUrl} target="_blank" rel="noreferrer">{job.sourceUrl}</a>
                          <Badge variant="outline">{t(stateKey(job.state))}</Badge>
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                      {batch.state === "queued" ? (
                        <>
                          <Button type="button" size="sm" disabled={!canRun || runningBatchId === batch.id} onClick={() => void runBatch(batch)} title={!canRun ? t("jobs.runNeedsWorker") : undefined}>
                            {runningBatchId === batch.id ? t("jobs.running") : t("jobs.runBatch")}
                          </Button>
                          <Button type="button" variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "pause")}>{t("jobs.pause")}</Button>
                          <Button type="button" variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "cancel")}>{t("jobs.cancel")}</Button>
                        </>
                      ) : null}
                      {batch.state === "running" ? (
                        <>
                          <Button type="button" variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "pause")}>{t("jobs.pause")}</Button>
                          <Button type="button" variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "cancel")}>{t("jobs.cancel")}</Button>
                        </>
                      ) : null}
                      {batch.state === "paused" ? (
                        <>
                          <Button type="button" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "resume")}>{t("jobs.resume")}</Button>
                          <Button type="button" variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "cancel")}>{t("jobs.cancel")}</Button>
                        </>
                      ) : null}
                    </div>
                    {batch.state === "queued" && batch.profileId !== selectedProfileId ? (
                      <p className="text-xs text-muted-foreground">
                        {t("jobs.selectProfileBeforeRun", { profile: profileName })}
                      </p>
                    ) : null}
                    {batch.jobs.some((job) => job.state === "unknown_result") ? (
                      <p role="status" className="text-sm text-destructive">{t("jobs.unknownResultTerminal")}</p>
                    ) : null}
                    {resultItems.filter(({ result }) => result).map(({ job, result }) => (
                      <section key={job.id} aria-label={t("jobs.readResultLabel", { number: formatNumber(job.ordinal + 1, locale) })} className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Badge variant="outline">{t("jobs.untrustedPageContent")}</Badge>
                          <Button type="button" variant="ghost" size="sm" onClick={() => setResults((current) => {
                            const next = { ...current };
                            delete next[job.id];
                            return next;
                          })}>{t("jobs.clearReadResults")}</Button>
                        </div>
                        {result?.title ? <h4 className="font-medium">{result.title}</h4> : null}
                        {result?.errorCode ? <p className="text-sm text-destructive">{t("jobs.readFailed", {
                          error: errorsT(appErrorKey({ code: result.errorCode }, "jobReadFailed")),
                        })}</p> : null}
                        {result?.visibleText ? <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-background p-3 text-xs">{result.visibleText}</pre> : null}
                        {result?.ariaSnapshot ? <details>
                          <summary className="cursor-pointer text-sm font-medium">{t("jobs.accessibilitySnapshotUntrusted")}</summary>
                          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-background p-3 text-xs">{result.ariaSnapshot}</pre>
                        </details> : null}
                      </section>
                    ))}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : null}
    </section>
  );
}
