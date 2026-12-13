import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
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

function safeErrorMessage(error: unknown): string {
  return appErrorMessage(error, "Extension library is unavailable.");
}

function PermissionList({ label, items }: { label: string; items: string[] }) {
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
        <p className="text-xs text-muted-foreground">None declared.</p>
      )}
    </div>
  );
}

export default function ExtensionsPage() {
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
  const [notice, setNotice] = useState<string | null>(null);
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
        if (active) setError(safeErrorMessage(loadError));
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
      setNotice(`${imported.name} imported. Review its permissions before approval.`);
      setReloadKey((key) => key + 1);
    } catch (importError) {
      setError(safeErrorMessage(importError));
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
      setNotice("Approved for this workspace.");
      setReloadKey((key) => key + 1);
    } catch (approvalError) {
      setError(safeErrorMessage(approvalError));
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
      setNotice(
        checked
          ? `Assigned to ${selectedProfile.name}.`
          : `Removed from ${selectedProfile.name}.`,
      );
    } catch (assignmentError) {
      setError(safeErrorMessage(assignmentError));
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
      setNotice("Extension removed from this workspace.");
      setReloadKey((key) => key + 1);
    } catch (removeError) {
      setError(safeErrorMessage(removeError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-5 lg:p-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <Badge variant="outline" className="w-fit">F01-09 · Profiles</Badge>
          <h1 className="text-3xl font-semibold tracking-tight">Extension library</h1>
          <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
            Import a local unpacked Manifest V3 extension, review its declared access,
            and approve it before assigning it to a profile.
          </p>
        </div>
        {workspace && (
          <Button
            type="button"
            onClick={() => void handleImport()}
            disabled={loading || saving}
          >
            Import unpacked extension
          </Button>
        )}
      </header>

      <aside className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm leading-6" aria-label="Extension security notice">
        <p className="font-medium">Review extensions before trusting them.</p>
        <p className="text-muted-foreground">
          Extensions can access browser session and site data according to the access
          they declare. Only approve code from a source you trust.
        </p>
      </aside>

      <section className="rounded-xl border border-border bg-card p-4 sm:p-5" aria-labelledby="extension-runtime-heading">
        <h2 id="extension-runtime-heading" className="text-sm font-medium">Browser runtime</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Profiles with approved extensions use bundled Playwright Chromium. Profiles
          without extension assignments continue using installed Chrome Stable.
        </p>
      </section>

      {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
      {assignmentsLoadFailed && selectedProfile && (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive sm:flex-row sm:items-center sm:justify-between">
          <span>Could not load this profile’s extension assignments. Assignment changes are disabled until retry succeeds.</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={assignmentsLoading || saving}
            onClick={() => setAssignmentReloadKey((key) => key + 1)}
          >
            Retry assignments
          </Button>
        </div>
      )}
      {assignmentsLoading && selectedProfile && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading assignments for {selectedProfile.name}…
        </p>
      )}
      {notice && <p role="status" className="rounded-lg border border-border bg-muted/40 p-3 text-sm">{notice}</p>}

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">Loading extensions…</p>
      ) : !workspace ? (
        <Empty className="min-h-44 border border-border bg-card">
          <EmptyHeader>
            <EmptyTitle>No workspace selected</EmptyTitle>
            <EmptyDescription>Select a workspace to manage extensions.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <section className="flex flex-col gap-2 sm:max-w-sm" aria-label="Extension profile assignment target">
            <label htmlFor="extension-profile" className="text-sm font-medium">Assign to profile</label>
            <select
              id="extension-profile"
              className="h-9 rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              value={selectedProfileId}
              disabled={profiles.length === 0 || saving}
              onChange={(event) => setSelectedProfileId(event.target.value)}
            >
              {profiles.length === 0 ? (
                <option value="">No active profiles</option>
              ) : (
                profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>{profile.name}</option>
                ))
              )}
            </select>
            {selectedProfile && (
              <p className="text-xs text-muted-foreground">
                Assignments apply to {selectedProfile.name} after its browser is restarted.
              </p>
            )}
          </section>

          {profiles.length === 0 && (
            <p className="rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
              Create an active profile before assigning an extension.
            </p>
          )}

          {extensions.length === 0 ? (
            <Empty className="min-h-52 border border-border bg-card">
              <EmptyHeader>
                <EmptyTitle>No extensions imported</EmptyTitle>
                <EmptyDescription>
                  Import a local unpacked extension to inspect its declared permissions.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <section className="flex flex-col gap-3" aria-label="Workspace extensions">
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
                            {approved ? "Approved for this workspace" : "Approval required"}
                          </Badge>
                          <Badge variant="outline">Version {item.version}</Badge>
                        </div>
                        {item.description && <p className="text-sm leading-6 text-muted-foreground">{item.description}</p>}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {!approved && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={saving}
                            aria-label={`Review and approve ${item.name}`}
                            onClick={() => {
                              setApprovalAcknowledged(false);
                              setApprovalTarget(item);
                            }}
                          >
                            Review and approve
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="destructive"
                          disabled={saving}
                          aria-label={`Remove ${item.name}`}
                          onClick={() => setRemovalTarget(item)}
                        >
                          Remove
                        </Button>
                      </div>
                    </div>

                    <details className="mt-4 rounded-lg border border-border/70 p-3">
                      <summary className="cursor-pointer text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
                        Review declared permissions and access
                      </summary>
                      <div className="mt-4 grid gap-4 sm:grid-cols-2">
                        <PermissionList label="API permissions" items={item.permissions} />
                        <PermissionList label="Optional API permissions" items={item.optionalPermissions} />
                        <PermissionList label="Host permissions" items={item.hostPermissions} />
                        <PermissionList label="Optional host permissions" items={item.optionalHostPermissions} />
                        <PermissionList label="Content script matches" items={item.contentScriptMatches} />
                        <PermissionList label="Externally connectable matches" items={item.externallyConnectableMatches} />
                      </div>
                    </details>

                    <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4">
                      <label className="flex items-start gap-3 text-sm">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 accent-primary disabled:opacity-50"
                          aria-label={`Enable ${item.name} for ${selectedProfile?.name ?? "selected profile"}`}
                          checked={assigned}
                          disabled={!approved || !selectedProfile || assignmentsLoading || assignmentsLoadFailed || saving}
                          onChange={(event) => void handleAssignmentChange(item, event.target.checked)}
                        />
                        <span>
                          <span className="font-medium">Enable for selected profile</span>
                          <span className="block text-xs leading-5 text-muted-foreground">
                            {approved
                              ? selectedProfile
                                ? `Allowed only for ${selectedProfile.name}. Close the browser before changing assignments.`
                                : "Create an active profile to assign extensions."
                              : "Approve this exact extension version before assigning it."}
                          </span>
                        </span>
                      </label>
                      {assigned && selectedProfile && (
                        <p className="text-xs text-muted-foreground">Assigned to {selectedProfile.name}</p>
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
            <DialogTitle>Approve {approvalTarget?.name ?? "extension"}?</DialogTitle>
            <DialogDescription>
              Approval applies only to this exact local extension content in {workspace?.name ?? "the selected workspace"}.
              Review the permissions and access matches before continuing.
            </DialogDescription>
          </DialogHeader>
          {approvalTarget && (
            <div className="grid gap-4 sm:grid-cols-2">
              <PermissionList label="API permissions" items={approvalTarget.permissions} />
              <PermissionList label="Optional API permissions" items={approvalTarget.optionalPermissions} />
              <PermissionList label="Host permissions" items={approvalTarget.hostPermissions} />
              <PermissionList label="Optional host permissions" items={approvalTarget.optionalHostPermissions} />
              <PermissionList label="Content script matches" items={approvalTarget.contentScriptMatches} />
              <PermissionList label="Externally connectable matches" items={approvalTarget.externallyConnectableMatches} />
              <p className="sm:col-span-2 break-all text-xs text-muted-foreground">
                Content hash: {approvalTarget.contentHash}
              </p>
            </div>
          )}
          {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
          <label className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm leading-6">
            <input
              type="checkbox"
              className="mt-1 size-4 accent-primary"
              checked={approvalAcknowledged}
              onChange={(event) => setApprovalAcknowledged(event.target.checked)}
              aria-label="I reviewed the declared permissions and trust this extension code"
            />
            <span>
              I reviewed the declared permissions and trust this extension code. I understand
              it can access browser session and site data according to those permissions.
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
              Cancel
            </Button>
            <Button type="button" disabled={!approvalAcknowledged || saving} onClick={() => void handleApprove()}>
              Approve extension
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
            <DialogTitle>Remove {removalTarget?.name ?? "extension"}?</DialogTitle>
            <DialogDescription>
              This removes it from this workspace and clears its profile assignments. A profile
              using it must be closed before removal.
            </DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setRemovalTarget(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={saving} onClick={() => void handleRemove()}>
              Remove extension
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
