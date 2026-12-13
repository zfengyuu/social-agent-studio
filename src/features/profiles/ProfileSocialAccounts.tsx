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

export function ProfileSocialAccounts({
  profileId,
  profileName,
  accounts,
  identities,
  targets,
  readOnly,
  onChange,
}: Props) {
  const { t } = useTranslation("profiles");
  const { t: errorsT } = useTranslation("errors");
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
        appErrorKey(actionError, "socialAccountAddFailed"),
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
        "profiles:accounts.savedRefreshFailed",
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
        appErrorKey(actionError, "socialAccountUpdateFailed"),
      );
      setBusy(false);
      return;
    }
    setConfirmation(null);
    try {
      await onChange();
    } catch {
      setError(
        "profiles:accounts.updatedRefreshFailed",
      );
    } finally {
      setBusy(false);
    }
  }

  const confirmationTitle = !confirmation
    ? ""
    : "remove" in confirmation
      ? t("accounts.removeTitle")
      : confirmation.health === "verified"
        ? t("accounts.signInTitle")
        : confirmation.health === "expired"
          ? t("accounts.expiredTitle")
          : t("accounts.requireTitle");

  const confirmationDescription = !confirmation
    ? ""
    : "remove" in confirmation
      ? t("accounts.removeDescription", { platform: confirmation.account.platform, id: confirmation.account.externalId, profile: profileName })
      : confirmation.health === "verified"
        ? t("accounts.signInDescription")
        : confirmation.health === "expired"
          ? t("accounts.expiredDescription")
          : t("accounts.reviewDescription");

  const confirmationLabel = !confirmation
    ? t("accounts.confirm")
    : "remove" in confirmation
      ? t("accounts.removeConfirm")
      : confirmation.health === "verified"
        ? t("accounts.verifiedConfirm")
        : confirmation.health === "expired"
          ? t("accounts.expiredConfirm")
          : t("accounts.reviewConfirm");

  return (
    <section
      aria-label={t("accounts.forProfile", { name: profileName })}
      className="space-y-2 rounded-lg border border-border/70 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{t("accounts.title")}</h3>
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
            {t("accounts.addForProfile", { name: profileName })}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("accounts.description")}
      </p>
      {accounts.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("accounts.empty")}</p>
      ) : (
        <ul className="space-y-2">
          {accounts.map((account) => (
            <li
              key={account.id}
              className="flex flex-col gap-2 rounded-md bg-muted/40 p-2"
              aria-label={t("accounts.accountLabel", { platform: account.platform, id: account.externalId })}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">
                  {account.platform} · {account.externalId}
                </span>
                <Badge
                  variant={account.health === "expired" ? "destructive" : "outline"}
                >
                  {t(`accounts.health.${account.health}`)}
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
                      {t("accounts.confirmSignIn", { id: account.externalId })}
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
                        {t("accounts.markExpired", { id: account.externalId })}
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
                        {t("accounts.requireReview", { id: account.externalId })}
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
                    {t("accounts.removeAccount", { id: account.externalId })}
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
      {error && <p role="alert" className="text-sm text-destructive">{error.startsWith("profiles:") ? t(error.slice("profiles:".length)) : errorsT(error)}</p>}

      <Dialog open={addOpen} onOpenChange={(open) => !busy && setAddOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("accounts.addTitle")}</DialogTitle>
            <DialogDescription>
              {t("accounts.addDescription")}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void handleAdd(event)} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor={`social-platform-${profileId}`}>{t("accounts.platform")}</label>
              <Input
                id={`social-platform-${profileId}`}
                value={platform}
                onChange={(event) => setPlatform(event.currentTarget.value)}
                autoComplete="off"
                required
              />
            </div>
            <div className="space-y-2">
              <label htmlFor={`social-account-id-${profileId}`}>{t("accounts.accountNameOrId")}</label>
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
                {busy ? t("accounts.adding") : t("accounts.add")}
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
          {error && <p role="alert" className="text-sm text-destructive">{error.startsWith("profiles:") ? t(error.slice("profiles:".length)) : errorsT(error)}</p>}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmation(null)}
            >
              {t("accounts.cancel")}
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
