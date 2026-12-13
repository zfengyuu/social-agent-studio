import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

type SocialIdentity = {
  id: string;
  accountId: string;
  platform: string;
  kind: "personal" | "page";
  externalId: string;
  displayName: string;
};

type SocialAccount = {
  id: string;
  profileId: string;
  platform: string;
  externalId: string;
  health: "needs_human" | "verified" | "expired";
  verifiedAt: string | null;
  checkedAt: string | null;
};

type IdentityTarget = {
  id: string;
  identityId: string;
  targetId: string;
  platform: string;
  kind: "page" | "group" | "profile" | "channel" | "other";
  canonicalUrl: string;
  externalId: string | null;
  permissionState: "needs_confirmation" | "user_confirmed";
  permissionSource: "user_confirmation" | null;
  permissionConfirmedAt: string | null;
};

type ActionKind = "publish_post" | "reply_comment";
type ApprovalState = "pending" | "approved" | "rejected" | "consumed";

type ActionApproval = {
  id: string;
  identityId: string;
  targetId: string;
  actorName: string;
  actorExternalId: string;
  platform: string;
  targetUrl: string;
  action: ActionKind;
  payloadVersion: number;
  payloadJson: string;
  payloadHash: string;
  state: ApprovalState;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  consumedAt: string | null;
};

type ReadyIdentityTarget = {
  identity: SocialIdentity;
  account: SocialAccount;
  link: IdentityTarget;
};

const EXPIRY_OPTIONS = [
  { value: 900, label: "15 minutes" },
  { value: 3600, label: "1 hour" },
  { value: 86400, label: "24 hours" },
] as const;

const ACTION_OPTIONS: { value: ActionKind; label: string }[] = [
  { value: "publish_post", label: "Publish post" },
  { value: "reply_comment", label: "Reply to comment" },
];

const PUBLISH_POST_EXAMPLE = '{"text":"Your reviewed post text"}';
const REPLY_COMMENT_EXAMPLE = '{"text":"Your reviewed reply","parent_comment_id":"comment-123"}';

function errorMessage(error: unknown): string {
  return appErrorMessage(error, "Action approvals are unavailable.");
}

function actionLabel(action: ActionKind): string {
  return action === "publish_post" ? "Publish post" : "Reply to comment";
}

function stateLabel(approval: ActionApproval, now = Date.now()): string {
  if ((approval.state === "pending" || approval.state === "approved")
    && Date.parse(approval.expiresAt) <= now) {
    return "Expired";
  }
  switch (approval.state) {
    case "pending": return "Pending review";
    case "approved": return "Approved · not executed";
    case "rejected": return "Rejected · not executed";
    case "consumed": return "Consumed · not executed";
    default: return approval.state;
  }
}

function parsePayload(
  action: ActionKind,
  text: string,
): { payload: Record<string, unknown> } | { error: "json" | "shape" } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { error: "json" };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "shape" };
  const payload = value as Record<string, unknown>;
  const keys = Object.keys(payload).sort();
  if (action === "publish_post") {
    const allowed = payload.media_asset_id === undefined
      ? ["text"]
      : ["media_asset_id", "text"];
    if (JSON.stringify(keys) !== JSON.stringify(allowed)) return { error: "shape" };
    if (typeof payload.text !== "string" || !payload.text.trim() || Array.from(payload.text).length > 20_000)
      return { error: "shape" };
    if (payload.media_asset_id !== undefined
      && (typeof payload.media_asset_id !== "string"
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(payload.media_asset_id)))
      return { error: "shape" };
    return { payload };
  }
  if (JSON.stringify(keys) !== JSON.stringify(["parent_comment_id", "text"])) return { error: "shape" };
  if (typeof payload.text !== "string" || !payload.text.trim() || Array.from(payload.text).length > 10_000)
    return { error: "shape" };
  if (typeof payload.parent_comment_id !== "string"
    || !payload.parent_comment_id.trim()
    || Array.from(payload.parent_comment_id).length > 160)
    return { error: "shape" };
  return { payload };
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

