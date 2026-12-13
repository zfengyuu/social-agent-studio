import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { invoke } from "@tauri-apps/api/core";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { appErrorKey } from "@/lib/app-errors";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatDateTime } from "@/lib/locale-format";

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
  { value: 900, key: "expiry15Minutes" },
  { value: 3600, key: "expiry1Hour" },
  { value: 86400, key: "expiry24Hours" },
] as const;

const PUBLISH_POST_EXAMPLE = '{"text":"Your reviewed post text"}';
const REPLY_COMMENT_EXAMPLE = '{"text":"Your reviewed reply","parent_comment_id":"comment-123"}';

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

export default function ActionApprovalsPage() {
  const { t, i18n } = useTranslation("social");
  const { t: errorsT } = useTranslation("errors");
  const locale = uiLocaleFromLanguage(i18n.resolvedLanguage ?? i18n.language);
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
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [actionErrorKey, setActionErrorKey] = useState<string | null>(null);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setErrorKey(null);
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
        setErrorKey(appErrorKey(loadError, "approvalsUnavailable"));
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
      setActionErrorKey("approvals.chooseReadyIdentity");
      return;
    }
    const parsed = parsePayload(action, payloadText);
    if ("error" in parsed) {
      setActionErrorKey(parsed.error === "json"
        ? "approvals.invalidPayloadJson"
        : "approvals.invalidPayloadShape");
      return;
    }
    const payload = parsed.payload;
    if (!payload) {
      setActionErrorKey("approvals.invalidPayloadShape");
      return;
    }
    setSaving(true);
    setActionErrorKey(null);
    setNoticeKey(null);
    try {
      const created = await invoke<ActionApproval>("create_action_approval", {
        identityId: selectedLink.identity.id,
        targetId: selectedLink.link.targetId,
        action,
        payload,
        expiresInSeconds: expirySeconds,
      });
      setApprovals((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      setNoticeKey("approvals.requestCreated");
      setPayloadText(action === "publish_post" ? PUBLISH_POST_EXAMPLE : REPLY_COMMENT_EXAMPLE);
    } catch (createError) {
      setActionErrorKey(appErrorKey(createError, "approvalRequestCreateFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function decide(approval: ActionApproval, decision: "approve" | "reject") {
    if (busyApprovalId || approval.state !== "pending" || Date.parse(approval.expiresAt) <= Date.now()) return;
    setBusyApprovalId(approval.id);
    setActionErrorKey(null);
    setNoticeKey(null);
    try {
      const updated = await invoke<ActionApproval>(
        decision === "approve" ? "approve_action_approval" : "reject_action_approval",
        { approvalId: approval.id },
      );
      setApprovals((current) => current.map((item) => item.id === approval.id ? updated : item));
      setNoticeKey(decision === "approve" ? "approvals.approvedNotExecuted" : "approvals.rejectedNotExecuted");
    } catch (decisionError) {
      setActionErrorKey(appErrorKey(decisionError, "approvalDecisionSaveFailed"));
    } finally {
      setBusyApprovalId(null);
    }
  }

  if (loading) return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6" aria-busy="true">
      <p role="status" className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">{t("approvals.loading")}</p>
    </main>
  );

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:gap-5 lg:p-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t("approvals.title")}</h1>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          {t("approvals.description")}
        </p>
      </header>

      <Alert className="rounded-xl text-sm">
        {t("approvals.notExecutedDisclosure")}
      </Alert>

      {errorKey ? (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-destructive">{errorsT(errorKey)}</p>
          <Button type="button" variant="outline" onClick={() => setReloadKey((value) => value + 1)}>
            {t("approvals.retryLoading")}
          </Button>
        </div>
      ) : null}
      {actionErrorKey ? <p role="alert" className="text-sm text-destructive">{actionErrorKey.startsWith("backend.") ? errorsT(actionErrorKey) : t(actionErrorKey)}</p> : null}
      {noticeKey ? <p role="status" className="text-sm text-muted-foreground">{t(noticeKey)}</p> : null}

      <section aria-labelledby="new-approval-heading" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="space-y-1">
          <h2 id="new-approval-heading" className="text-base font-semibold">{t("approvals.requestTitle")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("approvals.requestDescription")}
          </p>
        </div>
        {readyLinks.length === 0 ? (
          <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
            {t("approvals.noReadyLink")}
          </p>
        ) : (
          <form aria-label={t("approvals.formLabel")} className="space-y-4" onSubmit={(event) => void createRequest(event)}>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label={t("approvals.actingIdentity")} htmlFor="approval-identity-target">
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
              <Field label={t("approvals.target")} htmlFor="approval-target">
                <select id="approval-target" className={selectClassName} value={selectedLink?.link.id ?? ""} disabled>
                  {selectedLink ? <option value={selectedLink.link.id}>{selectedLink.link.canonicalUrl}</option> : null}
                </select>
              </Field>
              <Field label={t("approvals.action")} htmlFor="approval-action">
                <select
                  id="approval-action"
                  className={selectClassName}
                  value={action}
                  onChange={(event) => {
                    const nextAction = event.target.value as ActionKind;
                    setAction(nextAction);
                    setPayloadText(nextAction === "publish_post" ? PUBLISH_POST_EXAMPLE : REPLY_COMMENT_EXAMPLE);
                    setActionErrorKey(null);
                  }}
                  disabled={saving}
                >
                  <option value="publish_post">{t("approvals.actions.publishPost")}</option>
                  <option value="reply_comment">{t("approvals.actions.replyComment")}</option>
                </select>
              </Field>
              <Field label={t("approvals.expiresAfter")} htmlFor="approval-expiry">
                <select
                  id="approval-expiry"
                  className={selectClassName}
                  value={expirySeconds}
                  onChange={(event) => setExpirySeconds(Number(event.target.value))}
                  disabled={saving}
                >
                  {EXPIRY_OPTIONS.map((item) => <option key={item.value} value={item.value}>{t(`approvals.${item.key}`)}</option>)}
                </select>
              </Field>
            </div>
            <Field label={t("approvals.exactPayloadJson")} htmlFor="approval-payload">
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
                  ? t("approvals.postPayloadHelp")
                  : t("approvals.replyPayloadHelp")}
              </p>
            </Field>
            <Button type="submit" disabled={saving || !workspace || !selectedLink}>
              {saving ? t("approvals.creatingRequest") : t("approvals.createRequest")}
            </Button>
          </form>
        )}
      </section>

      <section aria-labelledby="approval-inbox-heading" className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="approval-inbox-heading" className="text-lg font-semibold">{t("approvals.requests")}</h2>
            <p className="text-sm text-muted-foreground">{workspace ? workspace.name : t("approvals.noWorkspace")}</p>
          </div>
          <Button type="button" variant="outline" onClick={() => setReloadKey((value) => value + 1)}>
            {t("approvals.refresh")}
          </Button>
        </div>
        {approvals.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t("approvals.emptyTitle")}</EmptyTitle>
              <EmptyDescription>{t("approvals.emptyDescription")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="space-y-3">
            {approvals.map((item) => (
              <ApprovalCard
                key={item.id}
                approval={item}
                busy={busyApprovalId === item.id}
                locale={locale}
                timeZone={workspace?.timezone}
                t={t}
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
  locale,
  timeZone,
  t,
  onDecision,
}: {
  approval: ActionApproval;
  busy: boolean;
  locale: ReturnType<typeof uiLocaleFromLanguage>;
  timeZone?: string;
  t: TFunction<"social">;
  onDecision: (decision: "approve" | "reject") => void;
}) {
  const expired = (approval.state === "pending" || approval.state === "approved")
    && Date.parse(approval.expiresAt) <= Date.now();
  const canDecide = approval.state === "pending" && !expired;
  return (
    <article aria-label={t("approvals.cardLabel", { action: actionLabel(approval.action, t), id: approval.id })} className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-base font-semibold">{actionLabel(approval.action, t)}</h3>
          <p className="text-sm text-muted-foreground">
            {approval.actorName} · {approval.actorExternalId} · {approval.platform}
          </p>
        </div>
        <Badge variant={approval.state === "rejected" ? "destructive" : "outline"}>
          {stateLabel(approval, t)}
        </Badge>
      </div>
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[9rem_1fr]">
        <dt className="font-medium text-muted-foreground">{t("approvals.target")}</dt>
        <dd className="break-all">{approval.targetUrl}</dd>
        <dt className="font-medium text-muted-foreground">{t("approvals.payloadVersion")}</dt>
        <dd>{approval.payloadVersion}</dd>
        <dt className="font-medium text-muted-foreground">{t("approvals.exactPayload")}</dt>
        <dd><pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 font-mono text-xs">{approval.payloadJson}</pre></dd>
        <dt className="font-medium text-muted-foreground">{t("approvals.payloadSha256")}</dt>
        <dd className="break-all font-mono text-xs">{approval.payloadHash}</dd>
        <dt className="font-medium text-muted-foreground">{t("approvals.expires")}</dt>
        <dd><time dateTime={approval.expiresAt}>{formatDateTime(approval.expiresAt, locale, timeZone)}</time></dd>
      </dl>
      {canDecide ? (
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <Button type="button" disabled={busy} onClick={() => onDecision("approve")}>
            {busy ? t("approvals.saving") : t("approvals.approveExactAction")}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onDecision("reject")}>
            {t("approvals.rejectRequest")}
          </Button>
        </div>
      ) : null}
      <p className="text-xs leading-5 text-muted-foreground">
        {t("approvals.cardDisclosure")}
      </p>
    </article>
  );
}

function actionLabel(action: ActionKind, t: TFunction<"social">): string {
  return t(action === "publish_post" ? "approvals.actions.publishPost" : "approvals.actions.replyComment");
}

function stateLabel(
  approval: ActionApproval,
  t: TFunction<"social">,
  now = Date.now(),
): string {
  if ((approval.state === "pending" || approval.state === "approved")
    && Date.parse(approval.expiresAt) <= now) {
    return t("approvals.states.expired");
  }
  return t(`approvals.states.${approval.state}`);
}
