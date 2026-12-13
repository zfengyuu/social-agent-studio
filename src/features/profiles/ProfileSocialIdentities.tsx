import { useState, type FormEvent } from "react";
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
import { Input } from "@/components/ui/input";
import { appErrorKey } from "@/lib/app-errors";
import type { SocialAccount } from "@/features/profiles/ProfileSocialAccounts";

export type SocialIdentity = {
  id: string;
  accountId: string;
  platform: string;
  kind: "personal" | "page";
  externalId: string;
  displayName: string;
};

export type IdentityTarget = {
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

type PendingRemoval =
  | { kind: "identity"; identity: SocialIdentity }
  | { kind: "target"; target: IdentityTarget }
  | null;

type Props = {
  account: SocialAccount;
  identities: SocialIdentity[];
  targets: IdentityTarget[];
  readOnly: boolean;
  onChange: () => Promise<void>;
};

const TARGET_KINDS: IdentityTarget["kind"][] = [
  "page",
  "group",
  "profile",
  "channel",
  "other",
];

export function ProfileSocialIdentities({
  account,
  identities,
  targets,
  readOnly,
  onChange,
}: Props) {
  const { t } = useTranslation("profiles");
  const { t: errorsT } = useTranslation("errors");
  const [identityOpen, setIdentityOpen] = useState(false);
  const [targetIdentity, setTargetIdentity] = useState<SocialIdentity | null>(
    null,
  );
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval>(null);
  const [identityKind, setIdentityKind] = useState<SocialIdentity["kind"]>(
    "personal",
  );
  const [identityExternalId, setIdentityExternalId] = useState("");
  const [identityName, setIdentityName] = useState("");
  const [targetKind, setTargetKind] = useState<IdentityTarget["kind"]>("page");
  const [targetUrl, setTargetUrl] = useState("");
  const [targetExternalId, setTargetExternalId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accountIdentities = identities.filter(
    (identity) => identity.accountId === account.id,
  );

  function localizedError(errorKey: string) {
    const savedPrefix = "profiles:identities.savedRefreshFailed|";
    if (errorKey.startsWith(savedPrefix)) {
      const itemKey = errorKey.slice(savedPrefix.length);
      return t("identities.savedRefreshFailed", { item: t(itemKey) });
    }
    return errorKey.startsWith("profiles:")
      ? t(errorKey.slice("profiles:".length))
      : errorsT(errorKey);
  }

  async function refreshAfterSave(savedMessage: string) {
    try {
      await onChange();
    } catch {
      setError(`profiles:identities.savedRefreshFailed|${savedMessage}`);
    }
  }

  async function handleCreateIdentity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await invoke("create_social_identity", {
        accountId: account.id,
        kind: identityKind,
        externalId: identityExternalId,
        displayName: identityName,
      });
    } catch (actionError) {
      setError(
        appErrorKey(actionError, "socialIdentitySaveFailed"),
      );
      setBusy(false);
      return;
    }
    setIdentityOpen(false);
    setIdentityExternalId("");
    setIdentityName("");
    await refreshAfterSave("identities.identity");
    setBusy(false);
  }

  async function handleCreateTarget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!targetIdentity || busy) return;
    setBusy(true);
    setError(null);
    try {
      await invoke("create_identity_target", {
        identityId: targetIdentity.id,
        kind: targetKind,
        targetUrl,
        externalId: targetExternalId.trim() || null,
      });
    } catch (actionError) {
      setError(appErrorKey(actionError, "targetUrlSaveFailed"));
      setBusy(false);
      return;
    }
    setTargetIdentity(null);
    setTargetUrl("");
    setTargetExternalId("");
    await refreshAfterSave("identities.target");
    setBusy(false);
  }

  async function handleSetTargetPermission(
    target: IdentityTarget,
    permissionState: IdentityTarget["permissionState"],
  ) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await invoke("set_identity_target_permission", {
        mappingId: target.id,
        permissionState,
      });
    } catch (actionError) {
      setError(
        appErrorKey(actionError, "targetPermissionUpdateFailed"),
      );
      setBusy(false);
      return;
    }
    await refreshAfterSave("identities.confirmAccess");
    setBusy(false);
  }

  async function confirmRemoval() {
    if (!pendingRemoval || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (pendingRemoval.kind === "identity") {
        await invoke("remove_social_identity", {
          identityId: pendingRemoval.identity.id,
        });
      } else {
        await invoke("remove_identity_target", {
          mappingId: pendingRemoval.target.id,
        });
      }
    } catch (actionError) {
      setError(appErrorKey(actionError, "identityDataRemoveFailed"));
      setBusy(false);
      return;
    }
    setPendingRemoval(null);
    try {
      await onChange();
    } catch {
      setError("profiles:identities.removedRefreshFailed");
    }
    setBusy(false);
  }

  return (
    <section
      aria-label={t("identities.forAccount", { id: account.externalId })}
      className="space-y-2 border-t border-border/60 pt-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium">{t("identities.title")}</h4>
        {!readOnly && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setIdentityKind("personal");
              setIdentityExternalId("");
              setIdentityName("");
              setError(null);
              setIdentityOpen(true);
            }}
          >
            {t("identities.addForAccount", { id: account.externalId })}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("identities.description")}
      </p>
      {accountIdentities.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("identities.empty")}</p>
      ) : (
        <ul className="space-y-2">
          {accountIdentities.map((identity) => {
            const identityTargets = targets.filter(
              (target) => target.identityId === identity.id,
            );
            return (
              <li
                key={identity.id}
                aria-label={`${t(`identities.${identity.kind === "page" ? "page" : "personal"}`)} ${identity.displayName}`}
                className="space-y-2 rounded-md bg-muted/30 p-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">
                    {t(`identities.${identity.kind === "page" ? "page" : "personal"}`)}
                  </Badge>
                  <span className="text-sm font-medium">
                    {identity.displayName} · {identity.externalId}
                  </span>
                </div>
                {identityTargets.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t("identities.noTargets")}</p>
                ) : (
                  <ul className="space-y-1">
                    {identityTargets.map((target) => (
                      <li
                        key={target.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <span className="flex flex-wrap items-center gap-2 break-all">
                          <Badge variant="secondary" className="me-2">
                            {t(`identities.targetKind.${target.kind}`)}
                          </Badge>
                          <code>{target.canonicalUrl}</code>
                          <Badge variant={target.permissionState === "user_confirmed" ? "outline" : "secondary"}>
                            {target.permissionState === "user_confirmed"
                              ? t("identities.userConfirmedNotVerified")
                              : t("identities.accessNeedsConfirmation")}
                          </Badge>
                        </span>
                        <span className="flex flex-wrap items-center gap-2">
                          {!readOnly && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void handleSetTargetPermission(
                                target,
                                target.permissionState === "user_confirmed"
                                  ? "needs_confirmation"
                                  : "user_confirmed",
                              )}
                            >
                              {target.permissionState === "user_confirmed"
                                ? t("identities.revokeFor", { name: identity.displayName })
                                : t("identities.confirmFor", { name: identity.displayName })}
                            </Button>
                          )}
                          {!readOnly && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => {
                                setError(null);
                                setPendingRemoval({ kind: "target", target });
                              }}
                            >
                              {t("identities.unlinkTarget")}
                            </Button>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {!readOnly && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setTargetKind("page");
                        setTargetUrl("");
                        setTargetExternalId("");
                        setError(null);
                        setTargetIdentity(identity);
                      }}
                    >
                      {t("identities.addTargetFor", { name: identity.displayName })}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setError(null);
                        setPendingRemoval({ kind: "identity", identity });
                      }}
                    >
                      {t("identities.removeIdentityNamed", { name: identity.displayName })}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{localizedError(error)}</p>}

      <Dialog open={identityOpen} onOpenChange={(open) => !busy && setIdentityOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("identities.addIdentity")}</DialogTitle>
            <DialogDescription>
              {t("identities.addIdentityDescription", { platform: account.platform })}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void handleCreateIdentity(event)} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor={`identity-kind-${account.id}`}>{t("identities.identityType")}</label>
              <select
                id={`identity-kind-${account.id}`}
                aria-label={t("identities.identityType")}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={identityKind}
                onChange={(event) =>
                  setIdentityKind(event.currentTarget.value as SocialIdentity["kind"])
                }
              >
                <option value="personal">{t("identities.personal")}</option>
                <option value="page">{t("identities.page")}</option>
              </select>
            </div>
            <div className="space-y-2">
              <label htmlFor={`identity-name-${account.id}`}>{t("identities.displayName")}</label>
              <Input
                id={`identity-name-${account.id}`}
                value={identityName}
                onChange={(event) => setIdentityName(event.currentTarget.value)}
                maxLength={100}
                required
              />
            </div>
            <div className="space-y-2">
              <label htmlFor={`identity-external-id-${account.id}`}>{t("identities.identityIdOrName")}</label>
              <Input
                id={`identity-external-id-${account.id}`}
                value={identityExternalId}
                onChange={(event) => setIdentityExternalId(event.currentTarget.value)}
                maxLength={160}
                required
              />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{localizedError(error)}</p>}
            <DialogFooter>
              <Button type="submit" disabled={busy || !identityName.trim() || !identityExternalId.trim()}>
                {t("identities.saveIdentity")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={targetIdentity !== null} onOpenChange={(open) => !busy && !open && setTargetIdentity(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("identities.addTarget")}</DialogTitle>
            <DialogDescription>
              {t("identities.addTargetDescription", { name: targetIdentity?.displayName ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void handleCreateTarget(event)} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor={`target-kind-${account.id}`}>{t("identities.targetType")}</label>
              <select
                id={`target-kind-${account.id}`}
                aria-label={t("identities.targetType")}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={targetKind}
                onChange={(event) =>
                  setTargetKind(event.currentTarget.value as IdentityTarget["kind"])
                }
              >
                {TARGET_KINDS.map((kind) => (
                  <option key={kind} value={kind}>{t(`identities.targetKind.${kind}`)}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label htmlFor={`target-url-${account.id}`}>{t("identities.targetUrl")}</label>
              <Input
                id={`target-url-${account.id}`}
                type="url"
                value={targetUrl}
                onChange={(event) => setTargetUrl(event.currentTarget.value)}
                maxLength={2048}
                placeholder="https://example.com/page"
                required
              />
            </div>
            <div className="space-y-2">
              <label htmlFor={`target-external-id-${account.id}`}>{t("identities.targetIdOptional")}</label>
              <Input
                id={`target-external-id-${account.id}`}
                value={targetExternalId}
                onChange={(event) => setTargetExternalId(event.currentTarget.value)}
                maxLength={160}
              />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{localizedError(error)}</p>}
            <DialogFooter>
              <Button type="submit" disabled={busy || !targetUrl.trim()}>
                {t("identities.saveTargetUrl")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={pendingRemoval !== null}
        onOpenChange={(open) => !busy && !open && setPendingRemoval(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pendingRemoval?.kind === "identity" ? t("identities.removeIdentity") : t("identities.unlinkTargetQuestion")}
            </DialogTitle>
            <DialogDescription>
              {pendingRemoval?.kind === "identity"
                ? t("identities.removeIdentityDescription", { name: pendingRemoval.identity.displayName })
                : t("identities.unlinkTargetDescription", { url: pendingRemoval?.kind === "target" ? pendingRemoval.target.canonicalUrl : t("identities.thisTarget") })}
            </DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="text-sm text-destructive">{localizedError(error)}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setPendingRemoval(null)}>
              {t("identities.cancel")}
            </Button>
            <Button type="button" disabled={busy} onClick={() => void confirmRemoval()}>
              {pendingRemoval?.kind === "identity" ? t("identities.removeIdentityButton") : t("identities.unlinkTarget")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
