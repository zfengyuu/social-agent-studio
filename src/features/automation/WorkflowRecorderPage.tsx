import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { invoke } from "@tauri-apps/api/core";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { appErrorKey } from "@/lib/app-errors";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatNumber } from "@/lib/locale-format";
import {
  MAX_RECORDED_STEPS,
  appendRecorderStep,
  captureRecorderInteraction,
  createInitialFixtureState,
  isSafeWorkflowRecording,
  replayRecorderSteps,
  type FixtureState,
  type WorkflowRecording,
  type WorkflowRecordingStep,
  type WorkflowRecordingStepInput,
} from "./recorder";

type WorkspaceSummary = {
  id: string;
  name: string;
  timezone: string;
  contentLanguage: "en" | "vi";
};

function isVersionConflict(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === "object"
    && "code" in error
    && error.code === "workflow_recording_changed",
  );
}

type LocalizedMessage = {
  namespace: "operations" | "errors";
  key: string;
  values?: Record<string, string | number>;
};

function describeStep(
  step: WorkflowRecordingStepInput | WorkflowRecordingStep,
  t: TFunction<"operations">,
): string {
  if (step.action === "fill_redacted") {
    return t("recorder.stepFillRedacted", { field: t("recorder.sampleTitle") });
  }
  if (step.action === "select_option") {
    return t("recorder.stepSelectOption", {
      field: t("recorder.sampleCategory"),
      option: step.optionKey === "review" ? t("recorder.reviewOption") : t("recorder.draftOption"),
    });
  }
  return t("recorder.stepClick", { button: t("recorder.saveLocalSample") });
}

