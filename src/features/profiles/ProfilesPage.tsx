import { useEffect, useMemo, useState, type FormEvent } from "react";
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
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { appErrorMessage } from "@/lib/app-errors";

type ProfileSummary = {
  id: string;
  name: string;
  status: "active" | "archived";
  archivedAt: string | null;
};

type BrowserStatus = "closed" | "running";
type BrowserViewState = BrowserStatus | "checking" | "launching" | "closing" | "error";

type DialogMode = "create" | "edit" | null;
type ViewMode = "grid" | "list";

function safeErrorMessage(error: unknown, fallback = "Profile data is unavailable."): string {
  return appErrorMessage(error, fallback);
}

export default function ProfilesPage() {
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [browserStates, setBrowserStates] = useState<Record<string, BrowserViewState>>({});
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ViewMode>("grid");
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dialogMode, setDialogMode] = useState<DialogMode>(null);
  const [editing, setEditing] = useState<ProfileSummary | null>(null);
  const [pendingArchive, setPendingArchive] = useState<ProfileSummary | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadFailed(false);
    setError(null);

    invoke<ProfileSummary[]>("list_profiles", { archived })
      .then(async (items) => {
        const statuses = await Promise.all(items.map(async (profile) => {
          try {
            const status = await invoke<BrowserStatus>("get_profile_browser_status", {
              profileId: profile.id,
            });
            return [profile.id, status] as const;
          } catch {
            return [profile.id, "error"] as const;
          }
        }));
        if (active) {
          setProfiles(items);
          setBrowserStates(Object.fromEntries(statuses));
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

  const visibleProfiles = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return profiles;
    return profiles.filter((profile) => profile.name.toLocaleLowerCase().includes(needle));
  }, [profiles, query]);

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

  async function refreshBrowserStatus(profile: ProfileSummary) {
    setBrowserStates((states) => ({ ...states, [profile.id]: "checking" }));
    try {
      const status = await invoke<BrowserStatus>("get_profile_browser_status", {
        profileId: profile.id,
      });
      setBrowserStates((states) => ({ ...states, [profile.id]: status }));
      setError(null);
    } catch (statusError) {
      setBrowserStates((states) => ({ ...states, [profile.id]: "error" }));
      setError(safeErrorMessage(statusError, "Browser status is unavailable."));
    }
  }

  async function handleBrowserAction(profile: ProfileSummary, action: "launch" | "close") {
    const command = action === "launch" ? "launch_profile_browser" : "close_profile_browser";
    const pending = action === "launch" ? "launching" : "closing";
    const expected = action === "launch" ? "running" : "closed";
    setBrowserStates((states) => ({ ...states, [profile.id]: pending }));
    setError(null);
    setNotice(null);

    try {
      const status = await invoke<BrowserStatus>(command, { profileId: profile.id });
      if (status !== expected) {
        setBrowserStates((states) => ({ ...states, [profile.id]: "error" }));
        setError("Browser state could not be confirmed. Check its window and refresh status.");
        return;
      }
      setBrowserStates((states) => ({ ...states, [profile.id]: status }));
      setNotice(action === "launch" ? `${profile.name} browser is running.` : `${profile.name} browser is closed.`);
    } catch (actionError) {
      setBrowserStates((states) => ({ ...states, [profile.id]: "error" }));
      setError(safeErrorMessage(actionError, "The browser action could not be completed."));
    }
  }

  function browserControls(profile: ProfileSummary) {
    const state = browserStates[profile.id] ?? "checking";
    const label = {
      checking: "checking status",
      closed: "closed",
      running: "running",
      launching: "launching",
      closing: "closing",
      error: "status unavailable",
    }[state];

    return (
      <div aria-label={`Browser session for ${profile.name}`} className="flex flex-wrap items-center gap-2">
        <Badge variant={state === "error" ? "destructive" : state === "running" ? "secondary" : "outline"}>
          Browser {label}
        </Badge>
        {state === "closed" && !archived && (
          <Button type="button" size="sm" onClick={() => void handleBrowserAction(profile, "launch")}>
            Launch browser for {profile.name}
          </Button>
        )}
        {state === "running" && (
          <Button type="button" variant="outline" size="sm" onClick={() => void handleBrowserAction(profile, "close")}>
            Close browser for {profile.name}
          </Button>
        )}
        {state === "error" && (
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => void refreshBrowserStatus(profile)}>
              Refresh browser status for {profile.name}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void handleBrowserAction(profile, "close")}>
              Close browser for {profile.name}
            </Button>
          </>
        )}
        {(state === "launching" || state === "closing" || state === "checking") && (
          <span role="status" className="text-sm text-muted-foreground">
            {state === "launching" ? "Launching browser…" : state === "closing" ? "Closing browser…" : "Checking browser…"}
          </span>
        )}
      </div>
    );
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
        setProfiles((items) => items.map((item) => (item.id === updated.id ? updated : item)));
        setNotice("Profile updated.");
      } else {
        const created = await invoke<ProfileSummary>("create_profile", { name });
        setProfiles((items) => [...items, created]);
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

  async function handleArchive() {
    if (!pendingArchive || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      await invoke<ProfileSummary>("archive_profile", {
        profileId: pendingArchive.id,
      });
      setProfiles((items) => items.filter((item) => item.id !== pendingArchive.id));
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

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-5 lg:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-3">
          <Badge variant="outline" className="w-fit">Profiles</Badge>
          <div className="space-y-2">
            <h1 className="text-3xl font-semibold tracking-tight">Accounts</h1>
            <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
              Manage local browser profiles for the selected workspace.
            </p>
          </div>
        </div>
        {!archived && profiles.length > 0 && (
          <Button onClick={openCreateDialog}>Add profile</Button>
        )}
      </header>

      {error && !dialogMode && !pendingArchive && (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
          {loadFailed && (
            <Button className="ml-3" variant="outline" size="sm" onClick={() => setReloadKey((key) => key + 1)}>
              Retry
            </Button>
          )}
        </div>
      )}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}

      <section aria-label="Profile controls" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2" aria-label="Profile status filter">
          <Button
            type="button"
            variant={archived ? "outline" : "secondary"}
            aria-pressed={!archived}
            onClick={() => { setArchived(false); setError(null); setNotice(null); }}
          >
            Active profiles
          </Button>
          <Button
            type="button"
            variant={archived ? "secondary" : "outline"}
            aria-pressed={archived}
            onClick={() => { setArchived(true); setError(null); setNotice(null); }}
          >
            Archived profiles
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="profile-search">Search profiles</label>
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
          <div className="flex gap-1" aria-label="Profile view">
            <Button type="button" variant={view === "grid" ? "secondary" : "outline"} aria-pressed={view === "grid"} onClick={() => setView("grid")}>
              Grid view
            </Button>
            <Button type="button" variant={view === "list" ? "secondary" : "outline"} aria-pressed={view === "list"} onClick={() => setView("list")}>
              List view
            </Button>
          </div>
        </div>
      </section>

      {loading ? (
        <p role="status" className="py-12 text-center text-sm text-muted-foreground">Loading profiles…</p>
      ) : loadFailed ? null : visibleProfiles.length === 0 ? (
        profiles.length === 0 ? (
          <Empty className="min-h-64 border">
            <EmptyHeader>
              <EmptyTitle>{archived ? "No archived profiles" : "No profiles yet"}</EmptyTitle>
              <EmptyDescription>
                {archived ? "Profiles you archive will appear here." : "Create a local profile to get started."}
              </EmptyDescription>
            </EmptyHeader>
            {!archived && <Button onClick={openCreateDialog}>Add profile</Button>}
          </Empty>
        ) : (
          <p role="status" className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
            No profiles match “{query.trim()}”.
          </p>
        )
      ) : view === "list" ? (
        <Table aria-label="Profiles">
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Browser</TableHead>
              {archived && <TableHead>Archived</TableHead>}
              {!archived && <TableHead><span className="sr-only">Actions</span></TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleProfiles.map((profile) => (
              <TableRow key={profile.id}>
                <TableCell className="font-medium">{profile.name}</TableCell>
                <TableCell><Badge variant={archived ? "outline" : "secondary"}>{archived ? "Archived" : "Active"}</Badge></TableCell>
                <TableCell>{browserControls(profile)}</TableCell>
                {archived && <TableCell>{profile.archivedAt ? new Date(profile.archivedAt).toLocaleDateString() : "—"}</TableCell>}
                {!archived && (
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button type="button" variant="outline" size="sm" onClick={() => openEditDialog(profile)}>Edit {profile.name}</Button>
                      <Button type="button" variant="outline" size="sm" onClick={() => setPendingArchive(profile)}>Archive {profile.name}</Button>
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
            <article key={profile.id} aria-label={profile.name} className="flex min-h-40 flex-col justify-between gap-5 rounded-xl border border-border bg-card p-5 shadow-sm">
              <div className="space-y-3">
                <Badge variant={archived ? "outline" : "secondary"}>{archived ? "Archived" : "Active"}</Badge>
                <h2 className="text-lg font-semibold">{profile.name}</h2>
                {archived && profile.archivedAt && <p className="text-sm text-muted-foreground">Archived {new Date(profile.archivedAt).toLocaleDateString()}</p>}
              </div>
              {browserControls(profile)}
              {!archived && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => openEditDialog(profile)}>Edit {profile.name}</Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => setPendingArchive(profile)}>Archive {profile.name}</Button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <Dialog open={dialogMode !== null} onOpenChange={(open) => { if (!open && !saving) setDialogMode(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialogMode === "edit" ? "Edit profile" : "Create profile"}</DialogTitle>
            <DialogDescription>
              Profile data stays in the selected local workspace.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void handleSubmit(event)} className="grid gap-4">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="grid gap-2">
              <label htmlFor="profile-name" className="text-sm font-medium">Profile name</label>
              <Input id="profile-name" value={name} onChange={(event) => setName(event.currentTarget.value)} maxLength={80} required disabled={saving} autoComplete="off" />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={saving} onClick={() => setDialogMode(null)}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? "Saving…" : dialogMode === "edit" ? "Save profile" : "Create profile"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={pendingArchive !== null} onOpenChange={(open) => { if (!open && !saving) setPendingArchive(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archive profile?</DialogTitle>
            <DialogDescription>
              {pendingArchive?.name} will leave the active list. This keeps its saved profile record for future reference.
            </DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setPendingArchive(null)}>Cancel</Button>
            <Button type="button" variant="destructive" disabled={saving} onClick={() => void handleArchive()}>
              {saving ? "Archiving…" : "Confirm archive"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
