import { useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { appErrorMessage } from "@/lib/app-errors";
import SchedulerPanel from "@/features/schedules/SchedulerPanel";

type WorkspaceSummary = {
  id: string;
  name: string;
  timezone: string;
  contentLanguage: "en" | "vi";
};

type InputSchema = {
  type: "object";
  properties: Record<string, unknown>;
  additionalProperties: false;
};

type WorkflowTemplate = {
  id: string;
  title: string;
  platform: string;
  category: string;
  status: string;
  capabilityStatus: "catalog_only";
  templateVersion: number;
  dependsOn: string[];
  objective: string;
  safeguards: string;
  sourcePath: string;
  inputSchema: InputSchema;
};

type WorkflowDraft = {
  id: string;
  templateKey: string;
  name: string;
  state: "draft";
  version: number;
  createdAt: string;
};

type WorkflowRecordingDraft = {
  id: string;
  name: string;
  state: "draft";
  version: number;
  stepCount: number;
  createdAt: string;
  updatedAt: string;
};

const PLATFORMS = [
  ["facebook", "Facebook"],
  ["tiktok", "TikTok"],
  ["youtube", "YouTube"],
  ["threads", "Threads"],
  ["instagram", "Instagram"],
  ["x", "X"],
  ["reddit", "Reddit"],
  ["whatsapp", "WhatsApp"],
  ["google_flow", "Google Flow"],
] as const;

const CATEGORIES = [
  ["publish", "Publish"],
  ["engage", "Engage"],
  ["browse", "Browse"],
  ["inbox", "Inbox"],
  ["account", "Account"],
  ["media", "Media"],
] as const;

function errorMessage(error: unknown): string {
  return appErrorMessage(error, "Automation catalog is unavailable.");
}

function platformLabel(platform: string): string {
  return PLATFORMS.find(([value]) => value === platform)?.[1] ?? platform;
}

function categoryLabel(category: string): string {
  return CATEGORIES.find(([value]) => value === category)?.[1] ?? category;
}

function WorkflowCard({
  template,
  workspace,
  onDraftCreated,
}: {
  template: WorkflowTemplate;
  workspace: WorkspaceSummary;
  onDraftCreated: (draft: WorkflowDraft) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasUnsupportedInputs = Object.keys(template.inputSchema?.properties ?? {}).length > 0;

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || hasUnsupportedInputs) return;

    setSaving(true);
    setError(null);
    try {
      const draft = await invoke<WorkflowDraft>("create_workflow_draft", {
        workspaceId: workspace.id,
        templateKey: template.id,
        name: trimmedName,
        inputs: {},
      });
      onDraftCreated(draft);
      setCreating(false);
      setName("");
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <article
      aria-label={`${template.id} ${template.title}`}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-medium text-muted-foreground">{template.id}</p>
          <h2 className="text-base font-semibold leading-6">{template.title}</h2>
          <p className="text-sm text-muted-foreground">
            {platformLabel(template.platform)} · {categoryLabel(template.category)}
          </p>
        </div>
        <Badge variant={template.status === "BLOCKED" ? "destructive" : "outline"}>
          {template.status}
        </Badge>
      </div>

      <p className="text-sm leading-6 text-muted-foreground">{template.objective}</p>

      {template.status === "BLOCKED" && template.dependsOn.length > 0 ? (
        <p className="text-sm">
          <span className="font-medium">Declared dependencies: </span>
          <span>{template.dependsOn.join(", ")}</span>
        </p>
      ) : null}

      {template.status === "DEFERRED" ? (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm leading-5">
          <span className="font-medium">Reference only: </span>
          <span>{template.safeguards.replace(/^Reference only:\s*/i, "")}</span>
        </p>
      ) : (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm leading-5 text-muted-foreground">
          {template.safeguards}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <Badge variant="secondary">Catalog only · not executable</Badge>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setCreating((current) => !current);
            setError(null);
          }}
        >
          {creating ? "Cancel draft" : "Create local draft"}
        </Button>
      </div>

      {creating ? (
        <form
          aria-label="Create local workflow draft"
          className="space-y-3 rounded-lg border border-border p-3"
          onSubmit={(event) => void saveDraft(event)}
        >
          <div className="space-y-1.5">
            <label htmlFor={`workflow-draft-name-${template.id}`} className="text-sm font-medium">
              Draft name
            </label>
            <Input
              id={`workflow-draft-name-${template.id}`}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              required
              autoComplete="off"
              placeholder="Name this local draft"
              disabled={saving}
            />
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            No per-workflow inputs are approved yet. This saves only a local draft with empty parameters; it cannot run.
          </p>
          {hasUnsupportedInputs ? (
            <p role="alert" className="text-sm text-destructive">
              This template has inputs that this draft form cannot safely configure.
            </p>
          ) : null}
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <Button type="submit" size="sm" disabled={saving || hasUnsupportedInputs || !name.trim()}>
            {saving ? "Saving…" : "Save local draft"}
          </Button>
        </form>
      ) : null}
    </article>
  );
}

export default function AutomationPage() {
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [drafts, setDrafts] = useState<WorkflowDraft[]>([]);
  const [recordings, setRecordings] = useState<WorkflowRecordingDraft[]>([]);
  const [recordingName, setRecordingName] = useState("");
  const [creatingRecording, setCreatingRecording] = useState(false);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [platform, setPlatform] = useState("");
  const [category, setCategory] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    void invoke<WorkspaceSummary | null>("get_selected_workspace")
      .then((selected) => {
        if (!active) return;
        setWorkspace(selected);
        setWorkspaceLoaded(true);
        setLoading(false);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        setWorkspaceLoaded(true);
        setError(errorMessage(loadError));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!workspace) {
      setTemplates([]);
      setDrafts([]);
      setRecordings([]);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);
    void Promise.all([
      invoke<WorkflowTemplate[]>("list_workflow_templates", {
        search: search.trim() || null,
        platform: platform || null,
        category: category || null,
      }),
      invoke<WorkflowDraft[]>("list_workflow_drafts", { workspaceId: workspace.id }),
      invoke<WorkflowRecordingDraft[]>("list_workflow_recordings", { workspaceId: workspace.id }),
    ])
      .then(([items, savedDrafts, savedRecordings]) => {
        if (!active) return;
        setTemplates(items);
        setDrafts(savedDrafts);
        setRecordings(savedRecordings);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setDrafts([]);
          setRecordings([]);
          setError(errorMessage(loadError));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspace, search, platform, category, reloadKey]);

  async function retryLoading() {
    setLoading(true);
    setError(null);
    setDrafts([]);
    setRecordings([]);
    try {
      const selected = await invoke<WorkspaceSummary | null>("get_selected_workspace");
      setWorkspace(selected);
      setWorkspaceLoaded(true);
      setReloadKey((key) => key + 1);
      if (!selected) setLoading(false);
    } catch (loadError) {
      setError(errorMessage(loadError));
      setLoading(false);
    }
  }

  async function createRecording(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = recordingName.trim();
    if (!workspace || !name) return;
    setCreatingRecording(true);
    setRecordingError(null);
    try {
      const created = await invoke<WorkflowRecordingDraft>("create_workflow_recording", {
        workspaceId: workspace.id,
        name,
      });
      setRecordings((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      setRecordingName("");
    } catch (createError) {
      setRecordingError(errorMessage(createError));
    } finally {
      setCreatingRecording(false);
    }
  }

  const pageTitle = (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Automation catalog</h1>
        <Badge variant="outline">F02-03</Badge>
      </div>
      <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
        Browse the 57 documented workflow references. Every entry is catalog-only; external actions are not available here.
      </p>
    </div>
  );

  if (!workspaceLoaded && loading) {
    return <section className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-5 lg:p-8">{pageTitle}<p role="status">Loading automation catalog…</p></section>;
  }

  if (workspaceLoaded && !workspace && !error) {
    return (
      <section className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-5 lg:p-8">
        {pageTitle}
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No workspace selected</EmptyTitle>
            <EmptyDescription>Select a workspace to view automation drafts.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-5 lg:p-8">
      {pageTitle}

      <Alert>
        <p className="text-sm leading-6">
          These templates are planning references, not proof of working integrations. Categories are app-derived labels, not metadata from the observed reference. BLOCKED items list declared dependencies; DEFERRED items stay reference-only. No template can be run.
        </p>
      </Alert>

      {workspace ? <SchedulerPanel workspace={workspace} /> : null}

      {workspace ? (
        <section aria-label="Local fixture recordings" className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Local fixture recordings</h2>
              <p className="max-w-2xl text-sm leading-5 text-muted-foreground">
                Separate from the W001–W057 catalog. Record and replay only the embedded local sample fixture; these drafts cannot run on profiles or websites.
              </p>
            </div>
            <Badge variant="secondary">Local only</Badge>
          </div>
          <form aria-label="Create a local fixture recording" className="flex flex-wrap items-end gap-3" onSubmit={(event) => void createRecording(event)}>
            <div className="min-w-56 flex-1 space-y-1.5">
              <label htmlFor="workflow-recording-name" className="text-sm font-medium">Recording name</label>
              <Input
                id="workflow-recording-name"
                value={recordingName}
                onChange={(event) => setRecordingName(event.target.value)}
                maxLength={80}
                required
                autoComplete="off"
                placeholder="Name this local fixture recording"
                disabled={creatingRecording}
              />
            </div>
            <Button type="submit" disabled={creatingRecording || !recordingName.trim()}>
              {creatingRecording ? "Creating…" : "Create fixture recording"}
            </Button>
          </form>
          {recordingError ? <p role="alert" className="text-sm text-destructive">{recordingError}</p> : null}
          {recordings.length > 0 ? (
            <ul className="space-y-2" aria-label="Saved local fixture recordings">
              {recordings.map((recording) => (
                <li key={recording.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                  <div>
                    <p className="font-medium">{recording.name}</p>
                    <p className="text-xs text-muted-foreground">Version {recording.version} · {recording.stepCount} redacted steps · draft only</p>
                  </div>
                  <a className="text-sm text-primary underline-offset-4 hover:underline" href={`#/automation/recorder/${recording.id}`}>
                    Open local recorder
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No local fixture recordings saved in this workspace.</p>
          )}
        </section>
      ) : null}

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/50 bg-destructive/5 p-3" role="alert">
          <p className="text-sm text-destructive">{error}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void retryLoading()}>
            Retry
          </Button>
        </div>
      ) : null}

      <section aria-label="Workflow filters" className="grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-[minmax(14rem,1fr)_12rem_12rem]">
        <div className="space-y-1.5">
          <label htmlFor="workflow-search" className="text-sm font-medium">Search workflows</label>
          <Input
            id="workflow-search"
            type="search"
            role="searchbox"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by name or reference ID"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="workflow-platform" className="text-sm font-medium">Platform</label>
          <select
            id="workflow-platform"
            value={platform}
            onChange={(event) => setPlatform(event.target.value)}
            className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="">All platforms</option>
            {PLATFORMS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="workflow-category" className="text-sm font-medium">Category</label>
          <select
            id="workflow-category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="">All categories</option>
            {CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </section>

      {workspace ? (
        <section aria-labelledby="saved-drafts-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="saved-drafts-heading" className="text-lg font-semibold">Local drafts</h2>
            <Badge variant="secondary">{drafts.length}</Badge>
          </div>
          {drafts.length > 0 ? (
            <ul className="flex flex-wrap gap-2" aria-label="Saved local drafts">
              {drafts.map((draft) => (
                <li key={draft.id} className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
                  <span className="font-medium">{draft.name}</span>
                  <span className="ml-2 text-muted-foreground">{draft.templateKey} · Draft v{draft.version} · cannot run</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No local workflow drafts saved in this workspace.</p>
          )}
        </section>
      ) : null}

      <section aria-labelledby="workflow-results-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="workflow-results-heading" className="text-lg font-semibold">Reference templates</h2>
          <Badge variant="outline">{templates.length} shown</Badge>
        </div>
        {loading ? <p role="status">Loading workflow references…</p> : null}
        {!loading && templates.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No workflow references found</EmptyTitle>
              <EmptyDescription>Change the search or filters to see available references.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}
        <div className="grid gap-3 lg:grid-cols-2">
          {templates.map((template) => (
            <WorkflowCard
              key={template.id}
              template={template}
              workspace={workspace!}
              onDraftCreated={(draft) => setDrafts((current) => [draft, ...current.filter((item) => item.id !== draft.id)])}
            />
          ))}
        </div>
      </section>
    </section>
  );
}
