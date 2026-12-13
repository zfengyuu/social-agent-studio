import { useEffect, useMemo, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { appErrorMessage } from "@/lib/app-errors";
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

const accessLabels: Record<AccessState, string> = {
  unverified: "Unverified",
  public: "Public access",
  authorized: "Manually marked authorized",
  denied: "Access denied",
};
const postingLabels: Record<PostingPermission, string> = {
  unknown: "Unknown posting permission",
  allowed: "Manually marked allowed",
  restricted: "Restricted",
  denied: "Posting denied",
};
const membershipLabels: Record<MembershipState, string> = {
  pending: "Pending membership",
  joined: "Joined (user-confirmed)",
  not_member: "Not a member (user-confirmed)",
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

function formatTimestamp(value: string | null) {
  if (!value) return "";
  return new Date(value).toLocaleString();
}

export default function TargetsPage() {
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
        setError(appErrorMessage(loadError, "The selected workspace could not be loaded."));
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
        if (active) setError(appErrorMessage(loadError, "Facebook targets could not be loaded."));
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
      setNotice("Saved locally. The URL was not opened and Facebook was not contacted.");
    } catch (saveError: unknown) {
      setError(appErrorMessage(saveError, "The Facebook target could not be saved."));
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
      setNotice("Identity-target allowlist confirmed locally. This does not verify access with Meta.");
    } catch (confirmError: unknown) {
      setError(appErrorMessage(confirmError, "The identity-target confirmation could not be saved."));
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
      setNotice("Saved a user-confirmed manual review. Facebook did not verify this status.");
    } catch (reviewError: unknown) {
      setError(appErrorMessage(reviewError, "The manual review could not be saved."));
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
      setNotice("Saved a user-confirmed Page URL match. Facebook did not verify this URL.");
    } catch (confirmError: unknown) {
      setError(appErrorMessage(confirmError, "The Page URL confirmation could not be saved."));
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
      setNotice("Saved a user-confirmed membership check. Facebook did not verify this status.");
    } catch (membershipError: unknown) {
      setError(appErrorMessage(membershipError, "The group membership check could not be saved."));
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:gap-5 lg:p-6">
      <header className="space-y-2">
        <Badge variant="outline" className="w-fit">F04-01 · local registry</Badge>
        <h1 className="text-2xl font-semibold tracking-tight">Facebook targets</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Keep authorized Pages and groups in this workspace. Access, posting permission, and membership are manual records; none are verified by Meta. Saved URLs are never opened here.
        </p>
      </header>

      {error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">{notice}</p>}

      {loading ? (
        <p role="status">Loading Facebook targets…</p>
      ) : !workspaceId ? (
        <p className="rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
          Select a workspace before managing Facebook targets.
        </p>
      ) : (
        <>
          <form onSubmit={saveTarget} className="space-y-4 rounded-xl border border-border bg-card p-4">
            <div>
              <h2 className="text-sm font-semibold">Add a Page or group</h2>
              <p className="mt-1 text-sm text-muted-foreground">The URL is stored locally. This form does not contact Facebook.</p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="grid gap-1.5 text-sm">
                Facebook identity
                <select className="h-9 rounded-lg border border-input bg-background px-2.5" value={identityId}
                  onChange={(event) => {
                    setIdentityId(event.target.value);
                    setConfirmPageUrl(false);
                    setTargetExternalId("");
                  }} disabled={availableIdentities.length === 0}>
                  <option value="">Choose a Facebook identity</option>
                  {availableIdentities.map((identity) => (
                    <option key={identity.id} value={identity.id}>{identity.displayName} · {identity.kind}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-sm">
                Target type
                <select className="h-9 rounded-lg border border-input bg-background px-2.5" value={kind}
                  onChange={(event) => {
                    setKind(event.target.value as TargetKind);
                    setTargetExternalId("");
                    setConfirmPageUrl(false);
                  }}>
                  <option value="page">Page</option>
                  <option value="group">Group</option>
                </select>
              </label>
              <label className="grid gap-1.5 text-sm md:col-span-2">
                Facebook URL
                <Input type="url" value={targetUrl} onChange={(event) => {
                  setTargetUrl(event.target.value);
                  if (kind === "page") setConfirmPageUrl(false);
                }}
                  placeholder="https://www.facebook.com/..." required aria-invalid={targetUrl.length > 0 && !validUrl} />
                {targetUrl.length > 0 && !validUrl && <span className="text-xs text-destructive">Use an HTTPS facebook.com URL. It will not be opened.</span>}
              </label>
              {kind === "page" && selectedIdentity?.kind === "page" && (
                <>
                  <label className="grid gap-1.5 text-sm md:col-span-2">
                    Page target ID
                    <Input value={targetExternalId} onChange={(event) => {
                      setTargetExternalId(event.target.value);
                      setConfirmPageUrl(false);
                    }}
                      placeholder="Enter the Page ID shown in Facebook" aria-label="Page target ID" required />
                    <span className="text-xs text-muted-foreground">
                      It must exactly match the selected Page identity ID: <code>{selectedIdentity.externalId}</code>.
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-xs leading-5 text-muted-foreground md:col-span-2">
                    <input type="checkbox" checked={confirmPageUrl} onChange={(event) => setConfirmPageUrl(event.target.checked)} />
                    <span>I manually confirmed this URL belongs to that Page ID. This app cannot verify the URL with Meta.</span>
                  </label>
                </>
              )}
              {kind === "group" && (
                <label className="grid gap-1.5 text-sm md:col-span-2">
                  Group relevance note
                  <textarea className="min-h-20 rounded-lg border border-input bg-background px-2.5 py-2 text-sm"
                    value={relevanceNote} onChange={(event) => setRelevanceNote(event.target.value)} maxLength={1000}
                    placeholder="Why this group may be relevant to the workspace" />
                </label>
              )}
            </div>
            {kind === "page" && availableIdentities.length === 0 && (
              <p className="text-sm text-muted-foreground">Add a Facebook Page identity under a profile before adding a Page target.</p>
            )}
            <Button type="submit" disabled={!canSave}>{saving ? "Saving…" : "Save target"}</Button>
          </form>

          <section aria-labelledby="target-list-heading" className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 id="target-list-heading" className="text-base font-semibold">Workspace allowlist</h2>
              <Badge variant="secondary">{targets.length} {targets.length === 1 ? "target" : "targets"}</Badge>
            </div>
            {targets.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">
                No Facebook Pages or groups are in this workspace yet.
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

  const targetLabel = `${target.identityName} at ${target.canonicalUrl}`;

  return (
    <article className="space-y-4 rounded-xl border border-border bg-card p-4" aria-labelledby={`target-title-${target.mappingId}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 id={`target-title-${target.mappingId}`} className="font-semibold">
            {target.identityName} · Facebook {target.kind}<span className="sr-only"> · {target.canonicalUrl}</span>
          </h3>
          <p className="break-all font-mono text-xs text-muted-foreground">{target.canonicalUrl}</p>
          {target.externalId && <p className="text-xs text-muted-foreground">Target ID: {target.externalId}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant={target.readReady ? "secondary" : "outline"}>{target.readReady ? "Read checklist ready" : "Not ready for reading"}</Badge>
          <Badge variant={target.postingReady ? "secondary" : "outline"}>{target.postingReady ? "Posting checklist ready" : "Not ready for posting"}</Badge>
        </div>
      </div>

      <p className="rounded-lg bg-muted/50 p-3 text-xs leading-5 text-muted-foreground">
        Readiness is a local checklist only. It does not check Facebook or perform a social action.
      </p>

      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <p>Access: <strong>{accessLabels[target.accessState]}</strong></p>
        <p>Posting permission: <strong>{postingLabels[target.postingPermission]}</strong></p>
        {target.kind === "group" && <p>Membership: <strong>{membershipLabels[target.membershipState ?? "pending"]}</strong></p>}
        {target.reviewedAt && <p className="text-muted-foreground">User-confirmed manually · reviewed {formatTimestamp(target.reviewedAt)}</p>}
          {target.pageUrlConfirmedAt && <p className="text-muted-foreground">Page URL manually matched · confirmed {formatTimestamp(target.pageUrlConfirmedAt)}</p>}
        {target.membershipCheckedAt && <p className="text-muted-foreground">Membership checked {formatTimestamp(target.membershipCheckedAt)}</p>}
        {target.relevanceNote && <p className="sm:col-span-2">Relevance: {target.relevanceNote}</p>}
      </div>

      {!target.linkPermissionConfirmedAt && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3">
          <p className="flex-1 text-sm">Identity-target link is not in the confirmed local allowlist.</p>
          <Button type="button" variant="outline" aria-label={`Confirm identity-target link for ${target.canonicalUrl}`}
            onClick={() => void onConfirmLink(target)}>Confirm identity-target link</Button>
        </div>
      )}

      {target.kind === "page" && !target.pageUrlConfirmedAt && (
        <div className="space-y-3 rounded-lg border border-border p-3">
          <p className="text-sm">This saved Page URL has not been matched to the selected Page identity yet.</p>
          <label className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
            <input type="checkbox" checked={confirmedPageUrl} onChange={(event) => setConfirmedPageUrl(event.target.checked)} />
            <span>I manually confirmed that {target.canonicalUrl} belongs to Page ID {target.identityExternalId}. This app cannot verify the URL with Meta.</span>
          </label>
          <Button type="button" variant="outline" disabled={!confirmedPageUrl}
            aria-label={`Confirm Page URL for ${target.canonicalUrl}`}
            onClick={() => void onConfirmPageUrl(target)}>Confirm Page URL</Button>
        </div>
      )}

      <div className="grid gap-4 border-t border-border pt-4 md:grid-cols-2">
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Manual access and posting review</legend>
          <label className="grid gap-1 text-sm">
            Access status
            <select aria-label={`Access status for ${targetLabel}`} className="h-9 rounded-lg border border-input bg-background px-2.5"
              value={accessState} onChange={(event) => {
                setAccessState(event.target.value as AccessState);
                setConfirmedReview(false);
              }}>
              <option value="unverified">Unverified</option>
              <option value="public">Public access</option>
              <option value="authorized">Authorized access</option>
              <option value="denied">Access denied</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            Posting permission
            <select aria-label={`Posting permission for ${targetLabel}`} className="h-9 rounded-lg border border-input bg-background px-2.5"
              value={postingPermission} onChange={(event) => {
                setPostingPermission(event.target.value as PostingPermission);
                setConfirmedReview(false);
              }}>
              <option value="unknown">Unknown</option>
              <option value="allowed">Allowed</option>
              <option value="restricted">Restricted</option>
              <option value="denied">Denied</option>
            </select>
          </label>
          <label className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
            <input type="checkbox" checked={confirmedReview} onChange={(event) => setConfirmedReview(event.target.checked)} />
            <span>I checked access and posting permissions manually in Facebook for {target.canonicalUrl}</span>
          </label>
          <Button type="button" variant="outline" disabled={!confirmedReview}
            aria-label={`Save manual review for ${target.canonicalUrl}`}
            onClick={() => void onSaveReview(target, accessState, postingPermission)}>Save manual review</Button>
        </fieldset>

        {target.kind === "group" && (
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Group membership check</legend>
            <label className="grid gap-1 text-sm">
              Membership status
              <select aria-label={`Membership status for ${targetLabel}`} className="h-9 rounded-lg border border-input bg-background px-2.5"
                value={membershipState} onChange={(event) => {
                  setMembershipState(event.target.value as MembershipCheckState | "");
                  setConfirmedMembership(false);
                }}>
                <option value="" disabled>Select a result</option>
                <option value="joined">Joined</option>
                <option value="not_member">Not a member</option>
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Group relevance note
              <textarea className="min-h-16 rounded-lg border border-input bg-background px-2.5 py-2 text-sm"
                value={note} onChange={(event) => {
                  setNote(event.target.value);
                  setConfirmedMembership(false);
                }} maxLength={1000} />
            </label>
            <label className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
              <input type="checkbox" checked={confirmedMembership} onChange={(event) => setConfirmedMembership(event.target.checked)} />
              <span>I checked group membership manually in Facebook for {target.canonicalUrl}</span>
            </label>
            <Button type="button" variant="outline" disabled={!confirmedMembership || !membershipState}
              aria-label={`Save membership check for ${target.canonicalUrl}`}
              onClick={() => {
                if (!membershipState) return;
                void onSaveMembership(target, membershipState, note);
              }}>Save membership check</Button>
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
