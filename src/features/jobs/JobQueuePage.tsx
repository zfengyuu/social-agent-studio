import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { appErrorMessage } from "@/lib/app-errors";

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

function errorMessage(error: unknown): string {
  return appErrorMessage(error, "Job queue is unavailable.");
}

function labelState(state: string): string {
  switch (state) {
    case "queued": return "Queued";
    case "running": return "Running";
    case "paused": return "Paused";
    case "cancelled": return "Cancelled";
    case "completed": return "Completed";
    case "succeeded": return "Succeeded";
    case "failed": return "Failed";
    case "unknown_result": return "Unknown result";
    default: return state;
  }
}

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
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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
        setError(errorMessage(loadError));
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

  async function createBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace || !selectedProfileId) return;
    const sourceUrls = draftSourceUrls;
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 80) {
      setActionError("Enter a batch name between 1 and 80 characters.");
      return;
    }
    if (sourceUrls.length < 1 || sourceUrls.length > 20) {
      setActionError("A batch must contain between 1 and 20 URLs.");
      return;
    }
    if (new Set(sourceUrls).size !== sourceUrls.length) {
      setActionError("A batch cannot contain the same URL twice.");
      return;
    }
    if (sourceUrls.some((value) => {
      try { return new URL(value).protocol !== "https:"; } catch { return true; }
    })) {
      setActionError("Use one supported HTTPS page URL per line.");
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
      setNotice("Batch queued.");
    } catch (createError) {
      setActionError(errorMessage(createError));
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
      setNotice("Read batch finished at its current safe boundary.");
    } catch (runError) {
      setActionError(errorMessage(runError));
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
      setActionError(errorMessage(controlError));
      setReloadKey((current) => current + 1);
    } finally {
      setBusyAction(null);
    }
  }

  if (loading) {
    return <section className="mx-auto w-full max-w-5xl p-5 lg:p-8" aria-live="polite">Loading job queue…</section>;
  }

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-5 lg:p-8">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-semibold tracking-tight">Job queue</h1>
          <Badge variant="outline">Read only</Badge>
        </div>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Queue supported page reads for one profile. The browser must already be open in worker mode; this page never opens a browser.
        </p>
      </header>

      {error ? (
        <Alert role="alert" className="flex items-center justify-between gap-3">
          <span>{error}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => setReloadKey((current) => current + 1)}>Reload</Button>
        </Alert>
      ) : null}

      {!workspace && !error ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No workspace selected</EmptyTitle>
            <EmptyDescription>Select a workspace before using the job queue.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}

      {workspace ? (
        <form className="space-y-4 rounded-xl border border-border bg-card p-4" onSubmit={(event) => void createBatch(event)}>
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">Add a read batch</h2>
            <p className="text-sm text-muted-foreground">Each URL must be a supported HTTPS page. Credential-like query parameters, credentials, and fragments are rejected.</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="job-batch-name" className="text-sm font-medium">Batch name</label>
              <Input id="job-batch-name" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="Research reading list" autoComplete="off" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="job-profile" className="text-sm font-medium">Profile</label>
              <select
                id="job-profile"
                aria-label="Profile"
                value={selectedProfileId}
                onChange={(event) => setSelectedProfileId(event.target.value)}
                disabled={profiles.length === 0}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {profiles.length === 0 ? <option value="">No active profiles</option> : null}
                {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
              </select>
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="job-source-urls" className="text-sm font-medium">Source URLs</label>
            <textarea
              id="job-source-urls"
              aria-label="Source URLs"
              value={urlLines}
              onChange={(event) => setUrlLines(event.target.value)}
              rows={5}
              placeholder="https://www.facebook.com/groups/…"
              className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <p className="text-xs text-muted-foreground">One URL per line · 1–20 URLs · page text is returned transiently and is never stored in the queue.</p>
          </div>
          {profiles.length === 0 ? <p className="text-sm text-muted-foreground">Create an active profile before adding a read batch.</p> : null}
          {selectedProfile ? (
            <div className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm">
              <p>
                Session for <span className="font-medium">{selectedProfile.name}</span>: {isOwnedWorker(sessionStatus) ? "open in worker mode in this app" : "not ready"}.
              </p>
              {!isOwnedWorker(sessionStatus) ? (
                <p className="mt-1 text-muted-foreground">Open this profile in Accounts and switch to worker mode. The job queue will not open it for you.</p>
              ) : null}
            </div>
          ) : null}
          {actionError ? <p role="alert" className="text-sm text-destructive">{actionError}</p> : null}
          {notice ? <p role="status" className="text-sm text-foreground">{notice}</p> : null}
          <Button type="submit" disabled={saving || !workspace || profiles.length === 0 || !selectedProfileId}>
            {saving ? "Adding…" : "Add read batch"}
          </Button>
        </form>
      ) : null}

      {workspace ? (
        <section aria-labelledby="queued-batches-heading" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 id="queued-batches-heading" className="text-lg font-semibold">Batches</h2>
              <p className="text-sm text-muted-foreground">The queue stores status and safe counts only, not page text or snapshots.</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => setReloadKey((current) => current + 1)}>Refresh queue</Button>
          </div>
          {batches.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No read batches yet.</EmptyTitle>
                <EmptyDescription>Add a batch above to queue supported read-only page tasks.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="space-y-3">
              {batches.map((batch) => {
                const canRun = batch.state === "queued" && isOwnedWorker(
                  batch.profileId === selectedProfileId ? sessionStatus : undefined,
                );
                const profileName = profiles.find((profile) => profile.id === batch.profileId)?.name ?? "Profile";
                const resultItems = batch.jobs.map((job) => ({ job, result: results[job.id] }));
                return (
                  <article key={batch.id} aria-label={`${batch.name} batch`} className="space-y-4 rounded-xl border border-border bg-card p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <h3 className="font-semibold">{batch.name}</h3>
                        <p className="text-sm text-muted-foreground">{profileName} · {batch.jobs.length} {batch.jobs.length === 1 ? "read" : "reads"}</p>
                      </div>
                      <Badge variant={batch.state === "failed" || batch.state === "unknown_result" ? "destructive" : "secondary"}>{labelState(batch.state)}</Badge>
                    </div>
                    <ul className="space-y-2">
                      {batch.jobs.map((job) => (
                        <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
                          <a className="max-w-full break-all text-primary underline-offset-4 hover:underline" href={job.sourceUrl} target="_blank" rel="noreferrer">{job.sourceUrl}</a>
                          <Badge variant="outline">{labelState(job.state)}</Badge>
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                      {batch.state === "queued" ? (
                        <>
                          <Button type="button" size="sm" disabled={!canRun || runningBatchId === batch.id} onClick={() => void runBatch(batch)} title={!canRun ? "Open the profile in this app in worker mode before running." : undefined}>
                            {runningBatchId === batch.id ? "Running…" : "Run batch"}
                          </Button>
                          <Button type="button" variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "pause")}>Pause</Button>
                          <Button type="button" variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "cancel")}>Cancel</Button>
                        </>
                      ) : null}
                      {batch.state === "running" ? (
                        <>
                          <Button type="button" variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "pause")}>Pause</Button>
                          <Button type="button" variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "cancel")}>Cancel</Button>
                        </>
                      ) : null}
                      {batch.state === "paused" ? (
                        <>
                          <Button type="button" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "resume")}>Resume</Button>
                          <Button type="button" variant="outline" size="sm" disabled={busyAction !== null} onClick={() => void controlBatch(batch, "cancel")}>Cancel</Button>
                        </>
                      ) : null}
                    </div>
                    {batch.state === "queued" && batch.profileId !== selectedProfileId ? (
                      <p className="text-xs text-muted-foreground">
                        Select {profileName} above to check its worker session before running this batch.
                      </p>
                    ) : null}
                    {batch.jobs.some((job) => job.state === "unknown_result") ? (
                      <p role="status" className="text-sm text-destructive">Unknown result is terminal. This item cannot be retried.</p>
                    ) : null}
                    {resultItems.filter(({ result }) => result).map(({ job, result }) => (
                      <section key={job.id} aria-label={`Read result ${job.ordinal + 1}`} className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Badge variant="outline">Untrusted page content</Badge>
                          <Button type="button" variant="ghost" size="sm" onClick={() => setResults((current) => {
                            const next = { ...current };
                            delete next[job.id];
                            return next;
                          })}>Clear read results</Button>
                        </div>
                        {result?.title ? <h4 className="font-medium">{result.title}</h4> : null}
                        {result?.errorCode ? <p className="text-sm text-destructive">Read failed: {labelState(result.errorCode.replace(/_/g, " "))}</p> : null}
                        {result?.visibleText ? <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-background p-3 text-xs">{result.visibleText}</pre> : null}
                        {result?.ariaSnapshot ? <details>
                          <summary className="cursor-pointer text-sm font-medium">Accessibility snapshot · untrusted</summary>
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
