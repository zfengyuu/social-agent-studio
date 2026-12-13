import { useEffect, useState, type FormEvent } from "react";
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
  ["publish", "automation.categories.publish"],
  ["engage", "automation.categories.engage"],
  ["browse", "automation.categories.browse"],
  ["inbox", "automation.categories.inbox"],
  ["account", "automation.categories.account"],
  ["media", "automation.categories.media"],
] as const;

const CATEGORY_LABEL_KEYS: Record<string, string> = Object.fromEntries(
  CATEGORIES.map(([value, key]) => [value, key]),
);

const STATUS_LABEL_KEYS: Record<string, string> = {
  BLOCKED: "automation.status.blocked",
  DEFERRED: "automation.status.deferred",
};

function platformLabel(platform: string): string {
  return PLATFORMS.find(([value]) => value === platform)?.[1] ?? platform;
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
  const { t } = useTranslation("operations");
  const { t: errorsT } = useTranslation("errors");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const hasUnsupportedInputs = Object.keys(template.inputSchema?.properties ?? {}).length > 0;

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName || hasUnsupportedInputs) return;

    setSaving(true);
    setErrorKey(null);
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
      setErrorKey(appErrorKey(saveError, "workflowDraftSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const categoryKey = CATEGORY_LABEL_KEYS[template.category];
  const statusKey = STATUS_LABEL_KEYS[template.status];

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
            {platformLabel(template.platform)} · {categoryKey ? t(categoryKey) : template.category}
          </p>
        </div>
        <Badge variant={template.status === "BLOCKED" ? "destructive" : "outline"}>
          {statusKey ? t(statusKey) : template.status}
        </Badge>
      </div>

      <p className="text-sm leading-6 text-muted-foreground">{template.objective}</p>

      {template.status === "BLOCKED" && template.dependsOn.length > 0 ? (
        <p className="text-sm">
          <span className="font-medium">{t("automation.declaredDependencies")}: </span>
          <span>{template.dependsOn.join(", ")}</span>
        </p>
      ) : null}

      {template.status === "DEFERRED" ? (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm leading-5">
          <span className="font-medium">{t("automation.referenceOnly")}: </span>
          <span>{template.safeguards.replace(/^Reference only:\s*/i, "")}</span>
        </p>
      ) : (
        <p className="rounded-lg bg-muted px-3 py-2 text-sm leading-5 text-muted-foreground">
          {template.safeguards}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <Badge variant="secondary">{t("automation.catalogOnly")}</Badge>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setCreating((current) => !current);
            setErrorKey(null);
          }}
        >
          {creating ? t("automation.cancelDraft") : t("automation.createLocalDraft")}
        </Button>
      </div>

      {creating ? (
        <form
          aria-label={t("automation.createDraftForm")}
          className="space-y-3 rounded-lg border border-border p-3"
          onSubmit={(event) => void saveDraft(event)}
        >
          <div className="space-y-1.5">
            <label htmlFor={`workflow-draft-name-${template.id}`} className="text-sm font-medium">
              {t("automation.draftName")}
            </label>
            <Input
              id={`workflow-draft-name-${template.id}`}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              required
              autoComplete="off"
              placeholder={t("automation.draftNamePlaceholder")}
              disabled={saving}
            />
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            {t("automation.draftInputsDisclosure")}
          </p>
          {hasUnsupportedInputs ? (
            <p role="alert" className="text-sm text-destructive">
              {t("automation.unsupportedInputs")}
            </p>
          ) : null}
          {errorKey ? <p role="alert" className="text-sm text-destructive">{errorsT(errorKey)}</p> : null}
          <Button type="submit" size="sm" disabled={saving || hasUnsupportedInputs || !name.trim()}>
            {saving ? t("automation.savingDraft") : t("automation.saveLocalDraft")}
          </Button>
        </form>
      ) : null}
    </article>
  );
}