export default function WorkflowRecorderPage({ recordingId }: { recordingId: string }) {
  const { t, i18n } = useTranslation("operations");
  const { t: errorsT } = useTranslation("errors");
  const locale = uiLocaleFromLanguage(i18n.language);
  const [workspace, setWorkspace] = useState<WorkspaceSummary | null>(null);
  const [savedRecording, setSavedRecording] = useState<WorkflowRecording | null>(null);
  const [fixtureState, setFixtureState] = useState<FixtureState>(createInitialFixtureState);
  const [pendingSteps, setPendingSteps] = useState<WorkflowRecordingStepInput[]>([]);
  const [recording, setRecording] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [latestConflict, setLatestConflict] = useState(false);
  const [errorMessage, setErrorMessage] = useState<LocalizedMessage | null>(null);
  const [statusMessage, setStatusMessage] = useState<LocalizedMessage | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  function safeErrorMessage(error: unknown, fallbackKey: string): LocalizedMessage {
    return { namespace: "errors", key: appErrorKey(error, fallbackKey) };
  }

  function renderMessage(message: LocalizedMessage): string {
    const values = message.values && Object.fromEntries(
      Object.entries(message.values).map(([key, value]) => [
        key,
        typeof value === "number" ? formatNumber(value, locale) : value,
      ]),
    );
    if (message.namespace === "errors") {
      return values
        ? errorsT(message.key, values)
        : errorsT(message.key);
    }
    return values
      ? t(message.key, values)
      : t(message.key);
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadFailed(false);
    setSaveFailed(false);
    setLatestConflict(false);
    setErrorMessage(null);
    setStatusMessage(null);
    setSavedRecording(null);
    void invoke<WorkspaceSummary | null>("get_selected_workspace")
      .then(async (selectedWorkspace) => {
        if (!active) return;
        setWorkspace(selectedWorkspace);
        if (!selectedWorkspace) {
          setErrorMessage({ namespace: "operations", key: "recorder.noWorkspaceSelected" });
          setLoadFailed(true);
          return;
        }
        const loaded: unknown = await invoke("get_workflow_recording", {
          workspaceId: selectedWorkspace.id,
          recordingId,
        });
        if (!active) return;
        if (
          !isSafeWorkflowRecording(loaded)
          || loaded.id !== recordingId
        ) {
          setErrorMessage({ namespace: "errors", key: "unsupportedLocalRecording" });
          setLoadFailed(true);
          return;
        }
        setSavedRecording(loaded);
        setFixtureState(createInitialFixtureState());
        setPendingSteps([]);
        setRecording(false);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setErrorMessage(safeErrorMessage(loadError, "workflowRecorderUnavailable"));
          setLoadFailed(true);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [recordingId, reloadKey]);

  function capture(target: EventTarget | null, type: "input" | "change" | "click") {
    if (!recording) return;
    const step = captureRecorderInteraction(target, type);
    if (!step) return;
    const nextSteps = appendRecorderStep(pendingSteps, step);
    if (nextSteps.length > MAX_RECORDED_STEPS) {
      setRecording(false);
      setErrorMessage({
        namespace: "operations",
        key: "recorder.stepLimitReached",
        values: { limit: MAX_RECORDED_STEPS },
      });
      setLoadFailed(false);
      setSaveFailed(false);
      return;
    }
    setPendingSteps(nextSteps);
    setErrorMessage(null);
    setLoadFailed(false);
    setSaveFailed(false);
  }

  function startRecording() {
    setPendingSteps([]);
    setFixtureState(createInitialFixtureState());
    setStatusMessage(null);
    setErrorMessage(null);
    setSaveFailed(false);
    setLatestConflict(false);
    setRecording(true);
  }

  async function saveRecording() {
    if (!workspace || !savedRecording || pendingSteps.length === 0) return;
    setSaving(true);
    setErrorMessage(null);
    setLoadFailed(false);
    setSaveFailed(false);
    setStatusMessage(null);
    try {
      const result: unknown = await invoke("save_workflow_recording", {
        workspaceId: workspace.id,
        recordingId: savedRecording.id,
        expectedVersion: savedRecording.version,
        steps: pendingSteps,
      });
      if (!isSafeWorkflowRecording(result) || result.id !== savedRecording.id) {
        setErrorMessage({ namespace: "errors", key: "workflowRecordingInvalidResponse" });
        setLatestConflict(true);
        return;
      }
      setSavedRecording(result);
      setPendingSteps([]);
      setFixtureState(createInitialFixtureState());
      setLatestConflict(false);
      setSaveFailed(false);
      setStatusMessage({
        namespace: "operations",
        key: "recorder.savedVersion",
        values: { version: result.version },
      });
    } catch (saveError) {
      setErrorMessage(safeErrorMessage(saveError, "workflowRecorderUnavailable"));
      setLatestConflict(isVersionConflict(saveError));
      setSaveFailed(!isVersionConflict(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function loadLatestVersion() {
    if (!workspace || !savedRecording) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const latest: unknown = await invoke("get_workflow_recording", {
        workspaceId: workspace.id,
        recordingId: savedRecording.id,
      });
      if (!isSafeWorkflowRecording(latest) || latest.id !== savedRecording.id) {
        setErrorMessage({ namespace: "errors", key: "latestWorkflowRecordingUnavailable" });
        setLatestConflict(true);
        return;
      }
      setSavedRecording(latest);
      setErrorMessage(null);
      setSaveFailed(false);
      setLatestConflict(false);
      setStatusMessage({
        namespace: "operations",
        key: "recorder.loadedVersion",
        values: { version: latest.version },
      });
    } catch (loadError) {
      setErrorMessage(safeErrorMessage(loadError, "latestWorkflowRecordingUnavailable"));
      setLatestConflict(true);
    } finally {
      setSaving(false);
    }
  }

  function replaySavedRecording() {
    if (!savedRecording || !isSafeWorkflowRecording(savedRecording) || savedRecording.steps.length === 0) {
      return;
    }
    const nextState = replayRecorderSteps(createInitialFixtureState(), savedRecording.steps);
    setFixtureState(nextState);
    setStatusMessage({
      namespace: "operations",
      key: nextState.saved ? "recorder.fixtureSaved" : "recorder.fixtureReplayComplete",
    });
    setErrorMessage(null);
  }

  const reviewSteps = pendingSteps.length > 0 ? pendingSteps : [];
  const canReplay = Boolean(savedRecording?.steps.length && isSafeWorkflowRecording(savedRecording));

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 lg:p-6">
      <a className="w-fit text-sm text-primary underline-offset-4 hover:underline" href="#/automation">
        {t("recorder.backToAutomation")}
      </a>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{t("recorder.title")}</h1>
          <Badge variant="outline">F02-08</Badge>
          {savedRecording ? <Badge variant="secondary">{t("recorder.version", {
            version: formatNumber(savedRecording.version, locale),
          })}</Badge> : null}
        </div>
        <p className="max-w-3xl text-sm leading-5 text-muted-foreground">
          {t("recorder.description")}
        </p>
      </header>

      <Alert>
        <p className="text-sm leading-6">
          {t("recorder.safetyDisclosure")}
        </p>
      </Alert>

      {loading ? <p role="status">{t("recorder.loading")}</p> : null}
      {errorMessage ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/50 bg-destructive/5 p-3" role="alert">
          <p className="text-sm text-destructive">{renderMessage(errorMessage)}</p>
          {loadFailed ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setReloadKey((key) => key + 1)}>
              {t("recorder.retry")}
            </Button>
          ) : null}
          {latestConflict ? (
            <Button type="button" variant="outline" size="sm" onClick={() => void loadLatestVersion()} disabled={saving}>
              {t("recorder.loadLatestVersion")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {savedRecording && !loading ? (
        <>
          <section className="flex flex-wrap items-center gap-2" aria-label={t("recorder.controls")}>
            <Button type="button" onClick={startRecording} disabled={recording || saving}>
              {t("recorder.startRecording")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRecording(false)}
              disabled={!recording || saving}
            >
              {t("recorder.stopRecording")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={replaySavedRecording}
              disabled={!canReplay || recording || saving}
            >
              {t("recorder.replaySavedVersion")}
            </Button>
            <span className="text-sm text-muted-foreground" aria-live="polite">
              {recording
                ? t("recorder.recordingState", {
                    count: pendingSteps.length,
                    formattedCount: formatNumber(pendingSteps.length, locale),
                    formattedLimit: formatNumber(MAX_RECORDED_STEPS, locale),
                  })
                : t("recorder.notRecording")}
            </span>
          </section>

          <section
            aria-label={t("recorder.fixtureRegion")}
            className="space-y-4 rounded-xl border border-border bg-card p-4"
            onInputCapture={(event) => capture(event.target, "input")}
            onChangeCapture={(event) => capture(event.target, "change")}
            onClickCapture={(event) => capture(event.target, "click")}
          >
            <div>
              <h2 className="text-lg font-semibold">{t("recorder.samplePageTitle")}</h2>
              <p className="text-sm text-muted-foreground">{t("recorder.samplePageDescription")}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="sample-title">{t("recorder.sampleTitle")}</label>
                <Input
                  id="sample-title"
                  type="text"
                  autoComplete="off"
                  data-recorder-target="sample-title"
                  value={fixtureState.title}
                  onChange={(event) => setFixtureState((current) => ({ ...current, title: event.target.value, saved: false }))}
                  disabled={recording && saving}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="sample-category">{t("recorder.sampleCategory")}</label>
                <select
                  id="sample-category"
                  data-recorder-target="sample-category"
                  value={fixtureState.category}
                  onChange={(event) => setFixtureState((current) => ({
                    ...current,
                    category: event.target.value === "review" ? "review" : "draft",
                    saved: false,
                  }))}
                  className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <option value="draft">{t("recorder.draftOption")}</option>
                  <option value="review">{t("recorder.reviewOption")}</option>
                </select>
              </div>
            </div>

            <fieldset className="space-y-3 rounded-lg border border-border p-3">
              <legend className="px-1 text-sm font-medium">{t("recorder.excludedFieldsTitle")}</legend>
              <p className="text-xs leading-5 text-muted-foreground">{t("recorder.excludedFieldsDescription")}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-sm" htmlFor="excluded-password">{t("recorder.passwordExcluded")}</label>
                  <Input id="excluded-password" type="password" autoComplete="current-password" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm" htmlFor="excluded-code">{t("recorder.oneTimeCodeExcluded")}</label>
                  <Input id="excluded-code" type="text" autoComplete="one-time-code" />
                </div>
              </div>
            </fieldset>

            <Button
              type="button"
              data-recorder-target="save-local-sample"
              onClick={() => setFixtureState((current) => ({ ...current, saved: true }))}
            >
              {t("recorder.saveLocalSample")}
            </Button>
            {fixtureState.saved ? (
              <section aria-label={t("recorder.fixtureResult")} className="rounded-lg bg-muted px-3 py-2 text-sm">
                {t("recorder.fixtureSaved")}
              </section>
            ) : null}
          </section>

          {reviewSteps.length > 0 ? (
            <section aria-label={t("recorder.reviewRegion")} className="space-y-3 rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">{t("recorder.reviewTitle")}</h2>
                  <p className="text-sm text-muted-foreground">{t("recorder.reviewDescription")}</p>
                </div>
                <Button type="button" onClick={() => void saveRecording()} disabled={saving || recording || latestConflict}>
                  {saving ? t("recorder.saving") : saveFailed ? t("recorder.retrySave") : t("recorder.saveVersion")}
                </Button>
              </div>
              <ol aria-label={t("recorder.recordedSteps")} className="space-y-2">
                {reviewSteps.map((step, index) => (
                  <li key={`${step.action}-${step.targetKey}-${index}`} className="rounded-lg border border-border px-3 py-2 text-sm">
                    <span className="mr-2 text-muted-foreground">{formatNumber(index + 1, locale)}.</span>
                    {describeStep(step, t)}
                  </li>
                ))}
              </ol>
              <p className="text-xs text-muted-foreground">{t("recorder.reviewPrivacyNote")}</p>
            </section>
          ) : null}

          {savedRecording.steps.length > 0 && pendingSteps.length === 0 ? (
            <section aria-label={t("recorder.savedRecordingSteps")} className="space-y-3 rounded-xl border border-border bg-card p-4">
              <div>
                <h2 className="text-lg font-semibold">{t("recorder.savedVersionReview")}</h2>
                <p className="text-sm text-muted-foreground">{t("recorder.savedVersionSummary", {
                  name: savedRecording.name,
                  count: savedRecording.steps.length,
                  formattedCount: formatNumber(savedRecording.steps.length, locale),
                })}</p>
              </div>
              <ol aria-label={t("recorder.savedSteps")} className="space-y-2">
                {savedRecording.steps.map((step) => (
                  <li key={step.ordinal} className="rounded-lg border border-border px-3 py-2 text-sm">
                    <span className="mr-2 text-muted-foreground">{formatNumber(step.ordinal + 1, locale)}.</span>
                    {describeStep(step, t)}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {statusMessage ? <p role="status" aria-live="polite">{renderMessage(statusMessage)}</p> : null}
        </>
      ) : null}
      {workspace && !loading && !errorMessage ? <p className="text-xs text-muted-foreground">{t("recorder.workspace", { name: workspace.name })}</p> : null}
    </section>
  );
}