export default function ActionApprovalsPage() {
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [identities, setIdentities] = useState<SocialIdentity[]>([]);
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [links, setLinks] = useState<IdentityTarget[]>([]);
  const [approvals, setApprovals] = useState<ActionApproval[]>([]);
  const [selectedLinkId, setSelectedLinkId] = useState("");
  const [action, setAction] = useState<ActionKind>("publish_post");
  const [payloadText, setPayloadText] = useState(PUBLISH_POST_EXAMPLE);
  const [expirySeconds, setExpirySeconds] = useState(900);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const selectedWorkspace = await invoke<WorkspaceSummary | null>("get_selected_workspace");
        if (!active) return;
        setWorkspace(selectedWorkspace);
        if (!selectedWorkspace) {
          setProfiles([]);
          setIdentities([]);
          setAccounts([]);
          setLinks([]);
          setApprovals([]);
          setSelectedLinkId("");
          return;
        }
        const [activeProfiles, nextIdentities, nextAccounts, nextLinks, nextApprovals] = await Promise.all([
          invoke<ProfileSummary[]>("list_profiles", { archived: false }),
          invoke<SocialIdentity[]>("list_social_identities"),
          invoke<SocialAccount[]>("list_social_accounts"),
          invoke<IdentityTarget[]>("list_identity_targets"),
          invoke<ActionApproval[]>("list_action_approvals", { workspaceId: selectedWorkspace.id }),
        ]);
        if (!active) return;
        const currentProfiles = activeProfiles.filter((profile) => profile.status === "active");
        setProfiles(currentProfiles);
        setIdentities(nextIdentities);
        setAccounts(nextAccounts);
        setLinks(nextLinks);
        setApprovals(nextApprovals);
        const readyLinkIds = readyIdentityTargets(nextIdentities, nextAccounts, nextLinks, currentProfiles)
          .map(({ link }) => link.id);
        setSelectedLinkId((current) => readyLinkIds.includes(current) ? current : readyLinkIds[0] ?? "");
      } catch (loadError) {
        if (!active) return;
        setError(errorMessage(loadError));
        setProfiles([]);
        setIdentities([]);
        setAccounts([]);
        setLinks([]);
        setApprovals([]);
        setSelectedLinkId("");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [reloadKey]);

  const readyLinks = useMemo(
    () => readyIdentityTargets(identities, accounts, links, profiles),
    [identities, accounts, links, profiles],
  );
  const selectedLink = readyLinks.find(({ link }) => link.id === selectedLinkId) ?? readyLinks[0];

  async function createRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workspace || !selectedLink) {
      setActionError("Choose a verified identity and confirmed target first.");
      return;
    }
    const parsed = parsePayload(action, payloadText);
    if ("error" in parsed) {
      setActionError(parsed.error === "json"
        ? "Enter a valid JSON object for this action."
        : "The payload fields do not match the selected action.");
      return;
    }
    const payload = parsed.payload;
    if (!payload) {
      setActionError("The payload fields do not match the selected action.");
      return;
    }
    setSaving(true);
    setActionError(null);
    setNotice(null);
    try {
      const created = await invoke<ActionApproval>("create_action_approval", {
        identityId: selectedLink.identity.id,
        targetId: selectedLink.link.targetId,
        action,
        payload,
        expiresInSeconds: expirySeconds,
      });
      setApprovals((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      setNotice("Approval request created. Nothing was sent.");
      setPayloadText(action === "publish_post" ? PUBLISH_POST_EXAMPLE : REPLY_COMMENT_EXAMPLE);
    } catch (createError) {
      setActionError(appErrorMessage(createError, "The approval request could not be created."));
    } finally {
      setSaving(false);
    }
  }

  async function decide(approval: ActionApproval, decision: "approve" | "reject") {
    if (busyApprovalId || approval.state !== "pending" || Date.parse(approval.expiresAt) <= Date.now()) return;
    setBusyApprovalId(approval.id);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await invoke<ActionApproval>(
        decision === "approve" ? "approve_action_approval" : "reject_action_approval",
        { approvalId: approval.id },
      );
      setApprovals((current) => current.map((item) => item.id === approval.id ? updated : item));
      setNotice(decision === "approve" ? "Approved · not executed" : "Rejected · not executed");
    } catch (decisionError) {
      setActionError(appErrorMessage(decisionError, "The approval decision could not be saved."));
    } finally {
      setBusyApprovalId(null);
    }
  }

  if (loading) return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6" aria-busy="true">
      <p role="status" className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">Loading action approvals…</p>
    </main>
  );

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:gap-5 lg:p-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Action approvals</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Review one exact actor, target, action, payload and expiry. An approval records local permission for that payload only; it does not send, publish or reply.
        </p>
      </header>

      <Alert className="rounded-xl text-sm">
        Approving a request never executes an action. No social write or browser action is available on this page.
      </Alert>

      {error ? (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-destructive">{error}</p>
          <Button type="button" variant="outline" onClick={() => setReloadKey((value) => value + 1)}>
            Retry loading approvals
          </Button>
        </div>
      ) : null}
      {actionError ? <p role="alert" className="text-sm text-destructive">{actionError}</p> : null}
      {notice ? <p role="status" className="text-sm text-muted-foreground">{notice}</p> : null}

      <section aria-labelledby="new-approval-heading" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="space-y-1">
          <h2 id="new-approval-heading" className="text-base font-semibold">Request an approval</h2>
          <p className="text-sm text-muted-foreground">
            Only an active profile's verified account and confirmed identity-target link can be selected.
          </p>
        </div>
        {readyLinks.length === 0 ? (
          <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
            No ready actor and target link. Verify the account and confirm the local identity-target relationship in Profiles first.
          </p>
        ) : (
          <form aria-label="Request action approval" className="space-y-4" onSubmit={(event) => void createRequest(event)}>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Acting identity" htmlFor="approval-identity-target">
                <select
                  id="approval-identity-target"
                  className={selectClassName}
                  value={selectedLinkId}
                  onChange={(event) => setSelectedLinkId(event.target.value)}
                  disabled={saving}
                >
                  {readyLinks.map(({ identity: actor, link }) => (
                    <option key={link.id} value={link.id}>
                      {actor.displayName} · {actor.externalId}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Target" htmlFor="approval-target">
                <select id="approval-target" className={selectClassName} value={selectedLink?.link.id ?? ""} disabled>
                  {selectedLink ? <option value={selectedLink.link.id}>{selectedLink.link.canonicalUrl}</option> : null}
                </select>
              </Field>
              <Field label="Action" htmlFor="approval-action">
                <select
                  id="approval-action"
                  className={selectClassName}
                  value={action}
                  onChange={(event) => {
                    const nextAction = event.target.value as ActionKind;
                    setAction(nextAction);
                    setPayloadText(nextAction === "publish_post" ? PUBLISH_POST_EXAMPLE : REPLY_COMMENT_EXAMPLE);
                    setActionError(null);
                  }}
                  disabled={saving}
                >
                  {ACTION_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </Field>
              <Field label="Expires after" htmlFor="approval-expiry">
                <select
                  id="approval-expiry"
                  className={selectClassName}
                  value={expirySeconds}
                  onChange={(event) => setExpirySeconds(Number(event.target.value))}
                  disabled={saving}
                >
                  {EXPIRY_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Exact payload JSON" htmlFor="approval-payload">
              <textarea
                id="approval-payload"
                className="min-h-32 w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
                value={payloadText}
                onChange={(event) => setPayloadText(event.target.value)}
                disabled={saving}
                spellCheck={false}
                aria-describedby="approval-payload-help"
              />
              <p id="approval-payload-help" className="text-xs leading-5 text-muted-foreground">
                {action === "publish_post"
                  ? 'Version 1 accepts {"text":"…"} and optional UUID "media_asset_id".'
                  : 'Version 1 accepts {"text":"…","parent_comment_id":"…"}.'}
              </p>
            </Field>
            <Button type="submit" disabled={saving || !workspace || !selectedLink}>
              {saving ? "Creating request…" : "Create approval request"}
            </Button>
          </form>
        )}
      </section>

      <section aria-labelledby="approval-inbox-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="approval-inbox-heading" className="text-lg font-semibold">Requests</h2>
            <p className="text-sm text-muted-foreground">{workspace ? workspace.name : "No workspace selected"}</p>
          </div>
          <Button type="button" variant="outline" onClick={() => setReloadKey((value) => value + 1)}>
            Refresh
          </Button>
        </div>
        {approvals.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No approval requests yet.</EmptyTitle>
              <EmptyDescription>New exact-scope requests will appear here for review.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="space-y-3">
            {approvals.map((item) => (
              <ApprovalCard
                key={item.id}
                approval={item}
                busy={busyApprovalId === item.id}
                onDecision={(decision) => void decide(item, decision)}
              />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}

function readyIdentityTargets(
  identities: SocialIdentity[],
  accounts: SocialAccount[],
  links: IdentityTarget[],
  profiles: ProfileSummary[],
): ReadyIdentityTarget[] {
  const accountsById = new Map(accounts.map((account) => [account.id, account]));
  const activeProfileIds = new Set(profiles.filter((profile) => profile.status === "active").map((profile) => profile.id));
  const identitiesById = new Map(identities.map((identity) => [identity.id, identity]));
  return links.flatMap((link) => {
    if (link.permissionState !== "user_confirmed") return [];
    const identity = identitiesById.get(link.identityId);
    const account = identity ? accountsById.get(identity.accountId) : undefined;
    if (!identity || !account || account.health !== "verified" || !account.verifiedAt
      || !activeProfileIds.has(account.profileId) || identity.platform !== link.platform
      || account.platform !== link.platform) return [];
    return [{ identity, account, link }];
  });
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">{label}</label>
      {children}
    </div>
  );
}

const selectClassName = "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50";

function ApprovalCard({
  approval,
  busy,
  onDecision,
}: {
  approval: ActionApproval;
  busy: boolean;
  onDecision: (decision: "approve" | "reject") => void;
}) {
  const expired = (approval.state === "pending" || approval.state === "approved")
    && Date.parse(approval.expiresAt) <= Date.now();
  const canDecide = approval.state === "pending" && !expired;
  return (
    <article aria-label={`${actionLabel(approval.action)} approval ${approval.id}`} className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-base font-semibold">{actionLabel(approval.action)}</h3>
          <p className="text-sm text-muted-foreground">
            {approval.actorName} · {approval.actorExternalId} · {approval.platform}
          </p>
        </div>
        <Badge variant={approval.state === "rejected" ? "destructive" : "outline"}>
          {stateLabel(approval)}
        </Badge>
      </div>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[9rem_1fr]">
        <dt className="font-medium text-muted-foreground">Target</dt>
        <dd className="break-all">{approval.targetUrl}</dd>
        <dt className="font-medium text-muted-foreground">Payload version</dt>
        <dd>{approval.payloadVersion}</dd>
        <dt className="font-medium text-muted-foreground">Exact payload</dt>
        <dd><pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 font-mono text-xs">{approval.payloadJson}</pre></dd>
        <dt className="font-medium text-muted-foreground">Payload SHA-256</dt>
        <dd className="break-all font-mono text-xs">{approval.payloadHash}</dd>
        <dt className="font-medium text-muted-foreground">Expires</dt>
        <dd>{formatDate(approval.expiresAt)}</dd>
      </dl>
      {canDecide ? (
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <Button type="button" disabled={busy} onClick={() => onDecision("approve")}>
            {busy ? "Saving…" : "Approve exact action"}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onDecision("reject")}>
            Reject request
          </Button>
        </div>
      ) : null}
      <p className="text-xs leading-5 text-muted-foreground">
        This record authorizes only the displayed actor, target, action and payload. It does not execute or retry anything.
      </p>
    </article>
  );
}