export default function AutomationPage() {
  const { t, i18n } = useTranslation("operations");
  const { t: errorsT } = useTranslation("errors");
  const locale = uiLocaleFromLanguage(i18n.language);
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [drafts, setDrafts] = useState<WorkflowDraft[]>([]);
  const [recordings, setRecordings] = useState<WorkflowRecordingDraft[]>([]);
  const [recordingName, setRecordingName] = useState("");
  const [creatingRecording, setCreatingRecording] = useState(false);
  const [recordingErrorKey, setRecordingErrorKey] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [platform, setPlatform] = useState("");
  const [category, setCategory] = useState("");
  const [loading, setLoading] = useState(true);
  const [errorKey, setErrorKey] = useState<string | null>(null);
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
        setErrorKey(appErrorKey(loadError, "automationCatalogUnavailable"));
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
    setErrorKey(null);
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
          setErrorKey(appErrorKey(loadError, "automationCatalogUnavailable"));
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
    setErrorKey(null);
    setDrafts([]);
    setRecordings([]);
    try {
      const selected = await invoke<WorkspaceSummary | null>("get_selected_workspace");
      setWorkspace(selected);
      setWorkspaceLoaded(true);
      setReloadKey((key) => key + 1);
      if (!selected) setLoading(false);
    } catch (loadError) {
      setErrorKey(appErrorKey(loadError, "automationCatalogUnavailable"));
      setLoading(false);
    }
  }

  async function createRecording(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = recordingName.trim();
    if (!workspace || !name) return;
    setCreatingRecording(true);
    setRecordingErrorKey(null);
    try {
      const created = await invoke<WorkflowRecordingDraft>("create_workflow_recording", {
        workspaceId: workspace.id,
        name,
      });
      setRecordings((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      setRecordingName("");
    } catch (createError) {
      setRecordingErrorKey(appErrorKey(createError, "workflowRecordingCreateFailed"));
    } finally {
      setCreatingRecording(false);
    }
  }

  const pageTitle = (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
      <h1 className="text-2xl font-semibold tracking-tight">{t("automation.title")}</h1>
        <Badge variant="outline">F02-03</Badge>
      </div>
      <p className="max-w-3xl text-sm leading-5 text-muted-foreground">
        {t("automation.description", { count: formatNumber(57, locale) })}
      </p>
    </div>
  );

  if (!workspaceLoaded && loading) {
    return <section className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6">{pageTitle}<p role="status">{t("automation.loading")}</p></section>;
  }

  if (workspaceLoaded && !workspace && !errorKey) {
    return (
      <section className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6">
        {pageTitle}
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t("automation.noWorkspaceTitle")}</EmptyTitle>
            <EmptyDescription>{t("automation.noWorkspaceDescription")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6">
      {pageTitle}

      <Alert>
        <p className="text-sm leading-6">
          {t("automation.catalogDisclosure")}
        </p>
      </Alert>

      {workspace ? <SchedulerPanel workspace={workspace} /> : null}

      {workspace ? (
        <section aria-label={t("automation.recordingsSection")} className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">{t("automation.recordingsTitle")}</h2>
              <p className="max-w-2xl text-sm leading-5 text-muted-foreground">
                {t("automation.recordingsDescription")}
              </p>
            </div>
            <Badge variant="secondary">{t("automation.localOnly")}</Badge>
          </div>
          <form aria-label={t("automation.createRecordingForm")} className="flex flex-wrap items-end gap-3" onSubmit={(event) => void createRecording(event)}>
            <div className="min-w-56 flex-1 space-y-1.5">
              <label htmlFor="workflow-recording-name" className="text-sm font-medium">{t("automation.recordingName")}</label>
              <Input
                id="workflow-recording-name"
                value={recordingName}
                onChange={(event) => setRecordingName(event.target.value)}
                maxLength={80}
                required
                autoComplete="off"
                placeholder={t("automation.recordingNamePlaceholder")}
                disabled={creatingRecording}
              />
            </div>
            <Button type="submit" disabled={creatingRecording || !recordingName.trim()}>
              {creatingRecording ? t("automation.creatingRecording") : t("automation.createRecording")}
            </Button>
          </form>
          {recordingErrorKey ? <p role="alert" className="text-sm text-destructive">{errorsT(recordingErrorKey)}</p> : null}
          {recordings.length > 0 ? (
            <ul className="space-y-2" aria-label={t("automation.savedRecordings")}>
              {recordings.map((recording) => (
                <li key={recording.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                  <div>
                    <p className="font-medium">{recording.name}</p>
                    <p className="text-xs text-muted-foreground">{t("automation.recordingSummary", {
                      version: formatNumber(recording.version, locale),
                      count: recording.stepCount,
                      formattedCount: formatNumber(recording.stepCount, locale),
                    })}</p>
                  </div>
                  <a className="text-sm text-primary underline-offset-4 hover:underline" href={`#/automation/recorder/${recording.id}`}>
                    {t("automation.openRecorder")}
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("automation.recordingsEmpty")}</p>
          )}
        </section>
      ) : null}

      {errorKey ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/50 bg-destructive/5 p-3" role="alert">
          <p className="text-sm text-destructive">{errorsT(errorKey)}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void retryLoading()}>
            {t("automation.retry")}
          </Button>
        </div>
      ) : null}

      <section aria-label={t("automation.filters")} className="grid gap-3 rounded-xl border border-border bg-card p-4 md:grid-cols-[minmax(14rem,1fr)_12rem_12rem]">
        <div className="space-y-1.5">
          <label htmlFor="workflow-search" className="text-sm font-medium">{t("automation.search")}</label>
          <Input
            id="workflow-search"
            type="search"
            role="searchbox"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("automation.searchPlaceholder")}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="workflow-platform" className="text-sm font-medium">{t("automation.platform")}</label>
          <select
            id="workflow-platform"
            value={platform}
            onChange={(event) => setPlatform(event.target.value)}
            className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="">{t("automation.allPlatforms")}</option>
            {PLATFORMS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="workflow-category" className="text-sm font-medium">{t("automation.category")}</label>
          <select
            id="workflow-category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="">{t("automation.allCategories")}</option>
            {CATEGORIES.map(([value, labelKey]) => <option key={value} value={value}>{t(labelKey)}</option>)}
          </select>
        </div>
      </section>

      {workspace ? (
        <section aria-labelledby="saved-drafts-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="saved-drafts-heading" className="text-lg font-semibold">{t("automation.localDrafts")}</h2>
            <Badge variant="secondary">{formatNumber(drafts.length, locale)}</Badge>
          </div>
          {drafts.length > 0 ? (
            <ul className="flex flex-wrap gap-2" aria-label={t("automation.savedDrafts")}>
              {drafts.map((draft) => (
                <li key={draft.id} className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
                  <span className="font-medium">{draft.name}</span>
                  <span className="ml-2 text-muted-foreground">{t("automation.draftSummary", {
                    templateKey: draft.templateKey,
                    version: formatNumber(draft.version, locale),
                  })}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t("automation.draftsEmpty")}</p>
          )}
        </section>
      ) : null}

      <section aria-labelledby="workflow-results-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="workflow-results-heading" className="text-lg font-semibold">{t("automation.referenceTemplates")}</h2>
          <Badge variant="outline">{t("automation.resultsCount", {
            count: templates.length,
            formattedCount: formatNumber(templates.length, locale),
          })}</Badge>
        </div>
        {loading ? <p role="status">{t("automation.loadingReferences")}</p> : null}
        {!loading && templates.length === 0 ? (
          <Empty>
            <EmptyHeader>
            <EmptyTitle>{t("automation.noReferencesTitle")}</EmptyTitle>
            <EmptyDescription>{t("automation.noReferencesDescription")}</EmptyDescription>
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
