import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ProfileSocialAccounts, type SocialAccount } from "@/features/profiles/ProfileSocialAccounts";
import { ProfileEvidencePanel } from "@/features/profiles/ProfileEvidencePanel";
import type {
  IdentityTarget,
  SocialIdentity,
} from "@/features/profiles/ProfileSocialIdentities";
import { appErrorKey } from "@/lib/app-errors";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatDateTime } from "@/lib/locale-format";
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

export default function ProfileDetailsPage({ profileId }: { profileId: string }) {
  const { t, i18n } = useTranslation("profiles");
  const { t: errorsT } = useTranslation("errors");
  const locale = uiLocaleFromLanguage(i18n.language);
  const dateLabel = (value: string) => formatDateTime(value, locale);
  const safeError = (error: unknown, fallbackKey: string) => appErrorKey(error, fallbackKey);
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
      setLoadError(safeError(error, "profileDetailsUnavailable"));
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
      setActionError(safeError(error, "profileNotesSaveFailed"));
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
      setActionError(safeError(error, "profileIncidentResolveFailed"));
    } finally {
      setResolvingId(null);
    }
  }

  if (loading && !profile) {
    return (
      <section className="mx-auto w-full max-w-7xl space-y-4 p-4 lg:p-6" aria-busy="true">
        <p className="text-sm text-muted-foreground">{t("details.loading")}</p>
      </section>
    );
  }

  if (!profile) {
    return (
      <section className="mx-auto w-full max-w-7xl space-y-4 p-4 lg:p-6">
        <a className="text-sm text-primary underline-offset-4 hover:underline" href={routeHref("/profiles")}>
          {t("details.backToAccounts")}
        </a>
        <h1 className="text-2xl font-semibold tracking-tight">{t("details.title")}</h1>
        <p role="alert" className="text-sm text-destructive">
          {errorsT(loadError ?? "profileDetailsUnavailable")}
        </p>
        <Button type="button" variant="outline" onClick={() => setReloadKey((key) => key + 1)}>
          {t("details.retry")}
        </Button>
      </section>
    );
  }

  const readOnly = profile.status === "archived";

  return (
    <main className="mx-auto w-full max-w-7xl space-y-4 p-4 lg:p-6">
      <a className="text-sm text-primary underline-offset-4 hover:underline" href={routeHref("/profiles")}>
        {t("details.backToAccounts")}
      </a>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{profile.name}</h1>
            <Badge variant={readOnly ? "secondary" : "outline"}>
              {readOnly ? t("details.profileStatus.archived") : t("details.profileStatus.active")}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {t("details.createdUpdated", {
              created: dateLabel(profile.createdAt),
              updated: dateLabel(profile.updatedAt),
            })}
            {profile.archivedAt ? t("details.archivedAt", { date: dateLabel(profile.archivedAt) }) : ""}
          </p>
        </div>
        <Badge variant="outline" aria-label={t("details.currentBrowserStatus")}>
          {t("details.browserStatusLabel")} {t(`details.browserStatus.${browser?.browserStatus ?? "unavailable"}`)}
        </Badge>
      </header>

      {loadError && (
        <p role="alert" className="text-sm text-destructive">
          {t("details.activityRefreshFailed", { error: errorsT(loadError) })}
        </p>
      )}
      {actionError && (
        <p role="alert" className="text-sm text-destructive">
          {errorsT(actionError)}
        </p>
      )}

      <section aria-labelledby="organization-heading" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 id="organization-heading" className="text-lg font-semibold">{t("details.organization")}</h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">{t("details.folder")}</dt>
            <dd>{profile.folderName ?? t("details.unfiled")}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("details.tags")}</dt>
            <dd className="mt-1 flex flex-wrap gap-1.5">
              {profile.tags.length ? profile.tags.map((tag) => <Badge key={tag} variant="secondary">{tag}</Badge>) : t("details.none")}
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="notes-heading" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div>
          <h2 id="notes-heading" className="text-lg font-semibold">{t("details.notes")}</h2>
          <p className="text-sm text-muted-foreground">{t("details.privateNotesDescription")}</p>
        </div>
        <label htmlFor="profile-notes" className="sr-only">{t("details.notesFor", { name: profile.name })}</label>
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
            {savingNotes ? t("details.savingNotes") : t("details.saveNotes")}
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
          <h2 id="incidents-heading" className="text-lg font-semibold">{t("details.incidentCenter")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("details.incidentDisclosure")}
          </p>
        </div>
        {incidents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("details.noLoginIncidents")}</p>
        ) : (
          <ul className="space-y-3">
            {incidents.map((incident) => (
              <li key={incident.id} className="space-y-2 rounded-lg border border-border/70 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm">
                    {t("details.loginFailure")}{incident.accountLabel ? ` · ${incident.accountLabel}` : ""}
                  </strong>
                  <Badge variant={incident.status === "open" ? "destructive" : "secondary"}>
                    {t(`details.incidentStatus.${incident.status}`)}
                  </Badge>
                  {incident.userReported && <Badge variant="outline">{t("details.userReported")}</Badge>}
                </div>
                <p className="text-sm text-muted-foreground">
                  <time dateTime={incident.openedAt}>
                    {t("details.openedAt", { date: dateLabel(incident.openedAt) })}
                  </time>
                  {incident.resolvedAt ? (
                    <time dateTime={incident.resolvedAt}>
                      {t("details.resolvedAt", { date: dateLabel(incident.resolvedAt) })}
                    </time>
                  ) : null}
                </p>
                {incident.status === "open" && !incident.canResolve && (
                  <p className="text-sm text-muted-foreground">
                    {t("details.healthCheckBeforeResolve")}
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
                    {resolvingId === incident.id ? t("details.resolvingIncident") : t("details.resolveIncident")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="session-history-heading" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div>
          <h2 id="session-history-heading" className="text-lg font-semibold">{t("details.sessionHistory")}</h2>
          <p className="text-sm text-muted-foreground">{t("details.sessionHistoryDisclosure")}</p>
        </div>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("details.noSessionHistory")}</p>
        ) : (
          <ol className="space-y-2">
            {history.map((event) => (
              <li key={event.id} className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={event.observedState === "expired" ? "destructive" : "outline"}>
                  {t(`details.sessionState.${event.observedState}`)}
                </Badge>
                <span>{t("details.sessionOpenedAt", { date: dateLabel(event.sessionOpenedAt) })}</span>
                <span className="text-muted-foreground">{t("details.observedAt", { date: dateLabel(event.observedAt) })}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </main>
  );
}
