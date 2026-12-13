import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { appErrorKey } from "@/lib/app-errors";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatDateTime, formatNumber } from "@/lib/locale-format";
import FacebookReaderPanel from "./FacebookReaderPanel";

type Workspace = { id: string };
type SocialIdentity = {
  id: string;
  platform: string;
  kind: "personal" | "page";
  externalId: string;
  displayName: string;
};
type TargetKind = "page" | "group";
type AccessState = "unverified" | "public" | "authorized" | "denied";
type PostingPermission = "unknown" | "allowed" | "restricted" | "denied";
type MembershipState = "pending" | "joined" | "not_member";
type MembershipCheckState = Exclude<MembershipState, "pending">;
type FacebookTarget = {
  mappingId: string;
  identityId: string;
  identityName: string;
  identityExternalId: string;
  targetId: string;
  kind: TargetKind;
  canonicalUrl: string;
  externalId: string | null;
  pageUrlConfirmedAt: string | null;
  linkPermissionConfirmedAt: string | null;
  accessState: AccessState;
  postingPermission: PostingPermission;
  reviewSource: "user_confirmation" | null;
  reviewedAt: string | null;
  membershipState: MembershipState | null;
  membershipSource: "user_confirmation" | null;
  membershipCheckedAt: string | null;
  relevanceNote: string | null;
  readReady: boolean;
  postingReady: boolean;
};

function isFacebookUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && ["facebook.com", "www.facebook.com", "m.facebook.com"].includes(url.hostname);
  } catch {
    return false;
  }
}

