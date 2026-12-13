import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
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
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  ProfileSocialAccounts,
  type SocialAccount,
} from "@/features/profiles/ProfileSocialAccounts";
import {
  type IdentityTarget,
  type SocialIdentity,
} from "@/features/profiles/ProfileSocialIdentities";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { appErrorMessage } from "@/lib/app-errors";
import { routeHref } from "@/routes/registry";

type ProfileSummary = {
  id: string;
  name: string;
  status: "active" | "archived";
  archivedAt: string | null;
};

type FolderSummary = { id: string; parentId: string | null; name: string };
type TagSummary = { id: string; name: string };
type ProfileOrganization = {
  profileId: string;
  folderId: string | null;
  tagIds: string[];
};
type BrowserStatus = "closed" | "launching" | "running" | "busy";
type ControlMode = "worker" | "paused" | "manual";
type ProfileLeaseStatus = {
  browserStatus: BrowserStatus;
  ownerLabel: string | null;
  controlMode: ControlMode | null;
};
type BrowserViewState =
  | BrowserStatus
  | "checking"
  | "launching"
  | "closing"
  | "error";
type DialogMode = "create" | "edit" | null;
type ViewMode = "grid" | "list";
type FolderFilter = "all" | "unfiled" | string;
type PlatformFilter = "all" | string;
type ManagementDialog =
  | { kind: "folder"; folderId?: string; parentId: string | null }
  | { kind: "tag"; tagId?: string }
  | null;
type PendingRemoval =
  | { kind: "folder"; folder: FolderSummary }
  | { kind: "tag"; tag: TagSummary }
  | null;

const VIEW_STORAGE_KEY = "social-agent-studio-profiles-view";
const FOLDER_INDENT_CLASSES = [
  "ps-0",
  "ps-4",
  "ps-8",
  "ps-12",
  "ps-16",
  "ps-20",
  "ps-24",
  "ps-28",
];

function readViewPreference(): ViewMode {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === "list" ? "list" : "grid";
  } catch {
    return "grid";
  }
}

function safeErrorMessage(
  error: unknown,
  fallback = "Profile data is unavailable.",
): string {
  return appErrorMessage(error, fallback);
}

function selectedFolderAndDescendants(
  folderId: string,
  folders: FolderSummary[],
): Set<string> {
  const selected = new Set<string>([folderId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (
        folder.parentId &&
        selected.has(folder.parentId) &&
        !selected.has(folder.id)
      ) {
        selected.add(folder.id);
        changed = true;
      }
    }
  }
  return selected;
}

