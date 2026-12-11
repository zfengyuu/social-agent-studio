import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { appErrorMessage } from "@/lib/app-errors";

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

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function ProfileEvidencePanel({
  profileId,
  canCapture,
}: {
  profileId: string;
  canCapture: boolean;
}) {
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
        setLoadError(appErrorMessage(error, "Saved screenshots are unavailable."));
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
        setActionError(appErrorMessage(error, "The current browser page could not be saved."));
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
        setActionError(appErrorMessage(error, "The screenshot could not be deleted."));
      }
    } finally {
      if (activeProfileId.current === requestedProfileId) setDeletingId(null);
    }
  }

  return (
    <section aria-labelledby="evidence-heading" className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="evidence-heading" className="text-lg font-semibold">Evidence and screenshots</h2>
          <p className="text-sm text-muted-foreground">
            Private viewport captures stay on this device and expire after 30 days.
          </p>
        </div>
        {canCapture && !privacyWarningOpen && (
          <Button type="button" variant="outline" onClick={() => setPrivacyWarningOpen(true)} disabled={capturing}>
            Capture screenshot
          </Button>
        )}
      </div>

      {privacyWarningOpen && (
        <div role="alert" className="space-y-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <p>
            This screenshot may contain names, messages, or other personal data. It will be stored locally on this device
            and is not automatically redacted. Review the current page before saving.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void capture()} disabled={capturing}>
              {capturing ? "Capturing…" : "Capture and save locally"}
            </Button>
            <Button type="button" variant="outline" onClick={() => setPrivacyWarningOpen(false)} disabled={capturing}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {!canCapture && (
        <p className="text-sm text-muted-foreground">
          Open this profile browser in worker mode to capture the current page.
        </p>
      )}
      {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
      {cleanupPending && (
        <p role="status" className="text-sm text-muted-foreground">
          The screenshot was removed. File cleanup is pending and will be retried automatically.
        </p>
      )}
      {loadError && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive">{loadError}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void load()}>Retry</Button>
        </div>
      )}
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">Loading saved screenshots…</p>
      ) : items.length === 0 && !loadError ? (
        <p className="text-sm text-muted-foreground">No screenshots saved for this profile.</p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.id}>
              <article aria-label={item.title || "Saved screenshot"} className="space-y-3 rounded-lg border border-border/70 p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <h3 className="font-medium">{item.title || "Untitled page"}</h3>
                    <a
                      className="block max-w-full truncate text-sm text-primary underline-offset-4 hover:underline"
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {item.sourceUrl}
                    </a>
                    <p className="text-xs text-muted-foreground">
                      Captured <time dateTime={item.capturedAt}>{dateLabel(item.capturedAt)}</time>
                      {item.httpStatus ? ` · HTTP ${item.httpStatus}` : " · HTTP status unavailable"}
                      {` · ${item.completeness} capture`}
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
                        {previewId === item.id ? "Hide screenshot" : "Show screenshot"}
                      </Button>
                    ) : (
                      <span className="self-center text-xs text-muted-foreground">Screenshot unavailable</span>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      onClick={() => setDeleteId(item.id)}
                      disabled={Boolean(deletingId)}
                    >
                      Delete screenshot
                    </Button>
                  </div>
                </div>

                {previewId === item.id && previewData && (
                  <img
                    className="max-h-[32rem] w-full rounded-md border border-border object-contain"
                    src={previewData}
                    alt={`Screenshot of ${item.title || "saved page"}`}
                  />
                )}
                {previewId === item.id && previewErrorId === item.id && (
                  <p role="status" className="text-sm text-destructive">
                    This screenshot is missing or failed its integrity check. Delete it to remove its metadata.
                  </p>
                )}
                {deleteId === item.id && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 p-2">
                    <p className="text-sm">Delete this locally stored screenshot?</p>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        onClick={() => void deleteEvidence(item)}
                        disabled={deletingId === item.id}
                      >
                        {deletingId === item.id ? "Deleting…" : "Confirm delete"}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => setDeleteId(null)} disabled={Boolean(deletingId)}>
                        Cancel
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
