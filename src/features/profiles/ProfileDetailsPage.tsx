import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ProfileSocialAccounts, type SocialAccount } from "@/features/profiles/ProfileSocialAccounts";
import { ProfileEvidencePanel } from "@/features/profiles/ProfileEvidencePanel";
import type {
  IdentityTarget,
  SocialIdentity,
} from "@/features/profiles/ProfileSocialIdentities";
import { appErrorMessage } from "@/lib/app-errors";
import { routeHref } from "@/routes/registry";

type ProfileDetail = {
  id: string;
  name: string;
  status: "active" | "archived";
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  notes: string;
  folderName: string | null;
  tags: string[];
};
type Incident = {
  id: string;
  socialAccountId: string | null;
  accountLabel: string | null;
  kind: "login_failure";
  status: "open" | "resolved";
  openedAt: string;
  resolvedAt: string | null;
  userReported: boolean;
  canResolve: boolean;
};
type SessionEvent = {
  id: number;
  sessionOpenedAt: string;
  observedState: "launching" | "running" | "closed" | "expired";
  observedAt: string;
};
type BrowserStatus = {
  browserStatus: "closed" | "launching" | "running" | "busy";
  ownerLabel: string | null;
  controlMode: "worker" | "paused" | "manual" | null;
};

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

function safeError(error: unknown, fallback: string) {
  return appErrorMessage(error, fallback);
}