export default function ProfilesPage() {
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [folders, setFolders] = useState<FolderSummary[]>([]);
  const [tags, setTags] = useState<TagSummary[]>([]);
  const [organizations, setOrganizations] = useState<
    Record<string, ProfileOrganization>
  >({});
  const [socialAccounts, setSocialAccounts] = useState<SocialAccount[]>([]);
  const [socialIdentities, setSocialIdentities] = useState<SocialIdentity[]>([]);
  const [identityTargets, setIdentityTargets] = useState<IdentityTarget[]>([]);
  const [browserStates, setBrowserStates] = useState<
    Record<string, BrowserViewState>
  >({});
  const [leaseDetails, setLeaseDetails] = useState<
    Record<string, ProfileLeaseStatus>
  >({});
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [folderFilter, setFolderFilter] = useState<FolderFilter>("all");
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>("all");
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [view, setView] = useState<ViewMode>(readViewPreference);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dialogMode, setDialogMode] = useState<DialogMode>(null);
  const [editing, setEditing] = useState<ProfileSummary | null>(null);
  const [pendingArchive, setPendingArchive] = useState<ProfileSummary | null>(
    null,
  );
  const [organizationProfile, setOrganizationProfile] =
    useState<ProfileSummary | null>(null);
  const [managementDialog, setManagementDialog] =
    useState<ManagementDialog>(null);
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval>(null);
  const [name, setName] = useState("");
  const [organizationFolderId, setOrganizationFolderId] = useState("");
  const [organizationTagIds, setOrganizationTagIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadFailed(false);
    setError(null);

    Promise.all([
      invoke<ProfileSummary[]>("list_profiles", { archived }),
      invoke<FolderSummary[]>("list_folders"),
      invoke<TagSummary[]>("list_tags"),
      invoke<ProfileOrganization[]>("list_profile_organizations"),
      invoke<SocialAccount[]>("list_social_accounts"),
      invoke<SocialIdentity[]>("list_social_identities"),
      invoke<IdentityTarget[]>("list_identity_targets"),
    ])
      .then(async ([items, folderItems, tagItems, organizationItems, accountItems, identityItems, targetItems]) => {
        const statuses = await Promise.all(
          items.map(async (profile) => {
            try {
              const status = await invoke<ProfileLeaseStatus>(
                "get_profile_browser_status",
                { profileId: profile.id },
              );
              return [profile.id, status] as const;
            } catch {
              return [profile.id, null] as const;
            }
          }),
        );
        if (active) {
          setProfiles(items);
          setFolders(folderItems);
          setTags(tagItems);
          setOrganizations(
            Object.fromEntries(
              organizationItems.map((item) => [item.profileId, item]),
            ),
          );
          setSocialAccounts(accountItems);
          setSocialIdentities(identityItems);
          setIdentityTargets(targetItems);
          setBrowserStates(
            Object.fromEntries(
              statuses.map(([id, status]) => [id, status?.browserStatus ?? "error"]),
            ),
          );
          setLeaseDetails(
            Object.fromEntries(
              statuses.flatMap(([id, status]) => (status ? [[id, status]] : [])),
            ),
          );
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(safeErrorMessage(loadError));
          setLoadFailed(true);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [archived, reloadKey]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, view);
    } catch {
      // View persistence is a preference; storage denial should not block profile use.
    }
  }, [view]);

  const visibleProfiles = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const folderIds =
      folderFilter !== "all" && folderFilter !== "unfiled"
        ? selectedFolderAndDescendants(folderFilter, folders)
        : null;
    return profiles.filter((profile) => {
      const organization = organizations[profile.id] ?? {
        profileId: profile.id,
        folderId: null,
        tagIds: [],
      };
      const matchesName =
        !needle || profile.name.toLocaleLowerCase().includes(needle);
      const matchesFolder =
        folderFilter === "all" ||
        (folderFilter === "unfiled"
          ? organization.folderId === null
          : Boolean(folderIds?.has(organization.folderId ?? "")));
      const matchesTags = selectedTagIds.every((tagId) =>
        organization.tagIds.includes(tagId),
      );
      const matchesPlatform =
        platformFilter === "all" ||
        socialAccounts.some(
          (account) =>
            account.profileId === profile.id &&
            account.platform === platformFilter,
        );
      return matchesName && matchesFolder && matchesTags && matchesPlatform;
    });
  }, [profiles, organizations, query, folderFilter, folders, selectedTagIds, socialAccounts, platformFilter]);

  const platformOptions = useMemo(
    () =>
      [...new Set(socialAccounts.map((account) => account.platform))].sort(
        (left, right) => left.localeCompare(right),
      ),
    [socialAccounts],
  );

  function openCreateDialog() {
    setEditing(null);
    setName("");
    setError(null);
    setNotice(null);
    setDialogMode("create");
  }

  function openEditDialog(profile: ProfileSummary) {
    setEditing(profile);
    setName(profile.name);
    setError(null);
    setNotice(null);
    setDialogMode("edit");
  }

  function openOrganizationDialog(profile: ProfileSummary) {
    const assigned = organizations[profile.id] ?? {
      profileId: profile.id,
      folderId: null,
      tagIds: [],
    };
    setOrganizationProfile(profile);
    setOrganizationFolderId(assigned.folderId ?? "");
    setOrganizationTagIds(assigned.tagIds);
    setError(null);
  }

  function openFolderDialog(
    folder?: FolderSummary,
    parentId: string | null = null,
  ) {
    setName(folder?.name ?? "");
    setManagementDialog({
      kind: "folder",
      folderId: folder?.id,
      parentId: folder?.parentId ?? parentId,
    });
    setError(null);
  }

  function openTagDialog(tag?: TagSummary) {
    setName(tag?.name ?? "");
    setManagementDialog({ kind: "tag", tagId: tag?.id });
    setError(null);
  }

  async function refreshBrowserStatus(profile: ProfileSummary) {
    setBrowserStates((states) => ({ ...states, [profile.id]: "checking" }));
    try {
      const status = await invoke<ProfileLeaseStatus>("get_profile_browser_status", {
        profileId: profile.id,
      });
      setBrowserStates((states) => ({
        ...states,
        [profile.id]: status.browserStatus,
      }));
      setLeaseDetails((details) => ({ ...details, [profile.id]: status }));
      setError(null);
    } catch (statusError) {
      setBrowserStates((states) => ({ ...states, [profile.id]: "error" }));
      setError(safeErrorMessage(statusError, "Browser status is unavailable."));
    }
  }

  async function refreshSocialAccounts() {
    const [accounts, identities, targets] = await Promise.all([
      invoke<SocialAccount[]>("list_social_accounts"),
      invoke<SocialIdentity[]>("list_social_identities"),
      invoke<IdentityTarget[]>("list_identity_targets"),
    ]);
    setSocialAccounts(accounts);
    setSocialIdentities(identities);
    setIdentityTargets(targets);
  }

  async function handleBrowserAction(
    profile: ProfileSummary,
    action: "launch" | "close",
  ) {
    const command =
      action === "launch" ? "launch_profile_browser" : "close_profile_browser";
    const pending = action === "launch" ? "launching" : "closing";
    const expected = action === "launch" ? "running" : "closed";
    setBrowserStates((states) => ({ ...states, [profile.id]: pending }));
    setError(null);
    setNotice(null);
    try {
      const status = await invoke<ProfileLeaseStatus>(command, {
        profileId: profile.id,
      });
      if (status.browserStatus !== expected) {
        setBrowserStates((states) => ({ ...states, [profile.id]: "error" }));
        setError(
          "Browser state could not be confirmed. Check its window and refresh status.",
        );
        return;
      }
      setBrowserStates((states) => ({
        ...states,
        [profile.id]: status.browserStatus,
      }));
      setLeaseDetails((details) => ({ ...details, [profile.id]: status }));
      setNotice(
        action === "launch"
          ? `${profile.name} browser is running.`
          : `${profile.name} browser is closed.`,
      );
    } catch (actionError) {
      setBrowserStates((states) => ({ ...states, [profile.id]: "error" }));
      const isBusy =
        typeof actionError === "object" &&
        actionError !== null &&
        "code" in actionError &&
        actionError.code === "profile_busy";
      if (isBusy) await refreshBrowserStatus(profile);
      setError(
        safeErrorMessage(
          actionError,
          "The browser action could not be completed.",
        ),
      );
    }
  }

  async function handleControlAction(
    profile: ProfileSummary,
    mode: ControlMode,
  ) {
    setError(null);
    setNotice(null);
    try {
      await invoke("set_profile_control_mode", {
        profileId: profile.id,
        mode,
      });
      await refreshBrowserStatus(profile);
      setNotice(
        mode === "manual"
          ? `${profile.name} is under manual control. Worker input is paused.`
          : mode === "paused"
            ? `Worker input for ${profile.name} is paused.`
            : `Worker input for ${profile.name} is allowed.`,
      );
    } catch (actionError) {
      setError(
        safeErrorMessage(actionError, "Profile control could not be changed."),
      );
    }
  }

  function browserControls(profile: ProfileSummary) {
    const state = browserStates[profile.id] ?? "checking";
    const lease = leaseDetails[profile.id];
    const label = {
      checking: "checking status",
      closed: "closed",
      running: "running",
      busy: "busy",
      launching: "launching",
      closing: "closing",
      error: "status unavailable",
    }[state];
    return (
      <div
        aria-label={`Browser session for ${profile.name}`}
        className="flex flex-wrap items-center gap-2"
      >
        <Badge
          variant={
            state === "error"
              ? "destructive"
              : state === "running" || state === "busy"
                ? "secondary"
                : "outline"
          }
        >
          Browser {label}
        </Badge>
        {(state === "running" || state === "busy") && lease?.ownerLabel && (
          <span className="text-sm text-muted-foreground">
            Owned by {lease.ownerLabel}
            {lease.controlMode &&
              ` · ${
                lease.controlMode === "worker"
                  ? "Worker input allowed"
                  : lease.controlMode === "paused"
                    ? "Worker paused"
                    : "Manual control"
              }`}
          </span>
        )}
        {state === "closed" && !archived && (
          <Button
            type="button"
            size="sm"
            onClick={() => void handleBrowserAction(profile, "launch")}
          >
            Launch browser for {profile.name}
          </Button>
        )}
        {state === "running" && (
          <>
            {lease?.controlMode === "worker" && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleControlAction(profile, "paused")}
                >
                  Pause worker input for {profile.name}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleControlAction(profile, "manual")}
                >
                  Take over {profile.name}
                </Button>
              </>
            )}
            {lease?.controlMode === "paused" && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleControlAction(profile, "worker")}
                >
                  Resume worker input for {profile.name}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleControlAction(profile, "manual")}
                >
                  Take over {profile.name}
                </Button>
              </>
            )}
            {lease?.controlMode === "manual" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleControlAction(profile, "worker")}
              >
                Resume worker input for {profile.name}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleBrowserAction(profile, "close")}
            >
              Stop session for {profile.name}
            </Button>
          </>
        )}
        {state === "busy" && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void refreshBrowserStatus(profile)}
          >
            Refresh browser status for {profile.name}
          </Button>
        )}
        {state === "error" && (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refreshBrowserStatus(profile)}
            >
              Refresh browser status for {profile.name}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleBrowserAction(profile, "close")}
            >
              Stop session for {profile.name}
            </Button>
          </>
        )}
        {(state === "launching" ||
          state === "closing" ||
          state === "checking") && (
          <span role="status" className="text-sm text-muted-foreground">
            {state === "launching"
              ? "Launching browser…"
              : state === "closing"
                ? "Closing browser…"
                : "Checking browser…"}
          </span>
        )}
      </div>
    );
  }

  function organizationLabels(profile: ProfileSummary): ReactNode {
    const organization = organizations[profile.id];
    if (!organization) return null;
    const folder = folders.find((item) => item.id === organization.folderId);
    const assignedTags = tags.filter((tag) =>
      organization.tagIds.includes(tag.id),
    );
    if (!folder && assignedTags.length === 0) return null;
    return (
      <div
        className="flex flex-wrap gap-1"
        aria-label={`Organization for ${profile.name}`}
      >
        {folder && <Badge variant="outline">Folder: {folder.name}</Badge>}
        {assignedTags.map((tag) => (
          <Badge key={tag.id} variant="secondary">
            {tag.name}
          </Badge>
        ))}
      </div>
    );
  }

  function renderFolderTree(parentId: string | null, depth = 0): ReactNode {
    return folders
      .filter((folder) => folder.parentId === parentId)
      .map((folder) => (
        <div key={folder.id} className="space-y-1">
          <div
            className={`flex flex-wrap items-center gap-1 ${FOLDER_INDENT_CLASSES[Math.min(depth, FOLDER_INDENT_CLASSES.length - 1)]}`}
          >
            <Button
              type="button"
              size="sm"
              variant={folderFilter === folder.id ? "secondary" : "ghost"}
              aria-pressed={folderFilter === folder.id}
              aria-label={`Filter folder ${folder.name}`}
              onClick={() => setFolderFilter(folder.id)}
            >
              {folder.name}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`Add subfolder to ${folder.name}`}
              onClick={() => openFolderDialog(undefined, folder.id)}
            >
              + Subfolder
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`Rename folder ${folder.name}`}
              onClick={() => openFolderDialog(folder)}
            >
              Rename
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`Remove folder ${folder.name}`}
              onClick={() => setPendingRemoval({ kind: "folder", folder })}
            >
              Remove
            </Button>
          </div>
          {renderFolderTree(folder.id, depth + 1)}
        </div>
      ));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dialogMode || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (dialogMode === "edit" && editing) {
        const updated = await invoke<ProfileSummary>("update_profile", {
          profileId: editing.id,
          name,
        });
        setProfiles((items) =>
          items.map((item) => (item.id === updated.id ? updated : item)),
        );
        setNotice("Profile updated.");
      } else {
        const created = await invoke<ProfileSummary>("create_profile", {
          name,
        });
        setProfiles((items) => [...items, created]);
        setOrganizations((items) => ({
          ...items,
          [created.id]: { profileId: created.id, folderId: null, tagIds: [] },
        }));
        setBrowserStates((states) => ({ ...states, [created.id]: "closed" }));
        setNotice("Profile created.");
      }
      setDialogMode(null);
      setEditing(null);
    } catch (saveError) {
      setError(safeErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function handleOrganizationSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organizationProfile || saving) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await invoke<ProfileOrganization>(
        "update_profile_organization",
        {
          profileId: organizationProfile.id,
          folderId: organizationFolderId || null,
          tagIds: organizationTagIds,
        },
      );
      setOrganizations((items) => ({ ...items, [updated.profileId]: updated }));
      setNotice(`Organization saved for ${organizationProfile.name}.`);
      setOrganizationProfile(null);
    } catch (saveError) {
      setError(safeErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function handleManagementSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!managementDialog || saving) return;
    setSaving(true);
    setError(null);
    try {
      if (managementDialog.kind === "folder") {
        if (managementDialog.folderId) {
          await invoke<FolderSummary>("rename_folder", {
            folderId: managementDialog.folderId,
            name,
          });
        } else {
          await invoke<FolderSummary>("create_folder", {
            name,
            parentId: managementDialog.parentId,
          });
        }
      } else if (managementDialog.tagId) {
        await invoke<TagSummary>("rename_tag", {
          tagId: managementDialog.tagId,
          name,
        });
      } else {
        await invoke<TagSummary>("create_tag", { name });
      }
      setManagementDialog(null);
      setNotice("Organization updated.");
      setReloadKey((key) => key + 1);
    } catch (saveError) {
      setError(safeErrorMessage(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveOrganization() {
    if (!pendingRemoval || saving) return;
    setSaving(true);
    setError(null);
    try {
      if (pendingRemoval.kind === "folder") {
        await invoke<void>("remove_folder", {
          folderId: pendingRemoval.folder.id,
        });
        if (folderFilter === pendingRemoval.folder.id) setFolderFilter("all");
      } else {
        await invoke<void>("remove_tag", { tagId: pendingRemoval.tag.id });
        setSelectedTagIds((ids) =>
          ids.filter((id) => id !== pendingRemoval.tag.id),
        );
      }
      setPendingRemoval(null);
      setNotice("Organization updated.");
      setReloadKey((key) => key + 1);
    } catch (removeError) {
      setError(safeErrorMessage(removeError));
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive() {
    if (!pendingArchive || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await invoke<ProfileSummary>("archive_profile", {
        profileId: pendingArchive.id,
      });
      setProfiles((items) =>
        items.filter((item) => item.id !== pendingArchive.id),
      );
      setBrowserStates((states) => {
        const next = { ...states };
        delete next[pendingArchive.id];
        return next;
      });
      setNotice("Profile archived.");
      setPendingArchive(null);
    } catch (archiveError) {
      setError(safeErrorMessage(archiveError));
    } finally {
      setSaving(false);
    }
  }

  function toggleFilterTag(tagId: string) {
    setSelectedTagIds((ids) =>
      ids.includes(tagId) ? ids.filter((id) => id !== tagId) : [...ids, tagId],
    );
  }

  const anyDialogOpen =
    dialogMode !== null ||
    pendingArchive !== null ||
    organizationProfile !== null ||
    managementDialog !== null ||
    pendingRemoval !== null;

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-3">
          <Badge variant="outline" className="w-fit">
            Profiles
          </Badge>
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">Accounts</h1>
            <p className="max-w-2xl text-sm leading-5 text-muted-foreground">
              Manage local browser profiles for the selected workspace.
            </p>
          </div>
        </div>
        {!archived && profiles.length > 0 && (
          <Button onClick={openCreateDialog}>Add profile</Button>
        )}
      </header>

      {error && !anyDialogOpen && (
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
        aria-label="Profile controls"
        className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            className="flex flex-wrap gap-2"
            aria-label="Profile status filter"
          >
            <Button
              type="button"
              variant={archived ? "outline" : "secondary"}
              aria-pressed={!archived}
              onClick={() => {
                setArchived(false);
                setError(null);
                setNotice(null);
              }}
            >
              Active profiles
            </Button>
            <Button
              type="button"
              variant={archived ? "secondary" : "outline"}
              aria-pressed={archived}
              onClick={() => {
                setArchived(true);
                setError(null);
                setNotice(null);
              }}
            >
              Archived profiles
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="profile-search">
              Search profiles
            </label>
            <Input
              id="profile-search"
              type="search"
              role="searchbox"
              aria-label="Search profiles"
              placeholder="Search by name"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              className="sm:w-64"
            />
            <label className="sr-only" htmlFor="profile-platform-filter">
              Filter by platform
            </label>
            <select
              id="profile-platform-filter"
              aria-label="Filter by platform"
              value={platformFilter}
              onChange={(event) => setPlatformFilter(event.currentTarget.value)}
              className="h-8 rounded-lg border border-input bg-background px-2.5 text-sm focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value="all">All platforms</option>
              {platformOptions.map((platform) => (
                <option key={platform} value={platform}>
                  {platform}
                </option>
              ))}
            </select>
            <div className="flex gap-1" aria-label="Profile view">
              <Button
                type="button"
                variant={view === "grid" ? "secondary" : "outline"}
                aria-pressed={view === "grid"}
                onClick={() => setView("grid")}
              >
                Grid view
              </Button>
              <Button
                type="button"
                variant={view === "list" ? "secondary" : "outline"}
                aria-pressed={view === "list"}
                onClick={() => setView("list")}
              >
                List view
              </Button>
            </div>
          </div>
        </div>

        <div className="grid gap-4 border-t pt-4 md:grid-cols-2">
          <section aria-label="Profile folders" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">Folders</h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openFolderDialog()}
              >
                Add folder
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant={folderFilter === "all" ? "secondary" : "ghost"}
                aria-pressed={folderFilter === "all"}
                onClick={() => setFolderFilter("all")}
              >
                All profiles
              </Button>
              <Button
                type="button"
                size="sm"
                variant={folderFilter === "unfiled" ? "secondary" : "ghost"}
                aria-pressed={folderFilter === "unfiled"}
                onClick={() => setFolderFilter("unfiled")}
              >
                Unfiled
              </Button>
            </div>
            <div className="space-y-1">{renderFolderTree(null)}</div>
          </section>
          <section aria-label="Profile tags" className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">Tags</h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openTagDialog()}
              >
                Add tag
              </Button>
            </div>
            {tags.length === 0 ? (
              <p className="text-sm text-muted-foreground">No tags yet.</p>
            ) : (
              <div className="flex flex-wrap gap-3">
                {tags.map((tag) => (
                  <div key={tag.id} className="flex items-center gap-2 text-sm">
                    <input
                      id={`filter-tag-${tag.id}`}
                      type="checkbox"
                      aria-label={`Filter by tag ${tag.name}`}
                      checked={selectedTagIds.includes(tag.id)}
                      onChange={() => toggleFilterTag(tag.id)}
                    />
                    <label htmlFor={`filter-tag-${tag.id}`}>{tag.name}</label>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Rename tag ${tag.name}`}
                      onClick={() => openTagDialog(tag)}
                    >
                      Rename
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove tag ${tag.name}`}
                      onClick={() => setPendingRemoval({ kind: "tag", tag })}
                    >
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </section>

      {loading ? (
        <p
          role="status"
          className="py-12 text-center text-sm text-muted-foreground"
        >
          Loading profiles…
        </p>
      ) : loadFailed ? null : visibleProfiles.length === 0 ? (
        profiles.length === 0 ? (
          <Empty className="min-h-64 border">
            <EmptyHeader>
              <EmptyTitle>
                {archived ? "No archived profiles" : "No profiles yet"}
              </EmptyTitle>
              <EmptyDescription>
                {archived
                  ? "Profiles you archive will appear here."
                  : "Create a local profile to get started."}
              </EmptyDescription>
            </EmptyHeader>
            {!archived && (
              <Button onClick={openCreateDialog}>Add profile</Button>
            )}
          </Empty>
        ) : (
          <p
            role="status"
            className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground"
          >
            No profiles match the selected search and filters.
          </p>
        )
      ) : view === "list" ? (
        <Table aria-label="Profiles">
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Organization</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Browser</TableHead>
              <TableHead>Social accounts</TableHead>
              {archived && <TableHead>Archived</TableHead>}
              {!archived && (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleProfiles.map((profile) => (
              <TableRow key={profile.id}>
                <TableCell className="font-medium">
                  <a
                    className="text-primary underline-offset-4 hover:underline"
                    href={routeHref(`/profiles/${profile.id}`)}
                    aria-label={`Details for ${profile.name}`}
                  >
                    {profile.name}
                  </a>
                </TableCell>
                <TableCell>{organizationLabels(profile)}</TableCell>
                <TableCell>
                  <Badge variant={archived ? "outline" : "secondary"}>
                    {archived ? "Archived" : "Active"}
                  </Badge>
                </TableCell>
                <TableCell>{browserControls(profile)}</TableCell>
                <TableCell>
                  <ProfileSocialAccounts
                    profileId={profile.id}
                    profileName={profile.name}
                    accounts={socialAccounts.filter(
                      (account) => account.profileId === profile.id,
                    )}
                    identities={socialIdentities}
                    targets={identityTargets}
                    readOnly={archived}
                    onChange={refreshSocialAccounts}
                  />
                </TableCell>
                {archived && (
                  <TableCell>
                    {profile.archivedAt
                      ? new Date(profile.archivedAt).toLocaleDateString()
                      : "—"}
                  </TableCell>
                )}
                {!archived && (
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openOrganizationDialog(profile)}
                      >
                        Organize {profile.name}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openEditDialog(profile)}
                      >
                        Edit {profile.name}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setPendingArchive(profile)}
                      >
                        Archive {profile.name}
                      </Button>
                    </div>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visibleProfiles.map((profile) => (
            <article
              key={profile.id}
              aria-label={profile.name}
              className="flex min-h-40 flex-col justify-between gap-5 rounded-xl border border-border bg-card p-5 shadow-sm"
            >
              <div className="space-y-3">
                <Badge variant={archived ? "outline" : "secondary"}>
                  {archived ? "Archived" : "Active"}
                </Badge>
                <h2 className="text-lg font-semibold">
                  <a
                    className="text-primary underline-offset-4 hover:underline"
                    href={routeHref(`/profiles/${profile.id}`)}
                    aria-label={`Details for ${profile.name}`}
                  >
                    {profile.name}
                  </a>
                </h2>
                {organizationLabels(profile)}
                {archived && profile.archivedAt && (
                  <p className="text-sm text-muted-foreground">
                    Archived {new Date(profile.archivedAt).toLocaleDateString()}
                  </p>
                )}
              </div>
              {browserControls(profile)}
              <ProfileSocialAccounts
                profileId={profile.id}
                profileName={profile.name}
                accounts={socialAccounts.filter(
                  (account) => account.profileId === profile.id,
                )}
                identities={socialIdentities}
                targets={identityTargets}
                readOnly={archived}
                onChange={refreshSocialAccounts}
              />
              {!archived && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => openOrganizationDialog(profile)}
                  >
                    Organize {profile.name}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => openEditDialog(profile)}
                  >
                    Edit {profile.name}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setPendingArchive(profile)}
                  >
                    Archive {profile.name}
                  </Button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <Dialog
        open={dialogMode !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setDialogMode(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialogMode === "edit" ? "Edit profile" : "Create profile"}
            </DialogTitle>
            <DialogDescription>
              Profile data stays in the selected local workspace.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => void handleSubmit(event)}
            className="grid gap-4"
          >
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="grid gap-2">
              <label htmlFor="profile-name" className="text-sm font-medium">
                Profile name
              </label>
              <Input
                id="profile-name"
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
                maxLength={80}
                required
                disabled={saving}
                autoComplete="off"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setDialogMode(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving
                  ? "Saving…"
                  : dialogMode === "edit"
                    ? "Save profile"
                    : "Create profile"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={organizationProfile !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setOrganizationProfile(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Organize profile</DialogTitle>
            <DialogDescription>
              Choose one folder and any number of workspace tags for{" "}
              {organizationProfile?.name}.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => void handleOrganizationSubmit(event)}
            className="grid gap-4"
          >
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <label
              className="grid gap-2 text-sm font-medium"
              htmlFor="profile-folder"
            >
              Profile folder
              <select
                id="profile-folder"
                className="h-10 rounded-md border bg-background px-3 font-normal"
                value={organizationFolderId}
                onChange={(event) =>
                  setOrganizationFolderId(event.currentTarget.value)
                }
              >
                <option value="">Unfiled</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">Profile tags</legend>
              {tags.length === 0 ? (
                <span className="text-sm text-muted-foreground">
                  No tags have been created.
                </span>
              ) : (
                tags.map((tag) => (
                  <label
                    key={tag.id}
                    className="flex items-center gap-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={organizationTagIds.includes(tag.id)}
                      onChange={() =>
                        setOrganizationTagIds((ids) =>
                          ids.includes(tag.id)
                            ? ids.filter((id) => id !== tag.id)
                            : [...ids, tag.id],
                        )
                      }
                    />
                    {tag.name}
                  </label>
                ))
              )}
            </fieldset>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setOrganizationProfile(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save organization"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={managementDialog !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setManagementDialog(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {managementDialog?.kind === "folder"
                ? managementDialog.folderId
                  ? "Rename folder"
                  : "Create folder"
                : managementDialog?.tagId
                  ? "Rename tag"
                  : "Create tag"}
            </DialogTitle>
            <DialogDescription>
              Names are scoped to the selected workspace.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => void handleManagementSubmit(event)}
            className="grid gap-4"
          >
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="grid gap-2">
              <label
                htmlFor="organization-name"
                className="text-sm font-medium"
              >
                Name
              </label>
              <Input
                id="organization-name"
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
                maxLength={80}
                required
                disabled={saving}
                autoComplete="off"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setManagementDialog(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={pendingRemoval !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setPendingRemoval(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {pendingRemoval?.kind}?</DialogTitle>
            <DialogDescription>
              {pendingRemoval?.kind === "folder"
                ? `Profiles in ${pendingRemoval.folder.name} stay in the workspace; direct child folders move to its parent.`
                : `Removing ${pendingRemoval?.kind === "tag" ? pendingRemoval.tag.name : "this tag"} also clears that tag from profiles.`}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setPendingRemoval(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving}
              onClick={() => void handleRemoveOrganization()}
            >
              {saving ? "Removing…" : `Remove ${pendingRemoval?.kind}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={pendingArchive !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setPendingArchive(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archive profile?</DialogTitle>
            <DialogDescription>
              {pendingArchive?.name} will leave the active list. This keeps its
              saved profile record for future reference.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setPendingArchive(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving}
              onClick={() => void handleArchive()}
            >
              {saving ? "Archiving…" : "Confirm archive"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
