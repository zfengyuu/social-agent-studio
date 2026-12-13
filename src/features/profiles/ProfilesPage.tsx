import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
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
import { appErrorKey } from "@/lib/app-errors";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatDate } from "@/lib/locale-format";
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
  const { t, i18n } = useTranslation("profiles");
  const { t: errorsT } = useTranslation("errors");
  const locale = uiLocaleFromLanguage(i18n.language);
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
  const [notice, setNotice] = useState<{ key: string; values?: Record<string, string> } | null>(null);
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
          setError(appErrorKey(loadError, "profileDataUnavailable"));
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
      setError(appErrorKey(statusError, "browserStatusUnavailable"));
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
        setError("backend.browser_state_unconfirmed");
        return;
      }
      setBrowserStates((states) => ({
        ...states,
        [profile.id]: status.browserStatus,
      }));
      setLeaseDetails((details) => ({ ...details, [profile.id]: status }));
      setNotice({ key: action === "launch" ? "list.browserRunning" : "list.browserClosed", values: { name: profile.name } });
    } catch (actionError) {
      setBrowserStates((states) => ({ ...states, [profile.id]: "error" }));
      const isBusy =
        typeof actionError === "object" &&
        actionError !== null &&
        "code" in actionError &&
        actionError.code === "profile_busy";
      if (isBusy) await refreshBrowserStatus(profile);
      setError(
        appErrorKey(actionError, "browserActionFailed"),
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
      setNotice({ key: mode === "manual" ? "list.manualControlNotice" : mode === "paused" ? "list.workerPausedNotice" : "list.workerAllowedNotice", values: { name: profile.name } });
    } catch (actionError) {
      setError(
        appErrorKey(actionError, "profileControlFailed"),
      );
    }
  }

  function browserControls(profile: ProfileSummary) {
    const state = browserStates[profile.id] ?? "checking";
    const lease = leaseDetails[profile.id];
    const label = t(`list.browserState.${state}`);
    return (
      <div
        aria-label={t("list.browserSession", { name: profile.name })}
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
          {t("list.browserWithState", { state: label })}
        </Badge>
        {(state === "running" || state === "busy") && lease?.ownerLabel && (
          <span className="text-sm text-muted-foreground">
            {t("list.ownedBy", { name: lease.ownerLabel })}
            {lease.controlMode &&
              ` · ${
                lease.controlMode === "worker"
                  ? t("list.workerInputAllowed")
                  : lease.controlMode === "paused"
                    ? t("list.workerPaused")
                    : t("list.manualControl")
              }`}
          </span>
        )}
        {state === "closed" && !archived && (
          <Button
            type="button"
            size="sm"
            onClick={() => void handleBrowserAction(profile, "launch")}
          >
            {t("list.launchFor", { name: profile.name })}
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
                  {t("list.pauseWorker", { name: profile.name })}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleControlAction(profile, "manual")}
                >
                  {t("list.takeOver", { name: profile.name })}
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
                  {t("list.resumeWorker", { name: profile.name })}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleControlAction(profile, "manual")}
                >
                  {t("list.takeOver", { name: profile.name })}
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
                {t("list.resumeWorker", { name: profile.name })}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleBrowserAction(profile, "close")}
            >
              {t("list.stopSession", { name: profile.name })}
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
            {t("list.refreshBrowser", { name: profile.name })}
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
              {t("list.refreshBrowser", { name: profile.name })}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleBrowserAction(profile, "close")}
            >
              {t("list.stopSession", { name: profile.name })}
            </Button>
          </>
        )}
        {(state === "launching" ||
          state === "closing" ||
          state === "checking") && (
          <span role="status" className="text-sm text-muted-foreground">
            {state === "launching"
              ? t("list.launchingBrowser")
              : state === "closing"
                ? t("list.closingBrowser")
                : t("list.checkingBrowser")}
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
        aria-label={t("list.organizationFor", { name: profile.name })}
      >
        {folder && <Badge variant="outline">{t("list.folderBadge", { name: folder.name })}</Badge>}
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
              aria-label={t("list.filterFolder", { name: folder.name })}
              onClick={() => setFolderFilter(folder.id)}
            >
              {folder.name}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={t("list.addSubfolder", { name: folder.name })}
              onClick={() => openFolderDialog(undefined, folder.id)}
            >
              {t("list.subfolder")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={t("list.renameFolder", { name: folder.name })}
              onClick={() => openFolderDialog(folder)}
            >
              {t("list.rename")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={t("list.removeFolder", { name: folder.name })}
              onClick={() => setPendingRemoval({ kind: "folder", folder })}
            >
              {t("list.remove")}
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
        setNotice({ key: "list.updated" });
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
        setNotice({ key: "list.created" });
      }
      setDialogMode(null);
      setEditing(null);
    } catch (saveError) {
      setError(appErrorKey(saveError, "profileDataUnavailable"));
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
      setNotice({ key: "list.organizationSaved", values: { name: organizationProfile.name } });
      setOrganizationProfile(null);
    } catch (saveError) {
      setError(appErrorKey(saveError, "profileDataUnavailable"));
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
      setNotice({ key: "list.organizationUpdated" });
      setReloadKey((key) => key + 1);
    } catch (saveError) {
      setError(appErrorKey(saveError, "profileDataUnavailable"));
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
      setNotice({ key: "list.organizationUpdated" });
      setReloadKey((key) => key + 1);
    } catch (removeError) {
      setError(appErrorKey(removeError, "profileDataUnavailable"));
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
      setNotice({ key: "list.archived" });
      setPendingArchive(null);
    } catch (archiveError) {
      setError(appErrorKey(archiveError, "profileDataUnavailable"));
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
          <Badge variant="outline" className="w-fit">{t("list.badge")}</Badge>
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
            <p className="max-w-2xl text-sm leading-5 text-muted-foreground">
              {t("list.description")}
            </p>
          </div>
        </div>
        {!archived && profiles.length > 0 && (
          <Button onClick={openCreateDialog}>{t("list.addProfile")}</Button>
        )}
      </header>

      {error && !anyDialogOpen && (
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
              {t("list.retry")}
            </Button>
          )}
        </div>
      )}
      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {t(notice.key, notice.values ?? {})}
        </p>
      )}

      <section
        aria-label={t("list.controls")}
        className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            className="flex flex-wrap gap-2"
            aria-label={t("list.statusFilter")}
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
              {t("list.active")}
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
              {t("list.archivedProfiles")}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="profile-search">
              {t("list.search")}
            </label>
            <Input
              id="profile-search"
              type="search"
              role="searchbox"
              aria-label={t("list.search")}
              placeholder={t("list.searchPlaceholder")}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              className="sm:w-64"
            />
            <label className="sr-only" htmlFor="profile-platform-filter">
              {t("list.platformFilter")}
            </label>
            <select
              id="profile-platform-filter"
              aria-label={t("list.platformFilter")}
              value={platformFilter}
              onChange={(event) => setPlatformFilter(event.currentTarget.value)}
              className="h-8 rounded-lg border border-input bg-background px-2.5 text-sm focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value="all">{t("list.allPlatforms")}</option>
              {platformOptions.map((platform) => (
                <option key={platform} value={platform}>
                  {platform}
                </option>
              ))}
            </select>
            <div className="flex gap-1" aria-label={t("list.view")}>
              <Button
                type="button"
                variant={view === "grid" ? "secondary" : "outline"}
                aria-pressed={view === "grid"}
                onClick={() => setView("grid")}
              >
                {t("list.gridView")}
              </Button>
              <Button
                type="button"
                variant={view === "list" ? "secondary" : "outline"}
                aria-pressed={view === "list"}
                onClick={() => setView("list")}
              >
                {t("list.listView")}
              </Button>
            </div>
          </div>
        </div>

        <div className="grid gap-4 border-t pt-4 md:grid-cols-2">
          <section aria-label={t("list.folders")} className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">{t("list.folders")}</h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openFolderDialog()}
              >
                {t("list.addFolder")}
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
                {t("list.allProfiles")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={folderFilter === "unfiled" ? "secondary" : "ghost"}
                aria-pressed={folderFilter === "unfiled"}
                onClick={() => setFolderFilter("unfiled")}
              >
                {t("list.unfiled")}
              </Button>
            </div>
            <div className="space-y-1">{renderFolderTree(null)}</div>
          </section>
          <section aria-label={t("list.tags")} className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">{t("list.tags")}</h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openTagDialog()}
              >
                {t("list.addTag")}
              </Button>
            </div>
            {tags.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("list.noTags")}</p>
            ) : (
              <div className="flex flex-wrap gap-3">
                {tags.map((tag) => (
                  <div key={tag.id} className="flex items-center gap-2 text-sm">
                    <input
                      id={`filter-tag-${tag.id}`}
                      type="checkbox"
                      aria-label={t("list.filterTag", { name: tag.name })}
                      checked={selectedTagIds.includes(tag.id)}
                      onChange={() => toggleFilterTag(tag.id)}
                    />
                    <label htmlFor={`filter-tag-${tag.id}`}>{tag.name}</label>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={t("list.renameTag", { name: tag.name })}
                      onClick={() => openTagDialog(tag)}
                    >
                      {t("list.rename")}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={t("list.removeTag", { name: tag.name })}
                      onClick={() => setPendingRemoval({ kind: "tag", tag })}
                    >
                      {t("list.remove")}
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
          {t("list.loading")}
        </p>
      ) : loadFailed ? null : visibleProfiles.length === 0 ? (
        profiles.length === 0 ? (
          <Empty className="min-h-64 border">
            <EmptyHeader>
              <EmptyTitle>
                {archived ? t("list.noArchived") : t("list.none")}
              </EmptyTitle>
              <EmptyDescription>
                {archived
                  ? t("list.archivedEmpty")
                  : t("list.createHint")}
              </EmptyDescription>
            </EmptyHeader>
            {!archived && (
              <Button onClick={openCreateDialog}>{t("list.addProfile")}</Button>
            )}
          </Empty>
        ) : (
          <p
            role="status"
            className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground"
          >
            {t("list.noMatches")}
          </p>
        )
      ) : view === "list" ? (
        <Table aria-label={t("list.table")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("list.name")}</TableHead>
              <TableHead>{t("list.organization")}</TableHead>
              <TableHead>{t("list.status")}</TableHead>
              <TableHead>{t("list.browserLabel")}</TableHead>
              <TableHead>{t("list.socialAccounts")}</TableHead>
              {archived && <TableHead>{t("list.archivedLabel")}</TableHead>}
              {!archived && (
                <TableHead>
                  <span className="sr-only">{t("list.actions")}</span>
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
                    aria-label={t("list.detailsFor", { name: profile.name })}
                  >
                    {profile.name}
                  </a>
                </TableCell>
                <TableCell>{organizationLabels(profile)}</TableCell>
                <TableCell>
                  <Badge variant={archived ? "outline" : "secondary"}>
                    {archived ? t("details.profileStatus.archived") : t("details.profileStatus.active")}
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
                      ? formatDate(profile.archivedAt, locale)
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
                        {t("list.organizeFor", { name: profile.name })}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openEditDialog(profile)}
                      >
                        {t("list.editFor", { name: profile.name })}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setPendingArchive(profile)}
                      >
                        {t("list.archiveFor", { name: profile.name })}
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
                  {archived ? t("details.profileStatus.archived") : t("details.profileStatus.active")}
                </Badge>
                <h2 className="text-lg font-semibold">
                  <a
                    className="text-primary underline-offset-4 hover:underline"
                    href={routeHref(`/profiles/${profile.id}`)}
                    aria-label={t("list.detailsFor", { name: profile.name })}
                  >
                    {profile.name}
                  </a>
                </h2>
                {organizationLabels(profile)}
                {archived && profile.archivedAt && (
                  <p className="text-sm text-muted-foreground">
                    {t("list.archivedDate", { date: formatDate(profile.archivedAt, locale) })}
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
                    {t("list.organizeFor", { name: profile.name })}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => openEditDialog(profile)}
                  >
                    {t("list.editFor", { name: profile.name })}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setPendingArchive(profile)}
                  >
                    {t("list.archiveFor", { name: profile.name })}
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
              {dialogMode === "edit" ? t("list.editProfile") : t("list.createProfile")}
            </DialogTitle>
            <DialogDescription>
              {t("list.localProfileDisclosure")}
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => void handleSubmit(event)}
            className="grid gap-4"
          >
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {errorsT(error)}
              </p>
            )}
            <div className="grid gap-2">
              <label htmlFor="profile-name" className="text-sm font-medium">
                {t("list.profileName")}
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
                {t("list.cancel")}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving
                  ? t("list.saving")
                  : dialogMode === "edit"
                    ? t("list.saveProfile")
                    : t("list.createProfile")}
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
            <DialogTitle>{t("list.organize")}</DialogTitle>
            <DialogDescription>
              {t("list.organizationDescription", { name: organizationProfile?.name ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => void handleOrganizationSubmit(event)}
            className="grid gap-4"
          >
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {errorsT(error)}
              </p>
            )}
            <label
              className="grid gap-2 text-sm font-medium"
              htmlFor="profile-folder"
            >
              {t("list.profileFolder")}
              <select
                id="profile-folder"
                className="h-10 rounded-md border bg-background px-3 font-normal"
                value={organizationFolderId}
                onChange={(event) =>
                  setOrganizationFolderId(event.currentTarget.value)
                }
              >
                <option value="">{t("list.unfiledOption")}</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium">{t("list.tagsLegend")}</legend>
              {tags.length === 0 ? (
                <span className="text-sm text-muted-foreground">
                  {t("list.noTagsCreated")}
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
                {t("list.cancel")}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? t("list.saving") : t("list.saveOrganization")}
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
                ? managementDialog.folderId ? t("list.renameFolderTitle") : t("list.createFolder")
                : managementDialog?.tagId ? t("list.renameTagTitle") : t("list.createTag")}
            </DialogTitle>
            <DialogDescription>
              {t("list.organizationNamesScoped")}
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => void handleManagementSubmit(event)}
            className="grid gap-4"
          >
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {errorsT(error)}
              </p>
            )}
            <div className="grid gap-2">
              <label
                htmlFor="organization-name"
                className="text-sm font-medium"
              >
                {t("list.name")}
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
                {t("list.cancel")}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? t("list.saving") : t("list.save")}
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
            <DialogTitle>{t("list.removeKindTitle", { kind: pendingRemoval ? t(`list.kind.${pendingRemoval.kind}`) : "" })}</DialogTitle>
            <DialogDescription>
              {pendingRemoval?.kind === "folder"
                ? t("list.removeFolderDescription", { name: pendingRemoval.folder.name })
                : t("list.removeTagDescription", { name: pendingRemoval?.kind === "tag" ? pendingRemoval.tag.name : "" })}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {errorsT(error)}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setPendingRemoval(null)}
            >
              {t("list.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving}
              onClick={() => void handleRemoveOrganization()}
            >
              {saving ? t("list.removing") : t("list.removeKind", { kind: pendingRemoval ? t(`list.kind.${pendingRemoval.kind}`) : "" })}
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
            <DialogTitle>{t("list.archiveConfirm")}</DialogTitle>
            <DialogDescription>
              {t("list.archiveDescription", { name: pendingArchive?.name ?? "" })}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {errorsT(error)}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setPendingArchive(null)}
            >
              {t("list.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving}
              onClick={() => void handleArchive()}
            >
              {saving ? t("list.archiving") : t("list.confirmArchive")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
