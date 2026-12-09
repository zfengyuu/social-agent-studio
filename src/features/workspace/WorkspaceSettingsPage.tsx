import { useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import SecretSettingsPanel from "@/features/secrets/SecretSettingsPanel";
import { appErrorMessage } from "@/lib/app-errors";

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

function safeErrorMessage(error: unknown): string {
  return appErrorMessage(error, "Workspace data is unavailable.");
}

function LanguageOptions() {
  return (
    <>
      <option value="vi">Vietnamese</option>
      <option value="en">English</option>
    </>
  );
}

export default function WorkspaceSettingsPage() {
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [selected, setSelected] = useState<WorkspaceSettings | null>(null);
  const [databasePath, setDatabasePath] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newName, setNewName] = useState("New workspace");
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
          setError(safeErrorMessage(loadError));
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
      setNotice("Workspace created and selected.");
    } catch (createError) {
      setError(safeErrorMessage(createError));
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
      setError(safeErrorMessage(selectionError));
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
      setNotice("Workspace settings saved.");
    } catch (saveError) {
      setError(safeErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-5 lg:p-8">
      <header className="space-y-3">
        <Badge variant="outline" className="w-fit">
          Local settings
        </Badge>
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">Workspace settings</h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Create a local workspace and set its timezone and default content language.
          </p>
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {error}
          {loadFailed && (
            <Button
              className="ml-3"
              variant="outline"
              size="sm"
              onClick={() => setReloadKey((key) => key + 1)}
            >
              Retry
            </Button>
          )}
        </div>
      )}

      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}

      <section
        aria-labelledby="workspaces-heading"
        className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6"
      >
        <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 id="workspaces-heading" className="text-lg font-semibold">
              Workspaces
            </h2>
            <p className="text-sm text-muted-foreground">
              Workspace settings are stored locally and kept separate.
            </p>
          </div>
          {workspaces.length > 0 && !showCreateForm && (
            <Button variant="outline" onClick={() => setShowCreateForm(true)}>
              Add workspace
            </Button>
          )}
        </div>

        {loading ? (
          <p role="status" className="text-sm text-muted-foreground">
            Loading workspace settings…
          </p>
        ) : (
          <div className="flex flex-col gap-6">
            {workspaces.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border bg-muted/40 px-4 py-5 text-sm text-muted-foreground">
                Create your first workspace to get started.
              </p>
            ) : (
              <div className="grid gap-2">
                <label htmlFor="current-workspace" className="text-sm font-medium">
                  Current workspace
                </label>
                <select
                  id="current-workspace"
                  className="h-9 w-full max-w-xl rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
                  value={selected?.id ?? ""}
                  disabled={saving}
                  onChange={(event) => void handleSelect(event.currentTarget.value)}
                >
                  <option value="" disabled>
                    Select a workspace
                  </option>
                  {workspaces.map((workspace) => (
                    <option key={workspace.id} value={workspace.id}>
                      {workspace.name}
                    </option>
                  ))}
                </select>
                {selected && (
                  <p className="text-xs text-muted-foreground">
                    Selected workspace: <span className="font-medium text-foreground">{selected.name}</span>
                  </p>
                )}
              </div>
            )}

            {showCreateForm ? (
              <form onSubmit={(event) => void handleCreate(event)} className="grid gap-4">
                <div className="grid gap-2">
                  <label htmlFor="new-workspace-name" className="text-sm font-medium">
                    Workspace name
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
                    placeholder="New workspace"
                  />
                  <p className="text-xs text-muted-foreground">Use 1–80 characters.</p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid content-start gap-2">
                    <label htmlFor="new-workspace-timezone" className="text-sm font-medium">
                      Timezone (IANA)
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
                      Example: Asia/Ho_Chi_Minh or Europe/London.
                    </p>
                  </div>
                  <div className="grid content-start gap-2">
                    <label htmlFor="new-workspace-language" className="text-sm font-medium">
                      Default content language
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
                      This guides future content; the app interface is currently in English.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={saving}>
                    {saving ? "Creating…" : "Create workspace"}
                  </Button>
                  {workspaces.length > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saving}
                      onClick={() => setShowCreateForm(false)}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
              </form>
            ) : selected ? (
              <form onSubmit={(event) => void handleSaveSettings(event)} className="grid gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="grid content-start gap-2">
                    <label htmlFor="workspace-timezone" className="text-sm font-medium">
                      Timezone (IANA)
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
                      Enter a timezone from the IANA database.
                    </p>
                  </div>
                  <div className="grid content-start gap-2">
                    <label htmlFor="workspace-language" className="text-sm font-medium">
                      Default content language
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
                      Used as the workspace default for future content.
                    </p>
                  </div>
                </div>
                <div>
                  <Button type="submit" disabled={saving}>
                    {saving ? "Saving…" : "Save settings"}
                  </Button>
                </div>
              </form>
            ) : (
              <p className="text-sm text-muted-foreground">
                Select a workspace to view its settings.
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
        className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6"
      >
        <div className="mb-4 space-y-1">
          <h2 id="storage-heading" className="text-lg font-semibold">
            Storage
          </h2>
          <p className="text-sm text-muted-foreground">
            The local database path is shown for reference and cannot be changed here.
          </p>
        </div>
        <div className="grid max-w-3xl gap-2">
          <label htmlFor="database-location" className="text-sm font-medium">
            Database location
          </label>
          <Input
            id="database-location"
            aria-label="Database location"
            readOnly
            value={databasePath}
            className="font-mono text-xs"
          />
        </div>
      </section>
    </main>
  );
}
