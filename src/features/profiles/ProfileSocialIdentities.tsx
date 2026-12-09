import { useState, type FormEvent } from "react";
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
import { appErrorMessage } from "@/lib/app-errors";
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

function errorMessage(error: unknown, fallback: string) {
  return appErrorMessage(error, fallback);
}

export function ProfileSocialIdentities({
  account,
  identities,
  targets,
  readOnly,
  onChange,
}: Props) {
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

  async function refreshAfterSave(savedMessage: string) {
    try {
      await onChange();
    } catch {
      setError(`${savedMessage} Reload the profiles page to refresh the list.`);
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
        errorMessage(actionError, "The social identity could not be saved."),
      );
      setBusy(false);
      return;
    }
    setIdentityOpen(false);
    setIdentityExternalId("");
    setIdentityName("");
    await refreshAfterSave("The identity was saved, but its list could not be refreshed.");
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
      setError(errorMessage(actionError, "The target URL could not be saved."));
      setBusy(false);
      return;
    }
    setTargetIdentity(null);
    setTargetUrl("");
    setTargetExternalId("");
    await refreshAfterSave("The target was saved, but its list could not be refreshed.");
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
        errorMessage(actionError, "The access confirmation could not be updated."),
      );
      setBusy(false);
      return;
    }
    await refreshAfterSave("The access confirmation was updated, but its list could not be refreshed.");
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
      setError(errorMessage(actionError, "The identity data could not be removed."));
      setBusy(false);
      return;
    }
    setPendingRemoval(null);
    await refreshAfterSave("The data was removed, but its list could not be refreshed.");
    setBusy(false);
  }

  return (
    <section
      aria-label={`Identities and targets for ${account.externalId}`}
      className="space-y-2 border-t border-border/60 pt-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-medium">Identities and targets</h4>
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
            Add identity for {account.externalId}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Record a personal identity or Page and its destination URLs separately.
        Confirming declares that this identity can access the destination. The platform does not check this declaration, and it does not approve a specific post, message, or other external action.
      </p>
      {accountIdentities.length === 0 ? (
        <p className="text-sm text-muted-foreground">No identities recorded.</p>
      ) : (
        <ul className="space-y-2">
          {accountIdentities.map((identity) => {
            const identityTargets = targets.filter(
              (target) => target.identityId === identity.id,
            );
            return (
              <li
                key={identity.id}
                aria-label={`${identity.kind} identity ${identity.displayName}`}
                className="space-y-2 rounded-md bg-muted/30 p-2"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">
                    {identity.kind === "page" ? "Page" : "Personal"}
                  </Badge>
                  <span className="text-sm font-medium">
                    {identity.displayName} · {identity.externalId}
                  </span>
                </div>
                {identityTargets.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No target URLs recorded.</p>
                ) : (
                  <ul className="space-y-1">
                    {identityTargets.map((target) => (
                      <li
                        key={target.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <span className="flex flex-wrap items-center gap-2 break-all">
                          <Badge variant="secondary" className="me-2">
                            {target.kind}
                          </Badge>
                          <code>{target.canonicalUrl}</code>
                          <Badge variant={target.permissionState === "user_confirmed" ? "outline" : "secondary"}>
                            {target.permissionState === "user_confirmed"
                              ? "User confirmed · not platform verified"
                              : "Access needs confirmation"}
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
                                ? `Revoke access confirmation for ${identity.displayName}`
                                : `Confirm access for ${identity.displayName}`}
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
                              Unlink target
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
                      Add target for {identity.displayName}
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
                      Remove identity {identity.displayName}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <Dialog open={identityOpen} onOpenChange={(open) => !busy && setIdentityOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add identity</DialogTitle>
            <DialogDescription>
              Record the person or Page that acts through this {account.platform} account.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void handleCreateIdentity(event)} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor={`identity-kind-${account.id}`}>Identity type</label>
              <select
                id={`identity-kind-${account.id}`}
                aria-label="Identity type"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={identityKind}
                onChange={(event) =>
                  setIdentityKind(event.currentTarget.value as SocialIdentity["kind"])
                }
              >
                <option value="personal">Personal</option>
                <option value="page">Page</option>
              </select>
            </div>
            <div className="space-y-2">
              <label htmlFor={`identity-name-${account.id}`}>Display name</label>
              <Input
                id={`identity-name-${account.id}`}
                value={identityName}
                onChange={(event) => setIdentityName(event.currentTarget.value)}
                maxLength={100}
                required
              />
            </div>
            <div className="space-y-2">
              <label htmlFor={`identity-external-id-${account.id}`}>Identity ID or name</label>
              <Input
                id={`identity-external-id-${account.id}`}
                value={identityExternalId}
                onChange={(event) => setIdentityExternalId(event.currentTarget.value)}
                maxLength={160}
                required
              />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="submit" disabled={busy || !identityName.trim() || !identityExternalId.trim()}>
                Save identity
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={targetIdentity !== null} onOpenChange={(open) => !busy && !open && setTargetIdentity(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add target URL</DialogTitle>
            <DialogDescription>
              Save an HTTPS destination for {targetIdentity?.displayName}. URL query and fragment data is removed.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void handleCreateTarget(event)} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor={`target-kind-${account.id}`}>Target type</label>
              <select
                id={`target-kind-${account.id}`}
                aria-label="Target type"
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={targetKind}
                onChange={(event) =>
                  setTargetKind(event.currentTarget.value as IdentityTarget["kind"])
                }
              >
                {TARGET_KINDS.map((kind) => (
                  <option key={kind} value={kind}>{kind}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label htmlFor={`target-url-${account.id}`}>Target HTTPS URL</label>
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
              <label htmlFor={`target-external-id-${account.id}`}>Target ID (optional)</label>
              <Input
                id={`target-external-id-${account.id}`}
                value={targetExternalId}
                onChange={(event) => setTargetExternalId(event.currentTarget.value)}
                maxLength={160}
              />
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="submit" disabled={busy || !targetUrl.trim()}>
                Save target URL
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
              {pendingRemoval?.kind === "identity" ? "Remove identity?" : "Unlink target?"}
            </DialogTitle>
            <DialogDescription>
              {pendingRemoval?.kind === "identity"
                ? `Remove ${pendingRemoval.identity.displayName} and its target links from this workspace?`
                : `Unlink ${pendingRemoval?.kind === "target" ? pendingRemoval.target.canonicalUrl : "this target"} from this identity? The saved target can remain linked to other identities.`}
            </DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setPendingRemoval(null)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy} onClick={() => void confirmRemoval()}>
              {pendingRemoval?.kind === "identity" ? "Remove identity" : "Unlink target"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
