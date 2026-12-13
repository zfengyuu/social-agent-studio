import { useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import SecretSettingsPanel from "@/features/secrets/SecretSettingsPanel";
import { appErrorKey } from "@/lib/app-errors";

type WorkspaceSummary = {
  id: string;
  name: string;
  isSelected: boolean;
};

type WorkspaceSettings = {
  id: string;
  name: string;
  timezone: string;
  contentLanguage: "en" | "vi";
};

type DatabaseInfo = {
  path: string;
};

const DEFAULT_TIMEZONE = "Asia/Ho_Chi_Minh";
const DEFAULT_CONTENT_LANGUAGE = "vi";

function LanguageOptions() {
  const { t } = useTranslation("workspace");
  return (
    <>
      <option value="vi">{t("languageVietnamese")}</option>
      <option value="en">{t("languageEnglish")}</option>
    </>
  );
}

export default function WorkspaceSettingsPage() {
  const { t } = useTranslation("workspace");
  const { t: errorsT } = useTranslation("errors");
  const safeErrorKey = (error: unknown) => appErrorKey(error, "backend.workspace_unavailable");
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [selected, setSelected] = useState<WorkspaceSettings | null>(null);
  const [databasePath, setDatabasePath] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newName, setNewName] = useState(() => t("namePlaceholder"));
  const [newTimezone, setNewTimezone] = useState(DEFAULT_TIMEZONE);
  const [newLanguage, setNewLanguage] = useState(DEFAULT_CONTENT_LANGUAGE);
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [contentLanguage, setContentLanguage] = useState(DEFAULT_CONTENT_LANGUAGE);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;

    async function loadWorkspaceData() {
      setLoading(true);
      setLoadFailed(false);
      setError(null);

      try {
        const [workspaceList, currentWorkspace, databaseInfo] = await Promise.all([
          invoke<WorkspaceSummary[]>("list_workspaces"),
          invoke<WorkspaceSettings | null>("get_selected_workspace"),
          invoke<DatabaseInfo>("get_database_info"),
        ]);

        if (!active) return;
        setWorkspaces(workspaceList);
        setSelected(currentWorkspace);
        setDatabasePath(databaseInfo.path);
        setShowCreateForm(workspaceList.length === 0);
        if (currentWorkspace) {
          setTimezone(currentWorkspace.timezone);
          setContentLanguage(currentWorkspace.contentLanguage);
        }
      } catch (loadError) {
        if (active) {
          setError(safeErrorKey(loadError));
          setLoadFailed(true);
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadWorkspaceData();
    return () => {
      active = false;
    };
  }, [reloadKey]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setLoadFailed(false);
    setError(null);
    setNotice(null);

    try {
      const created = await invoke<WorkspaceSettings>("create_workspace", {
        name: newName,
        timezone: newTimezone,
        contentLanguage: newLanguage,
      });
      setWorkspaces((current) => [
        ...current.map((workspace) => ({ ...workspace, isSelected: false })),
        { id: created.id, name: created.name, isSelected: true },
      ]);
      setSelected(created);
      setTimezone(created.timezone);
      setContentLanguage(created.contentLanguage);
      setShowCreateForm(false);
      setNotice("createdNotice");
    } catch (createError) {
      setError(safeErrorKey(createError));
    } finally {
      setSaving(false);
    }
  }

  async function handleSelect(workspaceId: string) {
    if (!workspaceId || workspaceId === selected?.id) return;
    setSaving(true);
    setLoadFailed(false);
    setError(null);
    setNotice(null);

    try {
      const current = await invoke<WorkspaceSettings>("select_workspace", {
        workspaceId,
      });
      setSelected(current);
      setTimezone(current.timezone);
      setContentLanguage(current.contentLanguage);
      setWorkspaces((items) =>
        items.map((workspace) => ({
          ...workspace,
          isSelected: workspace.id === current.id,
        })),
      );
    } catch (selectionError) {
      setError(safeErrorKey(selectionError));
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setSaving(true);
    setLoadFailed(false);
    setError(null);
    setNotice(null);

    try {
      const saved = await invoke<WorkspaceSettings>(
        "update_selected_workspace_settings",
        { timezone, contentLanguage },
      );
      setSelected(saved);
      setTimezone(saved.timezone);
      setContentLanguage(saved.contentLanguage);
      setNotice("savedNotice");
    } catch (saveError) {
      setError(safeErrorKey(saveError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 lg:p-6">
      <header className="space-y-2">
        <Badge variant="outline" className="w-fit">
          {t("badge")}
        </Badge>
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="max-w-2xl text-sm leading-5 text-muted-foreground">
            {t("description")}
          </p>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {errorsT(error)}
          {loadFailed && (
            <Button
              className="ml-3"
              variant="outline"
              size="sm"
              onClick={() => setReloadKey((key) => key + 1)}
            >
              {t("retry")}
            </Button>
          )}
        </div>
      )}

      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {t(notice)}
        </p>
      )}

      <section
        aria-labelledby="workspaces-heading"
        className="rounded-xl border border-border bg-card p-4 sm:p-5"
      >
        <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 id="workspaces-heading" className="text-lg font-semibold">
              {t("workspaces")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t("storedSeparately")}
            </p>
          </div>
          {workspaces.length > 0 && !showCreateForm && (
            <Button variant="outline" onClick={() => setShowCreateForm(true)}>
              {t("addWorkspace")}
            </Button>
          )}
        </div>

        {loading ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("loading")}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {workspaces.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border bg-muted/40 px-4 py-4 text-sm text-muted-foreground">
                {t("createFirst")}
              </p>
            ) : (
              <div className="grid gap-2">
                <label htmlFor="current-workspace" className="text-sm font-medium">
                  {t("current")}
                </label>
                <select
                  id="current-workspace"
                  className="h-9 w-full max-w-xl rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
                  value={selected?.id ?? ""}
                  disabled={saving}
                  onChange={(event) => void handleSelect(event.currentTarget.value)}
                >
                  <option value="" disabled>
                    {t("select")}
                  </option>
                  {workspaces.map((workspace) => (
                    <option key={workspace.id} value={workspace.id}>
                      {workspace.name}
                    </option>
                  ))}
                </select>
                {selected && (
                  <p className="text-xs text-muted-foreground">
                    {t("selected", { name: selected.name })}
                  </p>
                )}
              </div>
            )}

            {showCreateForm ? (
              <form onSubmit={(event) => void handleCreate(event)} className="grid gap-4">
                <div className="grid gap-2">
                  <label htmlFor="new-workspace-name" className="text-sm font-medium">
                    {t("name")}
                  </label>
                  <Input
                    id="new-workspace-name"
                    autoComplete="organization"
                    maxLength={80}
                    required
                    value={newName}
                    onChange={(event) => {
                      setNewName(event.currentTarget.value);
                      setError(null);
                      setNotice(null);
                    }}
                    placeholder={t("namePlaceholder")}
                  />
                  <p className="text-xs text-muted-foreground">{t("nameHint")}</p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid content-start gap-2">
                    <label htmlFor="new-workspace-timezone" className="text-sm font-medium">
                      {t("timezone")}
                    </label>
                    <Input
                      id="new-workspace-timezone"
                      maxLength={80}
                      required
                      value={newTimezone}
                      onChange={(event) => {
                        setNewTimezone(event.currentTarget.value);
                        setError(null);
                        setNotice(null);
                      }}
                      placeholder="Asia/Ho_Chi_Minh"
                    />
                    <p className="text-xs text-muted-foreground">
                      {t("timezoneExample")}
                    </p>
                  </div>
                  <div className="grid content-start gap-2">
                    <label htmlFor="new-workspace-language" className="text-sm font-medium">
                      {t("contentLanguageLabel")}
                    </label>
                    <select
                      id="new-workspace-language"
                      className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      value={newLanguage}
                      onChange={(event) => {
                        setNewLanguage(event.currentTarget.value);
                        setError(null);
                        setNotice(null);
                      }}
                    >
                      <LanguageOptions />
                    </select>
                    <p className="text-xs text-muted-foreground">
                      {t("contentLanguageCreateHint")}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={saving}>
                    {saving ? t("creating") : t("create")}
                  </Button>
                  {workspaces.length > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saving}
                      onClick={() => setShowCreateForm(false)}
                    >
                      {t("cancel")}
                    </Button>
                  )}
                </div>
              </form>
            ) : selected ? (
              <form onSubmit={(event) => void handleSaveSettings(event)} className="grid gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid content-start gap-2">
                    <label htmlFor="workspace-timezone" className="text-sm font-medium">
                      {t("timezone")}
                    </label>
                    <Input
                      id="workspace-timezone"
                      maxLength={80}
                      required
                      disabled={saving}
                      aria-invalid={Boolean(error)}
                      value={timezone}
                      onChange={(event) => {
                        setTimezone(event.currentTarget.value);
                        setError(null);
                        setNotice(null);
                      }}
                      placeholder="Asia/Ho_Chi_Minh"
                    />
                    <p className="text-xs text-muted-foreground">
                      {t("timezoneHint")}
                    </p>
                  </div>
                  <div className="grid content-start gap-2">
                    <label htmlFor="workspace-language" className="text-sm font-medium">
                      {t("contentLanguageLabel")}
                    </label>
                    <select
                      id="workspace-language"
                      className="h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
                      disabled={saving}
                      value={contentLanguage}
                      onChange={(event) => {
                        setContentLanguage(event.currentTarget.value as "en" | "vi");
                        setError(null);
                        setNotice(null);
                      }}
                    >
                      <LanguageOptions />
                    </select>
                    <p className="text-xs text-muted-foreground">
                      {t("contentLanguageHint")}
                    </p>
                  </div>
                </div>
                <div>
                  <Button type="submit" disabled={saving}>
                    {saving ? t("saving") : t("save")}
                  </Button>
                </div>
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("selectForSettings")}
              </p>
            )}
          </div>
        )}
      </section>

      <SecretSettingsPanel
        key={selected?.id ?? "no-workspace"}
        workspaceId={selected?.id ?? null}
      />

      <section
        aria-labelledby="storage-heading"
        className="rounded-xl border border-border bg-card p-4 sm:p-5"
      >
        <div className="mb-4 space-y-1">
          <h2 id="storage-heading" className="text-lg font-semibold">
            {t("storage")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("storageDescription")}
          </p>
        </div>
        <div className="grid max-w-3xl gap-2">
          <label htmlFor="database-location" className="text-sm font-medium">
            {t("databaseLocation")}
          </label>
          <Input
            id="database-location"
            aria-label={t("databaseLocation")}
            readOnly
            value={databasePath}
            className="font-mono text-xs"
          />
        </div>
      </section>
    </main>
  );
}
