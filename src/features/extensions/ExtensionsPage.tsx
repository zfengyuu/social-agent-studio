import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { appErrorKey } from "@/lib/app-errors";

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

type ExtensionSummary = {
  id: string;
  name: string;
  version: string;
  description: string | null;
  contentHash: string;
  permissions: string[];
  optionalPermissions: string[];
  hostPermissions: string[];
  optionalHostPermissions: string[];
  contentScriptMatches: string[];
  externallyConnectableMatches: string[];
  approvedAt: string | null;
};

function PermissionList({ label, items }: { label: string; items: string[] }) {
  const { t } = useTranslation("system");
  return (
    <div className="space-y-1">
      <h4 className="text-xs font-medium text-foreground">{label}</h4>
      {items.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={label}>
          {items.map((item, index) => (
            <li key={`${item}-${index}`}>
              <Badge variant="outline" className="max-w-full break-all font-normal">
                {item}
              </Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">{t("extensions.noneDeclared")}</p>
      )}
    </div>
  );
}

export default function ExtensionsPage() {
  const { t } = useTranslation("system");
  const { t: errorsT } = useTranslation("errors");
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [extensions, setExtensions] = useState<ExtensionSummary[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [assignments, setAssignments] = useState<string[]>([]);
  const [assignmentsLoadFailed, setAssignmentsLoadFailed] = useState(false);
  const [assignmentReloadKey, setAssignmentReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [assignmentsLoading, setAssignmentsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ key: string; values?: Record<string, string> } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [approvalTarget, setApprovalTarget] = useState<ExtensionSummary | null>(null);
  const [approvalAcknowledged, setApprovalAcknowledged] = useState(false);
  const [removalTarget, setRemovalTarget] = useState<ExtensionSummary | null>(null);

  useEffect(() => {
    let active = true;

    async function loadExtensions() {
      setLoading(true);
      setError(null);

      try {
        const [selectedWorkspace, activeProfiles] = await Promise.all([
          invoke<WorkspaceSummary | null>("get_selected_workspace"),
          invoke<ProfileSummary[]>("list_profiles", { archived: false }),
        ]);
        if (!active) return;

        const availableProfiles = activeProfiles.filter(
          (profile) => profile.status === "active",
        );
        setWorkspace(selectedWorkspace);
        setProfiles(availableProfiles);

        if (!selectedWorkspace) {
          setExtensions([]);
          setSelectedProfileId("");
          setAssignments([]);
          return;
        }

        const items = await invoke<ExtensionSummary[]>("list_extensions", {
          workspaceId: selectedWorkspace.id,
        });
        if (!active) return;

        setExtensions(items);
        const stillAvailable = availableProfiles.some(
          (profile) => profile.id === selectedProfileId,
        );
        const nextProfileId = stillAvailable
          ? selectedProfileId
          : (availableProfiles[0]?.id ?? "");
        setSelectedProfileId(nextProfileId);
        if (!nextProfileId) setAssignments([]);
      } catch (loadError) {
        if (active) setError(appErrorKey(loadError, "errors.extensionLibraryUnavailable"));
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadExtensions();
    return () => {
      active = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    if (!workspace || !selectedProfileId) {
      setAssignments([]);
      setAssignmentsLoadFailed(false);
      setAssignmentsLoading(false);
      return;
    }

    let active = true;
    setAssignmentsLoading(true);
    setAssignments([]);
    setAssignmentsLoadFailed(false);
    setError(null);
    void invoke<string[]>("get_profile_extension_assignments", {
      workspaceId: workspace.id,
      profileId: selectedProfileId,
    })
      .then((ids) => {
        if (active) setAssignments(ids);
      })
      .catch(() => {
        if (active) {
          setAssignmentsLoadFailed(true);
        }
      })
      .finally(() => {
        if (active) setAssignmentsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [workspace?.id, selectedProfileId, assignmentReloadKey]);

  const selectedProfile = profiles.find(
    (profile) => profile.id === selectedProfileId,
  );

  async function handleImport() {
    if (!workspace) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const imported = await invoke<ExtensionSummary | null>("import_extension", {
        workspaceId: workspace.id,
      });
      if (!imported) return;
      setNotice({ key: "extensions.importedNotice", values: { name: imported.name } });
      setReloadKey((key) => key + 1);
    } catch (importError) {
      setError(appErrorKey(importError, "errors.extensionLibraryUnavailable"));
    } finally {
      setSaving(false);
    }
  }

  async function handleApprove() {
    if (!workspace || !approvalTarget || !approvalAcknowledged) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await invoke<ExtensionSummary>("approve_extension", {
        workspaceId: workspace.id,
        extensionId: approvalTarget.id,
        contentHash: approvalTarget.contentHash,
      });
      setApprovalTarget(null);
      setApprovalAcknowledged(false);
      setNotice({ key: "extensions.approvedNotice" });
      setReloadKey((key) => key + 1);
    } catch (approvalError) {
      setError(appErrorKey(approvalError, "errors.extensionLibraryUnavailable"));
    } finally {
      setSaving(false);
    }
  }

  async function handleAssignmentChange(extension: ExtensionSummary, checked: boolean) {
    if (
      !workspace || !selectedProfile || !extension.approvedAt
      || assignmentsLoading || assignmentsLoadFailed
    ) return;
    const nextAssignments = checked
      ? [...assignments.filter((id) => id !== extension.id), extension.id]
      : assignments.filter((id) => id !== extension.id);

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const savedAssignments = await invoke<string[]>(
        "set_profile_extension_assignments",
        {
          workspaceId: workspace.id,
          profileId: selectedProfile.id,
          extensionIds: nextAssignments,
        },
      );
      setAssignments(savedAssignments);
      setNotice({
        key: checked ? "extensions.assignedNotice" : "extensions.unassignedNotice",
        values: { name: selectedProfile.name },
      });
    } catch (assignmentError) {
      setError(appErrorKey(assignmentError, "errors.extensionLibraryUnavailable"));
    } finally {
      setSaving(false);
    }
  }

  async function handleRemove() {
    if (!workspace || !removalTarget) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await invoke<void>("remove_extension", {
        workspaceId: workspace.id,
        extensionId: removalTarget.id,
        contentHash: removalTarget.contentHash,
      });
      setRemovalTarget(null);
      setNotice({ key: "extensions.removedNotice" });
      setReloadKey((key) => key + 1);
    } catch (removeError) {
      setError(appErrorKey(removeError, "errors.extensionLibraryUnavailable"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 lg:p-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <Badge variant="outline" className="w-fit">{t("extensions.badge")}</Badge>
          <h1 className="text-2xl font-semibold tracking-tight">{t("extensions.title")}</h1>
          <p className="max-w-2xl text-sm leading-5 text-muted-foreground">
            {t("extensions.description")}
          </p>
        </div>
        {workspace && (
          <Button
            type="button"
            onClick={() => void handleImport()}
            disabled={loading || saving}
          >
            {t("extensions.import")}
          </Button>
        )}
      </header>

      <aside className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm leading-6" aria-label={t("extensions.securityNotice")}>
        <p className="font-medium">{t("extensions.reviewTrust")}</p>
        <p className="text-muted-foreground">
          {t("extensions.trustDescription")}
        </p>
      </aside>

      <section className="rounded-xl border border-border bg-card p-4 sm:p-5" aria-labelledby="extension-runtime-heading">
        <h2 id="extension-runtime-heading" className="text-sm font-medium">{t("extensions.browserRuntime")}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {t("extensions.runtimeDescription")}
        </p>
      </section>

      {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{errorsT(error)}</p>}
      {assignmentsLoadFailed && selectedProfile && (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between">
          <span>{t("extensions.assignmentsLoadFailed")}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={assignmentsLoading || saving}
            onClick={() => setAssignmentReloadKey((key) => key + 1)}
          >
            {t("extensions.retryAssignments")}
          </Button>
        </div>
      )}
      {assignmentsLoading && selectedProfile && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("extensions.loadingAssignments", { name: selectedProfile.name })}
        </p>
      )}
      {notice && <p role="status" className="rounded-lg border border-border bg-muted/40 p-3 text-sm">{t(notice.key, notice.values ?? {})}</p>}

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">{t("extensions.loading")}</p>
      ) : !workspace ? (
        <Empty className="min-h-44 border border-border bg-card">
          <EmptyHeader>
            <EmptyTitle>{t("extensions.noWorkspace")}</EmptyTitle>
            <EmptyDescription>{t("extensions.selectWorkspace")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <section className="flex flex-col gap-2 sm:max-w-sm" aria-label={t("extensions.assignmentTarget")}>
            <label htmlFor="extension-profile" className="text-sm font-medium">{t("extensions.assignToProfile")}</label>
            <select
              id="extension-profile"
              className="h-9 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              value={selectedProfileId}
              disabled={profiles.length === 0 || saving}
              onChange={(event) => setSelectedProfileId(event.target.value)}
            >
              {profiles.length === 0 ? (
                <option value="">{t("extensions.noActiveProfiles")}</option>
              ) : (
                profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>{profile.name}</option>
                ))
              )}
            </select>
            {selectedProfile && (
              <p className="text-xs text-muted-foreground">
                {t("extensions.assignmentsRestart", { name: selectedProfile.name })}
              </p>
            )}
          </section>

          {profiles.length === 0 && (
            <p className="rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
              {t("extensions.createProfileFirst")}
            </p>
          )}

          {extensions.length === 0 ? (
            <Empty className="min-h-52 border border-border bg-card">
              <EmptyHeader>
                <EmptyTitle>{t("extensions.noImported")}</EmptyTitle>
                <EmptyDescription>
                  {t("extensions.importToInspect")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
              <section className="flex flex-col gap-3" aria-label={t("extensions.extensionList")}>
              {extensions.map((item) => {
                const approved = Boolean(item.approvedAt);
                const assigned = assignments.includes(item.id);
                return (
                  <article key={item.id} className="rounded-xl border border-border bg-card p-4 sm:p-5">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-semibold" data-testid={`extension-name-${item.id}`}>{item.name}</h2>
                          <Badge variant={approved ? "secondary" : "outline"}>
                            {approved ? t("extensions.approved") : t("extensions.approvalRequired")}
                          </Badge>
                          <Badge variant="outline">{t("extensions.version", { version: item.version })}</Badge>
                        </div>
                        {item.description && <p className="text-sm leading-6 text-muted-foreground">{item.description}</p>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {!approved && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={saving}
                            aria-label={t("extensions.reviewApproveNamed", { name: item.name })}
                            onClick={() => {
                              setApprovalAcknowledged(false);
                              setApprovalTarget(item);
                            }}
                          >
                            {t("extensions.reviewApprove")}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="destructive"
                          disabled={saving}
                          aria-label={t("extensions.removeNamed", { name: item.name })}
                          onClick={() => setRemovalTarget(item)}
                        >
                          {t("extensions.remove")}
                        </Button>
                      </div>
                    </div>

                    <details className="mt-4 rounded-lg border border-border/70 p-3">
                      <summary className="cursor-pointer text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
                        {t("extensions.reviewPermissions")}
                      </summary>
                      <div className="mt-4 grid gap-4 sm:grid-cols-2">
                        <PermissionList label={t("extensions.apiPermissions")} items={item.permissions} />
                        <PermissionList label={t("extensions.optionalApiPermissions")} items={item.optionalPermissions} />
                        <PermissionList label={t("extensions.hostPermissions")} items={item.hostPermissions} />
                        <PermissionList label={t("extensions.optionalHostPermissions")} items={item.optionalHostPermissions} />
                        <PermissionList label={t("extensions.contentScriptMatches")} items={item.contentScriptMatches} />
                        <PermissionList label={t("extensions.externalMatches")} items={item.externallyConnectableMatches} />
                      </div>
                    </details>

                    <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4">
                      <label className="flex items-start gap-3 text-sm">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 accent-primary disabled:opacity-50"
                          aria-label={t("extensions.enableNamed", { name: item.name, profile: selectedProfile?.name ?? t("extensions.selectedProfile") })}
                          checked={assigned}
                          disabled={!approved || !selectedProfile || assignmentsLoading || assignmentsLoadFailed || saving}
                          onChange={(event) => void handleAssignmentChange(item, event.target.checked)}
                        />
                        <span>
                          <span className="font-medium">{t("extensions.enableSelected")}</span>
                          <span className="block text-xs leading-5 text-muted-foreground">
                            {approved
                              ? selectedProfile
                                ? t("extensions.allowedOnly", { name: selectedProfile.name })
                                : t("extensions.createProfileToAssign")
                              : t("extensions.approveExact")}
                          </span>
                        </span>
                      </label>
                      {assigned && selectedProfile && (
                        <p className="text-xs text-muted-foreground">{t("extensions.assignedTo", { name: selectedProfile.name })}</p>
                      )}
                    </div>
                  </article>
                );
              })}
            </section>
          )}
        </>
      )}

      <Dialog
        open={Boolean(approvalTarget)}
        onOpenChange={(open) => {
          if (!open && !saving) {
            setApprovalTarget(null);
            setApprovalAcknowledged(false);
          }
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("extensions.approveTitle", { name: approvalTarget?.name ?? t("extensions.approveDefaultName") })}</DialogTitle>
            <DialogDescription>
              {t("extensions.approvalScope", { workspace: workspace?.name ?? t("extensions.selectedWorkspace") })}
            </DialogDescription>
          </DialogHeader>
          {approvalTarget && (
            <div className="grid gap-4 sm:grid-cols-2">
              <PermissionList label={t("extensions.apiPermissions")} items={approvalTarget.permissions} />
              <PermissionList label={t("extensions.optionalApiPermissions")} items={approvalTarget.optionalPermissions} />
              <PermissionList label={t("extensions.hostPermissions")} items={approvalTarget.hostPermissions} />
              <PermissionList label={t("extensions.optionalHostPermissions")} items={approvalTarget.optionalHostPermissions} />
              <PermissionList label={t("extensions.contentScriptMatches")} items={approvalTarget.contentScriptMatches} />
              <PermissionList label={t("extensions.externalMatches")} items={approvalTarget.externallyConnectableMatches} />
              <p className="sm:col-span-2 break-all text-xs text-muted-foreground">
                {t("extensions.contentHash", { hash: approvalTarget.contentHash })}
              </p>
            </div>
          )}
          {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{errorsT(error)}</p>}
          <label className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm leading-6">
            <input
              type="checkbox"
              className="mt-1 size-4 accent-primary"
              checked={approvalAcknowledged}
              onChange={(event) => setApprovalAcknowledged(event.target.checked)}
              aria-label={t("extensions.acknowledgement")}
            />
            <span>
              {t("extensions.acknowledgementText")}
            </span>
          </label>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => {
                setApprovalTarget(null);
                setApprovalAcknowledged(false);
              }}
            >
              {t("extensions.approvalCancel")}
            </Button>
            <Button type="button" disabled={!approvalAcknowledged || saving} onClick={() => void handleApprove()}>
              {saving ? t("extensions.approving") : t("extensions.approve")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(removalTarget)}
        onOpenChange={(open) => {
          if (!open && !saving) setRemovalTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("extensions.removeTitle", { name: removalTarget?.name ?? t("extensions.approveDefaultName") })}</DialogTitle>
            <DialogDescription>
              {t("extensions.removalDescription")}
            </DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{errorsT(error)}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setRemovalTarget(null)}>
              {t("extensions.approvalCancel")}
            </Button>
            <Button type="button" variant="destructive" disabled={saving} onClick={() => void handleRemove()}>
              {saving ? t("extensions.removing") : t("extensions.confirmRemove")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