export default function TargetsPage() {
  const { t, i18n } = useTranslation("social");
  const { t: errorsT } = useTranslation("errors");
  const locale = uiLocaleFromLanguage(i18n.language);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [identities, setIdentities] = useState<SocialIdentity[]>([]);
  const [targets, setTargets] = useState<FacebookTarget[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [identityId, setIdentityId] = useState("");
  const [kind, setKind] = useState<TargetKind>("page");
  const [targetUrl, setTargetUrl] = useState("");
  const [targetExternalId, setTargetExternalId] = useState("");
  const [confirmPageUrl, setConfirmPageUrl] = useState(false);
  const [relevanceNote, setRelevanceNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void invoke<Workspace | null>("get_selected_workspace")
      .then((workspace) => {
        if (!active) return;
        setWorkspaceId(workspace?.id ?? null);
        if (!workspace) setLoading(false);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        setError(appErrorKey(loadError, "selectedWorkspaceLoadFailed"));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function loadTargets() {
    const [identityItems, targetItems] = await Promise.all([
      invoke<SocialIdentity[]>("list_social_identities"),
      invoke<FacebookTarget[]>("list_facebook_targets"),
    ]);
    const facebookIdentities = identityItems.filter((identity) => identity.platform === "facebook");
    setIdentities(facebookIdentities);
    setTargets(targetItems);
    setIdentityId((current) => current && facebookIdentities.some((identity) => identity.id === current)
      ? current
      : facebookIdentities.find((identity) => identity.kind === "page")?.id
        ?? facebookIdentities[0]?.id
        ?? "");
  }

  useEffect(() => {
    if (!workspaceId) {
      setIdentities([]);
      setTargets([]);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    void loadTargets()
      .catch((loadError: unknown) => {
        if (active) setError(appErrorKey(loadError, "facebookTargetsUnavailable"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId]);

  const availableIdentities = useMemo(() => identities.filter((identity) => (
    kind === "group" || identity.kind === "page"
  )), [identities, kind]);
  const selectedIdentity = identities.find((identity) => identity.id === identityId);
  const validUrl = isFacebookUrl(targetUrl);
  const canSave = Boolean(workspaceId && selectedIdentity && validUrl && !saving
    && (kind !== "page" || (selectedIdentity.kind === "page"
      && targetExternalId.trim() === selectedIdentity.externalId && confirmPageUrl)));

  useEffect(() => {
    if (availableIdentities.some((identity) => identity.id === identityId)) return;
    setIdentityId(availableIdentities[0]?.id ?? "");
  }, [availableIdentities, identityId]);

  async function saveTarget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || !selectedIdentity) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await invoke<FacebookTarget>("create_facebook_target", {
        identityId: selectedIdentity.id,
        kind,
        targetUrl: targetUrl.trim(),
        externalId: kind === "page" ? targetExternalId.trim() : null,
        confirmPageUrl: kind === "page" && confirmPageUrl,
        relevanceNote: kind === "group" && relevanceNote.trim() ? relevanceNote.trim() : null,
      });
      setTargetUrl("");
      setRelevanceNote("");
      await loadTargets();
      setNotice("targets.savedNotice");
    } catch (saveError: unknown) {
      setError(appErrorKey(saveError, "facebookTargetSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function confirmLink(target: FacebookTarget) {
    setError(null);
    try {
      await invoke("set_identity_target_permission", {
        mappingId: target.mappingId,
        permissionState: "user_confirmed",
      });
      await loadTargets();
      setNotice("targets.linkConfirmed");
    } catch (confirmError: unknown) {
      setError(appErrorKey(confirmError, "identityTargetConfirmationFailed"));
    }
  }

  async function saveReview(
    target: FacebookTarget,
    accessState: AccessState,
    postingPermission: PostingPermission,
  ) {
    setError(null);
    try {
      await invoke("record_facebook_target_review", {
        mappingId: target.mappingId,
        accessState,
        postingPermission,
        confirmManualCheck: true,
      });
      await loadTargets();
      setNotice("targets.reviewSaved");
    } catch (reviewError: unknown) {
      setError(appErrorKey(reviewError, "manualReviewSaveFailed"));
    }
  }

  async function attestExistingPageUrl(target: FacebookTarget) {
    setError(null);
    try {
      await invoke("confirm_facebook_page_url", {
        mappingId: target.mappingId,
        confirmManualCheck: true,
      });
      await loadTargets();
      setNotice("targets.pageUrlSaved");
    } catch (confirmError: unknown) {
      setError(appErrorKey(confirmError, "pageUrlConfirmationFailed"));
    }
  }

  async function saveMembership(
    target: FacebookTarget,
    membershipState: MembershipCheckState,
    note: string,
  ) {
    setError(null);
    try {
      await invoke("record_facebook_group_membership", {
        mappingId: target.mappingId,
        membershipState,
        relevanceNote: note.trim() || null,
        confirmManualCheck: true,
      });
      await loadTargets();
      setNotice("targets.membershipSaved");
    } catch (membershipError: unknown) {
      setError(appErrorKey(membershipError, "groupMembershipSaveFailed"));
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:gap-5 lg:p-6">
      <header className="space-y-2">
        <Badge variant="outline" className="w-fit">{t("targets.badge")}</Badge>
        <h1 className="text-2xl font-semibold tracking-tight">{t("targets.title")}</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          {t("targets.description")}
        </p>
      </header>

      {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{errorsT(error)}</p>}
      {notice && <p role="status" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">{t(notice)}</p>}

      {loading ? (
        <p role="status">{t("targets.loading")}</p>
      ) : !workspaceId ? (
        <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
          {t("targets.selectWorkspace")}
        </p>
      ) : (
        <>
          <form onSubmit={saveTarget} className="space-y-4 rounded-xl border border-border bg-card p-4">
            <div>
              <h2 className="text-sm font-semibold">{t("targets.add")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t("targets.localOnly")}</p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="grid gap-1.5 text-sm">
                {t("targets.identity")}
                <select className="h-9 rounded-lg border border-input bg-background px-2.5" value={identityId}
                  onChange={(event) => {
                    setIdentityId(event.target.value);
                    setConfirmPageUrl(false);
                    setTargetExternalId("");
                  }} disabled={availableIdentities.length === 0}>
                  <option value="">{t("targets.chooseIdentity")}</option>
                  {availableIdentities.map((identity) => (
                  <option key={identity.id} value={identity.id}>{identity.displayName} · {identity.kind === "page" ? t("targets.page") : t("targets.personal")}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm">
                {t("targets.type")}
                <select className="h-9 rounded-lg border border-input bg-background px-2.5" value={kind}
                  onChange={(event) => {
                    setKind(event.target.value as TargetKind);
                    setTargetExternalId("");
                    setConfirmPageUrl(false);
                  }}>
                  <option value="page">{t("targets.page")}</option>
                  <option value="group">{t("targets.group")}</option>
                </select>
              </label>
              <label className="grid gap-1.5 text-sm md:col-span-2">
                {t("targets.url")}
                <Input type="url" value={targetUrl} onChange={(event) => {
                  setTargetUrl(event.target.value);
                  if (kind === "page") setConfirmPageUrl(false);
                }}
                  placeholder={t("targets.urlPlaceholder")} required aria-invalid={targetUrl.length > 0 && !validUrl} />
                {targetUrl.length > 0 && !validUrl && <span className="text-xs text-destructive">{t("targets.invalidUrl")}</span>}
              </label>
              {kind === "page" && selectedIdentity?.kind === "page" && (
                <>
                  <label className="grid gap-1.5 text-sm md:col-span-2">
                    {t("targets.pageTargetId")}
                    <Input value={targetExternalId} onChange={(event) => {
                      setTargetExternalId(event.target.value);
                      setConfirmPageUrl(false);
                    }}
                      placeholder={t("targets.pageIdPlaceholder")} aria-label={t("targets.pageTargetId")} required />
                    <span className="text-xs text-muted-foreground">
                      {t("targets.pageIdMustMatch", { id: selectedIdentity.externalId })}
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-xs leading-5 text-muted-foreground md:col-span-2">
                    <input type="checkbox" checked={confirmPageUrl} onChange={(event) => setConfirmPageUrl(event.target.checked)} />
                    <span>{t("targets.confirmPageUrl")}</span>
                  </label>
                </>
              )}
              {kind === "group" && (
                <label className="grid gap-1.5 text-sm md:col-span-2">
                  {t("targets.groupNote")}
                  <textarea className="min-h-20 rounded-lg border border-input bg-background px-2.5 py-2 text-sm"
                    value={relevanceNote} onChange={(event) => setRelevanceNote(event.target.value)} maxLength={1000}
                    placeholder={t("targets.groupNotePlaceholder")} />
                </label>
              )}
            </div>
            {kind === "page" && availableIdentities.length === 0 && (
              <p className="text-sm text-muted-foreground">{t("targets.addPageIdentityFirst")}</p>
            )}
            <Button type="submit" disabled={!canSave}>{saving ? t("targets.saving") : t("targets.saveTarget")}</Button>
          </form>

          <section aria-labelledby="target-list-heading" className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 id="target-list-heading" className="text-base font-semibold">{t("targets.allowlist")}</h2>
              <Badge variant="secondary">{t("targets.count", {
                count: targets.length,
                formattedCount: formatNumber(targets.length, locale),
              })}</Badge>
            </div>
            {targets.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">
                {t("targets.empty")}
              </p>
            ) : (
              <div className="grid gap-4">
                {targets.map((target) => (
                  <TargetCard key={target.mappingId} target={target} onConfirmLink={confirmLink}
                    onConfirmPageUrl={attestExistingPageUrl} onSaveReview={saveReview} onSaveMembership={saveMembership} />
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}

function TargetCard({
  target,
  onConfirmLink,
  onConfirmPageUrl,
  onSaveReview,
  onSaveMembership,
}: {
  target: FacebookTarget;
  onConfirmLink: (target: FacebookTarget) => Promise<void>;
  onConfirmPageUrl: (target: FacebookTarget) => Promise<void>;
  onSaveReview: (target: FacebookTarget, access: AccessState, posting: PostingPermission) => Promise<void>;
  onSaveMembership: (target: FacebookTarget, state: MembershipCheckState, note: string) => Promise<void>;
}) {
  const { t, i18n } = useTranslation("social");
  const locale = uiLocaleFromLanguage(i18n.language);
  const [accessState, setAccessState] = useState<AccessState>(target.accessState);
  const [postingPermission, setPostingPermission] = useState<PostingPermission>(target.postingPermission);
  const [membershipState, setMembershipState] = useState<MembershipCheckState | "">(
    target.membershipState === "pending" ? "" : target.membershipState ?? "",
  );
  const [note, setNote] = useState(target.relevanceNote ?? "");
  const [confirmedReview, setConfirmedReview] = useState(false);
  const [confirmedMembership, setConfirmedMembership] = useState(false);
  const [confirmedPageUrl, setConfirmedPageUrl] = useState(false);

  useEffect(() => {
    setAccessState(target.accessState);
    setPostingPermission(target.postingPermission);
    setConfirmedReview(false);
  }, [target.accessState, target.postingPermission, target.reviewedAt]);

  useEffect(() => {
    setMembershipState(target.membershipState === "pending" ? "" : target.membershipState ?? "");
    setNote(target.relevanceNote ?? "");
    setConfirmedMembership(false);
  }, [target.membershipState, target.membershipCheckedAt, target.relevanceNote]);

  const targetLabel = t("targets.accessibleTarget", {
    identity: target.identityName,
    url: target.canonicalUrl,
  });
  const accessLabel = t(`targets.state.${target.accessState}`);
  const postingLabel = t(`targets.state.${target.postingPermission === "denied" ? "postingDenied" : target.postingPermission}`);
  const membershipLabel = t(`targets.state.${target.membershipState === "joined" ? "joinedConfirmed" : target.membershipState === "not_member" ? "notMemberConfirmed" : "pending"}`);

  return (
    <article className="space-y-4 rounded-xl border border-border bg-card p-4" aria-labelledby={`target-title-${target.mappingId}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 id={`target-title-${target.mappingId}`} className="font-semibold">
            {target.identityName} · Facebook {target.kind === "page" ? t("targets.page") : t("targets.group")}<span className="sr-only"> · {target.canonicalUrl}</span>
          </h3>
          <p className="break-all font-mono text-xs text-muted-foreground">{target.canonicalUrl}</p>
          {target.externalId && <p className="text-xs text-muted-foreground">{t("targets.targetId")}: {target.externalId}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant={target.readReady ? "secondary" : "outline"}>{target.readReady ? t("targets.readReady") : t("targets.notReadReady")}</Badge>
          <Badge variant={target.postingReady ? "secondary" : "outline"}>{target.postingReady ? t("targets.postingReady") : t("targets.notPostingReady")}</Badge>
        </div>
      </div>

      <p className="rounded-lg bg-muted/50 p-3 text-xs leading-5 text-muted-foreground">
        {t("targets.readinessDisclosure")}
      </p>

      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <p>{t("targets.access")}: <strong>{accessLabel}</strong></p>
        <p>{t("targets.postingPermission")}: <strong>{postingLabel}</strong></p>
        {target.kind === "group" && <p>{t("targets.membership")}: <strong>{membershipLabel}</strong></p>}
        {target.reviewedAt && <p className="text-muted-foreground">{t("targets.reviewed", { date: formatDateTime(target.reviewedAt, locale) })}</p>}
        {target.pageUrlConfirmedAt && <p className="text-muted-foreground">{t("targets.pageUrlMatched", { date: formatDateTime(target.pageUrlConfirmedAt, locale) })}</p>}
        {target.membershipCheckedAt && <p className="text-muted-foreground">{t("targets.membershipChecked", { date: formatDateTime(target.membershipCheckedAt, locale) })}</p>}
        {target.relevanceNote && <p className="sm:col-span-2">{t("targets.relevance")}: {target.relevanceNote}</p>}
      </div>

      {!target.linkPermissionConfirmedAt && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
          <p className="flex-1 text-sm">{t("targets.linkNotConfirmed")}</p>
          <Button type="button" variant="outline" aria-label={t("targets.confirmLinkFor", { url: target.canonicalUrl })}
            onClick={() => void onConfirmLink(target)}>{t("targets.confirmLink")}</Button>
        </div>
      )}

      {target.kind === "page" && !target.pageUrlConfirmedAt && (
        <div className="space-y-3 rounded-lg border border-border p-3">
          <p className="text-sm">{t("targets.pageUrlNotMatched")}</p>
          <label className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
            <input type="checkbox" checked={confirmedPageUrl} onChange={(event) => setConfirmedPageUrl(event.target.checked)} />
            <span>{t("targets.manuallyConfirmedUrl", { url: target.canonicalUrl, id: target.identityExternalId })}</span>
          </label>
          <Button type="button" variant="outline" disabled={!confirmedPageUrl}
            aria-label={t("targets.confirmPageUrlFor", { url: target.canonicalUrl })}
            onClick={() => void onConfirmPageUrl(target)}>{t("targets.confirmPageUrlButton")}</Button>
        </div>
      )}

      <div className="grid gap-4 border-t border-border pt-4 md:grid-cols-2">
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">{t("targets.manualReview")}</legend>
          <label className="grid gap-1 text-sm">
            {t("targets.accessStatus")}
            <select aria-label={t("targets.accessStatusFor", { target: targetLabel })} className="h-9 rounded-lg border border-input bg-background px-2.5"
              value={accessState} onChange={(event) => {
                setAccessState(event.target.value as AccessState);
                setConfirmedReview(false);
              }}>
              <option value="unverified">{t("targets.state.unverified")}</option>
              <option value="public">{t("targets.state.public")}</option>
              <option value="authorized">{t("targets.state.authorized")}</option>
              <option value="denied">{t("targets.state.denied")}</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            {t("targets.postingPermissionLabel")}
            <select aria-label={t("targets.postingPermissionFor", { target: targetLabel })} className="h-9 rounded-lg border border-input bg-background px-2.5"
              value={postingPermission} onChange={(event) => {
                setPostingPermission(event.target.value as PostingPermission);
                setConfirmedReview(false);
              }}>
              <option value="unknown">{t("targets.state.unknown")}</option>
              <option value="allowed">{t("targets.state.allowed")}</option>
              <option value="restricted">{t("targets.state.restricted")}</option>
              <option value="denied">{t("targets.state.postingDenied")}</option>
            </select>
          </label>
          <label className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
            <input type="checkbox" checked={confirmedReview} onChange={(event) => setConfirmedReview(event.target.checked)} />
            <span>{t("targets.manualReviewConfirm", { url: target.canonicalUrl })}</span>
          </label>
          <Button type="button" variant="outline" disabled={!confirmedReview}
            aria-label={t("targets.saveReviewFor", { url: target.canonicalUrl })}
            onClick={() => void onSaveReview(target, accessState, postingPermission)}>{t("targets.saveReview")}</Button>
        </fieldset>

        {target.kind === "group" && (
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">{t("targets.membershipCheck")}</legend>
            <label className="grid gap-1 text-sm">
              {t("targets.membershipStatus")}
              <select aria-label={t("targets.membershipStatusFor", { target: targetLabel })} className="h-9 rounded-lg border border-input bg-background px-2.5"
                value={membershipState} onChange={(event) => {
                  setMembershipState(event.target.value as MembershipCheckState | "");
                  setConfirmedMembership(false);
                }}>
                <option value="" disabled>{t("targets.selectResult")}</option>
                <option value="joined">{t("targets.joined")}</option>
                <option value="not_member">{t("targets.notMember")}</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              {t("targets.groupNote")}
              <textarea className="min-h-16 rounded-lg border border-input bg-background px-2.5 py-2 text-sm"
                value={note} onChange={(event) => {
                  setNote(event.target.value);
                  setConfirmedMembership(false);
                }} maxLength={1000} />
            </label>
            <label className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
              <input type="checkbox" checked={confirmedMembership} onChange={(event) => setConfirmedMembership(event.target.checked)} />
              <span>{t("targets.membershipConfirm", { url: target.canonicalUrl })}</span>
            </label>
            <Button type="button" variant="outline" disabled={!confirmedMembership || !membershipState}
              aria-label={t("targets.saveMembershipFor", { url: target.canonicalUrl })}
              onClick={() => {
                if (!membershipState) return;
                void onSaveMembership(target, membershipState, note);
              }}>{t("targets.saveMembership")}</Button>
          </fieldset>
        )}
      </div>

      {target.kind === "page" && target.pageUrlConfirmedAt && target.readReady
        && target.externalId === target.identityExternalId && (
        <FacebookReaderPanel
          mappingId={target.mappingId}
          pageId={target.identityExternalId}
          canonicalUrl={target.canonicalUrl}
        />
      )}
    </article>
  );
}
