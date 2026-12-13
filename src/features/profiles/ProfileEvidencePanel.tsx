import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { appErrorKey } from "@/lib/app-errors";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatDateTime } from "@/lib/locale-format";

type EvidenceSummary = {
  id: string;
  profileId: string;
  sourceUrl: string;
  title: string;
  httpStatus: number | null;
  completeness: "complete" | "partial" | "empty";
  capturedAt: string;
  expiresAt: string;
  byteSize: number;
  available: boolean;
};

type EvidenceDeleteResult = { cleanupPending: boolean };

export function ProfileEvidencePanel({
  profileId,
  canCapture,
}: {
  profileId: string;
  canCapture: boolean;
}) {
  const { t, i18n } = useTranslation("profiles");
  const { t: errorsT } = useTranslation("errors");
  const locale = uiLocaleFromLanguage(i18n.language);
  const [items, setItems] = useState<EvidenceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [privacyWarningOpen, setPrivacyWarningOpen] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<string | null>(null);
  const [previewErrorId, setPreviewErrorId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [cleanupPending, setCleanupPending] = useState(false);
  const activeProfileId = useRef(profileId);
  activeProfileId.current = profileId;

  const load = useCallback(async () => {
    const requestedProfileId = profileId;
    setLoading(true);
    setLoadError(null);
    try {
      const evidence = await invoke<EvidenceSummary[]>("list_profile_evidence", {
        profileId: requestedProfileId,
      });
      if (activeProfileId.current !== requestedProfileId) return;
      if (!Array.isArray(evidence)) throw new Error("Invalid evidence response");
      setItems(evidence);
    } catch (error) {
      if (activeProfileId.current === requestedProfileId) {
        setLoadError(appErrorKey(error, "evidence.loadFailed"));
      }
    } finally {
      if (activeProfileId.current === requestedProfileId) setLoading(false);
    }
  }, [profileId]);

  useEffect(() => {
    setItems([]);
    setPreviewId(null);
    setPreviewData(null);
    setPreviewErrorId(null);
    setPrivacyWarningOpen(false);
    setActionError(null);
    setCleanupPending(false);
    setCapturing(false);
    setDeletingId(null);
    setDeleteId(null);
    void load();
  }, [load]);

  async function capture() {
    if (!canCapture || capturing) return;
    const requestedProfileId = profileId;
    setCapturing(true);
    setActionError(null);
    setPrivacyWarningOpen(false);
    try {
      const saved = await invoke<EvidenceSummary>("capture_profile_evidence", {
        profileId: requestedProfileId,
      });
      if (activeProfileId.current === requestedProfileId) {
        setItems((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
      }
    } catch (error) {
      if (activeProfileId.current === requestedProfileId) {
        setActionError(appErrorKey(error, "evidence.captureFailed"));
      }
    } finally {
      if (activeProfileId.current === requestedProfileId) setCapturing(false);
    }
  }

  async function showPreview(item: EvidenceSummary) {
    if (!item.available || previewId === item.id) return;
    const requestedProfileId = profileId;
    setPreviewId(item.id);
    setPreviewData(null);
    setPreviewErrorId(null);
    try {
      const dataUri = await invoke<string>("get_profile_evidence_preview", {
        profileId: requestedProfileId,
        evidenceId: item.id,
      });
      if (activeProfileId.current !== requestedProfileId) return;
      setPreviewData(dataUri);
    } catch {
      if (activeProfileId.current !== requestedProfileId) return;
      setPreviewErrorId(item.id);
      setItems((current) => current.map((saved) =>
        saved.id === item.id ? { ...saved, available: false } : saved,
      ));
    }
  }

  async function deleteEvidence(item: EvidenceSummary) {
    if (deletingId) return;
    const requestedProfileId = profileId;
    setDeletingId(item.id);
    setActionError(null);
    try {
      const result = await invoke<EvidenceDeleteResult>("delete_profile_evidence", {
        profileId: requestedProfileId,
        evidenceId: item.id,
      });
      if (activeProfileId.current !== requestedProfileId) return;
      setItems((current) => current.filter((saved) => saved.id !== item.id));
      if (previewId === item.id) {
        setPreviewId(null);
        setPreviewData(null);
      }
      setDeleteId(null);
      setCleanupPending(result.cleanupPending);
    } catch (error) {
      if (activeProfileId.current === requestedProfileId) {
        setActionError(appErrorKey(error, "evidence.deleteFailed"));
      }
    } finally {
      if (activeProfileId.current === requestedProfileId) setDeletingId(null);
    }
  }

  return (
    <section aria-labelledby="evidence-heading" className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="evidence-heading" className="text-lg font-semibold">{t("evidence.title")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("evidence.description")}
          </p>
        </div>
        {canCapture && !privacyWarningOpen && (
          <Button type="button" variant="outline" onClick={() => setPrivacyWarningOpen(true)} disabled={capturing}>
            {t("evidence.capture")}
          </Button>
        )}
      </div>

      {privacyWarningOpen && (
        <div role="alert" className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <p>
            {t("evidence.privacyWarning")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void capture()} disabled={capturing}>
              {capturing ? t("evidence.capturing") : t("evidence.captureSave")}
            </Button>
            <Button type="button" variant="outline" onClick={() => setPrivacyWarningOpen(false)} disabled={capturing}>
              {t("evidence.cancel")}
            </Button>
          </div>
        </div>
      )}

      {!canCapture && (
        <p className="text-sm text-muted-foreground">
          {t("evidence.workerModeRequired")}
        </p>
      )}
      {actionError && <p role="alert" className="text-sm text-destructive">{errorsT(actionError)}</p>}
      {cleanupPending && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("evidence.cleanupPending")}
        </p>
      )}
      {loadError && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">{errorsT(loadError)}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void load()}>{t("evidence.retry")}</Button>
        </div>
      )}
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">{t("evidence.loading")}</p>
      ) : items.length === 0 && !loadError ? (
        <p className="text-sm text-muted-foreground">{t("evidence.empty")}</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.id}>
              <article aria-label={item.title || t("evidence.savedScreenshot")} className="space-y-3 rounded-lg border border-border/70 p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="font-medium">{item.title || t("evidence.untitledPage")}</h3>
                    <a
                      className="block max-w-full truncate text-sm text-primary underline-offset-4 hover:underline"
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {item.sourceUrl}
                    </a>
                    <p className="text-xs text-muted-foreground">
                      {t("evidence.captured", { date: formatDateTime(item.capturedAt, locale) })}
                      {item.httpStatus ? ` · HTTP ${item.httpStatus}` : ` · ${t("evidence.httpUnavailable")}`}
                      {` · ${t(`evidence.completeness.${item.completeness}`)} ${t("evidence.captureLabel")}`}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {item.available ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => previewId === item.id
                          ? (setPreviewId(null), setPreviewData(null))
                          : void showPreview(item)}
                      >
                        {previewId === item.id ? t("evidence.hideScreenshot") : t("evidence.showScreenshot")}
                      </Button>
                    ) : (
                      <span className="self-center text-xs text-muted-foreground">{t("evidence.unavailable")}</span>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      onClick={() => setDeleteId(item.id)}
                      disabled={Boolean(deletingId)}
                    >
                      {t("evidence.deleteScreenshot")}
                    </Button>
                  </div>
                </div>

                {previewId === item.id && previewData && (
                  <img
                    className="max-h-[32rem] w-full rounded-md border border-border object-contain"
                    src={previewData}
                    alt={t("evidence.screenshotAlt", { title: item.title || t("evidence.savedPage") })}
                  />
                )}
                {previewId === item.id && previewErrorId === item.id && (
                  <p role="status" className="text-sm text-destructive">
                    {t("evidence.integrityFailed")}
                  </p>
                )}
                {deleteId === item.id && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 p-2">
                    <p className="text-sm">{t("evidence.confirmDelete")}</p>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        onClick={() => void deleteEvidence(item)}
                        disabled={deletingId === item.id}
                      >
                        {deletingId === item.id ? t("evidence.deleting") : t("evidence.confirmDeleteButton")}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => setDeleteId(null)} disabled={Boolean(deletingId)}>
                        {t("evidence.cancel")}
                      </Button>
                    </div>
                  </div>
                )}
              </article>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
