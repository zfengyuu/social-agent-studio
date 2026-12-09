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
import {
  ProfileSocialIdentities,
  type IdentityTarget,
  type SocialIdentity,
} from "@/features/profiles/ProfileSocialIdentities";

export type SocialAccount = {
  id: string;
  profileId: string;
  platform: string;
  externalId: string;
  health: "needs_human" | "verified" | "expired";
  verifiedAt: string | null;
  checkedAt: string | null;
};

type Health = SocialAccount["health"];
type Confirmation =
  | { account: SocialAccount; health: Health }
  | { account: SocialAccount; remove: true }
  | null;

type Props = {
  profileId: string;
  profileName: string;
  accounts: SocialAccount[];
  identities: SocialIdentity[];
  targets: IdentityTarget[];
  readOnly: boolean;
  onChange: () => Promise<void>;
};

const HEALTH_LABELS: Record<Health, string> = {
  needs_human: "Needs human",
  verified: "Verified manually",
  expired: "Expired",
};

export function ProfileSocialAccounts({
  profileId,
  profileName,
  accounts,
  identities,
  targets,
  readOnly,
  onChange,
}: Props) {
  const [addOpen, setAddOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const [platform, setPlatform] = useState("");
  const [externalId, setExternalId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await invoke("create_social_account", {
        profileId,
        platform,
        externalId,
      });
    } catch (actionError) {
      setError(
        appErrorMessage(actionError, "The social account could not be added."),
      );
      setBusy(false);
      return;
    }
    setPlatform("");
    setExternalId("");
    setAddOpen(false);
    try {
      await onChange();
    } catch {
      setError(
        "The account was saved, but its list could not be refreshed. Reload the profiles page.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmAction() {
    if (!confirmation || busy) return;
    setBusy(true);
    setError(null);
    try {
      if ("remove" in confirmation) {
        await invoke("remove_social_account", {
          accountId: confirmation.account.id,
        });
      } else {
        await invoke("set_social_account_health", {
          accountId: confirmation.account.id,
          health: confirmation.health,
        });
      }
    } catch (actionError) {
      setError(
        appErrorMessage(actionError, "The social account could not be updated."),
      );
      setBusy(false);
      return;
    }
    setConfirmation(null);
    try {
      await onChange();
    } catch {
      setError(
        "The account was updated, but its list could not be refreshed. Reload the profiles page.",
      );
    } finally {
      setBusy(false);
    }
  }

  const confirmationTitle = !confirmation
    ? ""
    : "remove" in confirmation
      ? "Remove social account?"
      : confirmation.health === "verified"
        ? "Confirm manual sign-in"
        : confirmation.health === "expired"
          ? "Mark session expired?"
          : "Require human review?";

  const confirmationDescription = !confirmation
    ? ""
    : "remove" in confirmation
      ? `Remove ${confirmation.account.platform} ${confirmation.account.externalId} from ${profileName}? This only removes the local account record.`
      : confirmation.health === "verified"
        ? "Only confirm after you manually sign in and complete any platform challenge in this profile's browser. The app does not inspect the platform page or cookies."
        : confirmation.health === "expired"
          ? "Confirm only if this account's sign-in has expired. Future actions stay blocked until you verify it manually again."
          : "This account will require a human check before future actions can proceed.";

  const confirmationLabel = !confirmation
    ? "Confirm"
    : "remove" in confirmation
      ? "Remove account"
      : confirmation.health === "verified"
        ? "Mark verified manually"
        : confirmation.health === "expired"
          ? "Confirm expired"
          : "Require human review";

  return (
    <section
      aria-label={`Social accounts for ${profileName}`}
      className="space-y-2 rounded-lg border border-border/70 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Social accounts</h3>
        {!readOnly && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setError(null);
              setAddOpen(true);
            }}
          >
            Add social account for {profileName}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Sign in using this profile&apos;s browser, then confirm account health here.
        The app does not inspect the platform page or cookies.
      </p>
      {accounts.length === 0 ? (
        <p className="text-sm text-muted-foreground">No social accounts recorded.</p>
      ) : (
        <ul className="space-y-2">
          {accounts.map((account) => (
            <li
              key={account.id}
              className="flex flex-col gap-2 rounded-md bg-muted/40 p-2"
              aria-label={`${account.platform} account ${account.externalId}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">
                  {account.platform} · {account.externalId}
                </span>
                <Badge
                  variant={account.health === "expired" ? "destructive" : "outline"}
                >
                  {HEALTH_LABELS[account.health]}
                </Badge>
              </div>
              {!readOnly && (
                <div className="flex flex-wrap gap-2">
                  {account.health !== "verified" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        setConfirmation({ account, health: "verified" })
                      }
                    >
                      Confirm manual sign-in for {account.externalId}
                    </Button>
                  )}
                  {account.health === "verified" && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          setConfirmation({ account, health: "expired" })
                        }
                      >
                        Mark expired for {account.externalId}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          setConfirmation({ account, health: "needs_human" })
                        }
                      >
                        Require human review for {account.externalId}
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmation({ account, remove: true })}
                  >
                    Remove account {account.externalId}
                  </Button>
                </div>
              )}
              <ProfileSocialIdentities
                account={account}
                identities={identities}
                targets={targets}
                readOnly={readOnly}
                onChange={onChange}
              />
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <Dialog open={addOpen} onOpenChange={(open) => !busy && setAddOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add social account</DialogTitle>
            <DialogDescription>
              Record an account you are authorized to use. Sign-in stays manual in
              the existing profile browser; no password or cookie is imported.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void handleAdd(event)} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor={`social-platform-${profileId}`}>Platform</label>
              <Input
                id={`social-platform-${profileId}`}
                value={platform}
                onChange={(event) => setPlatform(event.currentTarget.value)}
                autoComplete="off"
                required
              />
            </div>
            <div className="space-y-2">
              <label htmlFor={`social-account-id-${profileId}`}>Account name or ID</label>
              <Input
                id={`social-account-id-${profileId}`}
                value={externalId}
                onChange={(event) => setExternalId(event.currentTarget.value)}
                autoComplete="off"
                maxLength={160}
                required
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={busy || !platform.trim() || !externalId.trim()}>
                Save account
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmation !== null}
        onOpenChange={(open) => !open && !busy && setConfirmation(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirmationTitle}</DialogTitle>
            <DialogDescription>{confirmationDescription}</DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmation(null)}
            >
              Cancel
            </Button>
            <Button type="button" disabled={busy} onClick={() => void confirmAction()}>
              {confirmationLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