export default function ProfileDetailsPage({ profileId }: { profileId: string }) {
  const [profile, setProfile] = useState<ProfileDetail | null>(null);
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [identities, setIdentities] = useState<SocialIdentity[]>([]);
  const [targets, setTargets] = useState<IdentityTarget[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [history, setHistory] = useState<SessionEvent[]>([]);
  const [browser, setBrowser] = useState<BrowserStatus | null>(null);
  const [draftNotes, setDraftNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savingNotes, setSavingNotes] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const browserStatus = await invoke<BrowserStatus>("get_profile_browser_status", {
        profileId,
      });
      const [detail, accountItems, identityItems, targetItems, incidentItems, sessionEvents] =
        await Promise.all([
          invoke<ProfileDetail>("get_profile_detail", { profileId }),
          invoke<SocialAccount[]>("list_social_accounts"),
          invoke<SocialIdentity[]>("list_social_identities"),
          invoke<IdentityTarget[]>("list_identity_targets"),
          invoke<Incident[]>("list_profile_incidents", { profileId }),
          invoke<SessionEvent[]>("list_profile_session_history", { profileId }),
        ]);
      setProfile(detail);
      setDraftNotes(detail.notes);
      setAccounts(accountItems.filter((account) => account.profileId === profileId));
      setIdentities(identityItems);
      setTargets(targetItems);
      setIncidents(incidentItems);
      setHistory(sessionEvents);
      setBrowser(browserStatus);
    } catch (error) {
      setLoadError(safeError(error, "Profile details are unavailable."));
    } finally {
      setLoading(false);
    }
  }, [profileId]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  async function saveNotes() {
    if (!profile || profile.status === "archived" || savingNotes) return;
    setSavingNotes(true);
    setActionError(null);
    try {
      const updated = await invoke<ProfileDetail>("update_profile_notes", {
        profileId,
        notes: draftNotes,
      });
      setProfile(updated);
      setDraftNotes(updated.notes);
    } catch (error) {
      setActionError(safeError(error, "Profile notes could not be saved."));
    } finally {
      setSavingNotes(false);
    }
  }

  async function resolveIncident(incident: Incident) {
    if (!incident.canResolve || resolvingId) return;
    setResolvingId(incident.id);
    setActionError(null);
    try {
      await invoke<Incident>("resolve_profile_incident", {
        incidentId: incident.id,
      });
      setReloadKey((key) => key + 1);
    } catch (error) {
      setActionError(safeError(error, "The incident could not be resolved."));
    } finally {
      setResolvingId(null);
    }
  }

  if (loading && !profile) {
    return (
      <section className="mx-auto w-full max-w-5xl space-y-4 p-5 lg:p-8" aria-busy="true">
        <p className="text-sm text-muted-foreground">Loading profile details…</p>
      </section>
    );
  }

  if (!profile) {
    return (
      <section className="mx-auto w-full max-w-5xl space-y-4 p-5 lg:p-8">
        <a className="text-sm text-primary underline-offset-4 hover:underline" href={routeHref("/profiles")}>
          Back to accounts
        </a>
        <h1 className="text-3xl font-semibold tracking-tight">Profile details</h1>
        <p role="alert" className="text-sm text-destructive">
          {loadError ?? "Profile details are unavailable."}
        </p>
        <Button type="button" variant="outline" onClick={() => setReloadKey((key) => key + 1)}>
          Retry
        </Button>
      </section>
    );
  }

  const readOnly = profile.status === "archived";

  return (
    <main className="mx-auto w-full max-w-5xl space-y-6 p-5 lg:p-8">
      <a className="text-sm text-primary underline-offset-4 hover:underline" href={routeHref("/profiles")}>
        Back to accounts
      </a>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-3xl font-semibold tracking-tight">{profile.name}</h1>
            <Badge variant={readOnly ? "secondary" : "outline"}>
              {readOnly ? "Archived" : "Active"}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            Created {dateLabel(profile.createdAt)} · Updated {dateLabel(profile.updatedAt)}
            {profile.archivedAt ? ` · Archived ${dateLabel(profile.archivedAt)}` : ""}
          </p>
        </div>
        <Badge variant="outline" aria-label="Current browser status">
          Browser {browser?.browserStatus ?? "unavailable"}
        </Badge>
      </header>

      {loadError && (
        <p role="alert" className="text-sm text-destructive">
          Some profile activity could not be refreshed: {loadError}
        </p>
      )}
      {actionError && (
        <p role="alert" className="text-sm text-destructive">
          {actionError}
        </p>
      )}

      <section aria-labelledby="organization-heading" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 id="organization-heading" className="text-lg font-semibold">Organization</h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Folder</dt>
            <dd>{profile.folderName ?? "Unfiled"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Tags</dt>
            <dd className="mt-1 flex flex-wrap gap-1.5">
              {profile.tags.length ? profile.tags.map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>) : "None"}
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="notes-heading" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div>
          <h2 id="notes-heading" className="text-lg font-semibold">Notes</h2>
          <p className="text-sm text-muted-foreground">Private notes stored in this local workspace. Up to 2,000 characters.</p>
        </div>
        <label htmlFor="profile-notes" className="sr-only">Notes for {profile.name}</label>
        <textarea
          id="profile-notes"
          value={draftNotes}
          maxLength={2000}
          readOnly={readOnly}
          disabled={readOnly}
          onChange={(event) => setDraftNotes(event.target.value)}
          className="min-h-28 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        />
        {!readOnly && (
          <Button type="button" onClick={() => void saveNotes()} disabled={savingNotes || draftNotes === profile.notes}>
            {savingNotes ? "Saving…" : "Save notes"}
          </Button>
        )}
      </section>

      <ProfileSocialAccounts
        profileId={profile.id}
        profileName={profile.name}
        accounts={accounts}
        identities={identities}
        targets={targets}
        readOnly={readOnly}
        onChange={async () => setReloadKey((key) => key + 1)}
      />

      <ProfileEvidencePanel
        key={profile.id}
        profileId={profile.id}
        canCapture={
          !readOnly && browser?.browserStatus === "running"
          && browser.ownerLabel === "This app" && browser.controlMode === "worker"
        }
      />

      <section aria-labelledby="incidents-heading" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div>
          <h2 id="incidents-heading" className="text-lg font-semibold">Incident center</h2>
          <p className="text-sm text-muted-foreground">
            Expired sign-in incidents are recorded from a user-confirmed health check. They are not detected by the platform.
          </p>
        </div>
        {incidents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No login incidents recorded.</p>
        ) : (
          <ul className="space-y-3">
            {incidents.map((incident) => (
              <li key={incident.id} className="space-y-2 rounded-lg border border-border/70 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm">Login failure{incident.accountLabel ? ` · ${incident.accountLabel}` : ""}</strong>
                  <Badge variant={incident.status === "open" ? "destructive" : "secondary"}>{incident.status}</Badge>
                  {incident.userReported && <Badge variant="outline">User-reported</Badge>}
                </div>
                <p className="text-sm text-muted-foreground">
                  Opened <time dateTime={incident.openedAt}>{dateLabel(incident.openedAt)}</time>
                  {incident.resolvedAt ? <> · Resolved <time dateTime={incident.resolvedAt}>{dateLabel(incident.resolvedAt)}</time></> : null}
                </p>
                {incident.status === "open" && !incident.canResolve && (
                  <p className="text-sm text-muted-foreground">
                    Record a new manual verified health check for this account before resolving this incident.
                  </p>
                )}
                {!readOnly && incident.status === "open" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!incident.canResolve || resolvingId !== null}
                    onClick={() => void resolveIncident(incident)}
                  >
                    {resolvingId === incident.id ? "Resolving…" : "Resolve incident"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="session-history-heading" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div>
          <h2 id="session-history-heading" className="text-lg font-semibold">Browser session history</h2>
          <p className="text-sm text-muted-foreground">Local browser lifecycle events only. Page content and credentials are not recorded.</p>
        </div>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No browser session history.</p>
        ) : (
          <ol className="space-y-2">
            {history.map((event) => (
              <li key={event.id} className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={event.observedState === "expired" ? "destructive" : "outline"}>{event.observedState}</Badge>
                <span>Session opened {dateLabel(event.sessionOpenedAt)}</span>
                <span className="text-muted-foreground">Observed {dateLabel(event.observedAt)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </main>
  );
}
