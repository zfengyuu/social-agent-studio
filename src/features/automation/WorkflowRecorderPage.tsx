import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { appErrorMessage } from "@/lib/app-errors";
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

function errorMessage(error: unknown): string {
  return appErrorMessage(error, "Workflow recorder is unavailable.");
}

function isVersionConflict(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === "object"
    && "code" in error
    && error.code === "workflow_recording_changed",
  );
}

function describeStep(step: WorkflowRecordingStepInput | WorkflowRecordingStep): string {
  if (step.action === "fill_redacted") return "Fill Sample title · value redacted";
  if (step.action === "select_option") {
    return `Choose Sample category · ${step.optionKey === "review" ? "Review" : "Draft"}`;
  }
  return "Click Save local sample";
}

export default function WorkflowRecorderPage({ recordingId }: { recordingId: string }) {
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
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadFailed(false);
    setSaveFailed(false);
    setLatestConflict(false);
    setError(null);
    setSavedRecording(null);
    void invoke<WorkspaceSummary | null>("get_selected_workspace")
      .then(async (selectedWorkspace) => {
        if (!active) return;
        setWorkspace(selectedWorkspace);
        if (!selectedWorkspace) {
          setError("Select a workspace before opening a local recorder draft.");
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
          setError("This draft contains an unsupported local recording.");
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
          setError(errorMessage(loadError));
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
      setError(`Recording stopped at the ${MAX_RECORDED_STEPS}-step limit.`);
      setLoadFailed(false);
      setSaveFailed(false);
      return;
    }
    setPendingSteps(nextSteps);
    setError(null);
    setLoadFailed(false);
    setSaveFailed(false);
  }

  function startRecording() {
    setPendingSteps([]);
    setFixtureState(createInitialFixtureState());
    setStatus(null);
    setError(null);
    setSaveFailed(false);
    setLatestConflict(false);
    setRecording(true);
  }

  async function saveRecording() {
    if (!workspace || !savedRecording || pendingSteps.length === 0) return;
    setSaving(true);
    setError(null);
    setLoadFailed(false);
    setSaveFailed(false);
    setStatus(null);
    try {
      const result: unknown = await invoke("save_workflow_recording", {
        workspaceId: workspace.id,
        recordingId: savedRecording.id,
        expectedVersion: savedRecording.version,
        steps: pendingSteps,
      });
      if (!isSafeWorkflowRecording(result) || result.id !== savedRecording.id) {
        setError("The recorder returned an unsupported local recording.");
        setLatestConflict(true);
        return;
      }
      setSavedRecording(result);
      setPendingSteps([]);
      setFixtureState(createInitialFixtureState());
      setLatestConflict(false);
      setSaveFailed(false);
      setStatus(`Saved version ${result.version}`);
    } catch (saveError) {
      setError(errorMessage(saveError));
      setLatestConflict(isVersionConflict(saveError));
      setSaveFailed(!isVersionConflict(saveError));
    } finally {
      setSaving(false);
    }
  }

  async function loadLatestVersion() {
    if (!workspace || !savedRecording) return;
    setSaving(true);
    setStatus(null);
    try {
      const latest: unknown = await invoke("get_workflow_recording", {
        workspaceId: workspace.id,
        recordingId: savedRecording.id,
      });
      if (!isSafeWorkflowRecording(latest) || latest.id !== savedRecording.id) {
        setError("The latest local recording version is unavailable.");
        setLatestConflict(true);
        return;
      }
      setSavedRecording(latest);
      setError(null);
      setSaveFailed(false);
      setLatestConflict(false);
      setStatus(`Loaded version ${latest.version} · pending review preserved`);
    } catch (loadError) {
      setError(errorMessage(loadError));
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
    setStatus(nextState.saved ? "Fixture saved locally" : "Fixture replay complete");
    setError(null);
  }

  const reviewSteps = pendingSteps.length > 0 ? pendingSteps : [];
  const canReplay = Boolean(savedRecording?.steps.length && isSafeWorkflowRecording(savedRecording));

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-5 lg:p-8">
      <a className="w-fit text-sm text-primary underline-offset-4 hover:underline" href="#/automation">
        ← Automation
      </a>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">Local workflow recorder</h1>
          <Badge variant="outline">F02-08</Badge>
          {savedRecording ? <Badge variant="secondary">Version {savedRecording.version}</Badge> : null}
        </div>
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Record and replay the local fixture only. This screen does not open a profile, website, browser worker, queue or social action.
        </p>
      </header>

      <Alert>
        <p className="text-sm leading-6">
          Local fixture only. Text values are replaced with a fixed sample before replay and are never saved. Password, one-time code, email, file, hidden, sensitive autocomplete and other unregistered controls are excluded.
        </p>
      </Alert>

      {loading ? <p role="status">Loading local recording…</p> : null}
      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/50 bg-destructive/5 p-3" role="alert">
          <p className="text-sm text-destructive">{error}</p>
          {loadFailed ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setReloadKey((key) => key + 1)}>
              Retry
            </Button>
          ) : null}
          {latestConflict ? (
            <Button type="button" variant="outline" size="sm" onClick={() => void loadLatestVersion()} disabled={saving}>
              Load latest version
            </Button>
          ) : null}
        </div>
      ) : null}

      {savedRecording && !loading ? (
        <>
          <section className="flex flex-wrap items-center gap-2" aria-label="Recording controls">
            <Button type="button" onClick={startRecording} disabled={recording || saving}>
              Start recording
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRecording(false)}
              disabled={!recording || saving}
            >
              Stop recording
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={replaySavedRecording}
              disabled={!canReplay || recording || saving}
            >
              Replay saved version
            </Button>
            <span className="text-sm text-muted-foreground" aria-live="polite">
              {recording ? `Recording · ${pendingSteps.length}/${MAX_RECORDED_STEPS} steps` : "Not recording"}
            </span>
          </section>

          <section
            aria-label="Local fixture only"
            className="space-y-4 rounded-xl border border-border bg-card p-4"
            onInputCapture={(event) => capture(event.target, "input")}
            onChangeCapture={(event) => capture(event.target, "change")}
            onClickCapture={(event) => capture(event.target, "click")}
          >
            <div>
              <h2 className="text-lg font-semibold">Sample test page</h2>
              <p className="text-sm text-muted-foreground">This fixture runs inside the app and never sends a request.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-sm font-medium" htmlFor="sample-title">Sample title</label>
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
                <label className="text-sm font-medium" htmlFor="sample-category">Sample category</label>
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
                  <option value="draft">Draft</option>
                  <option value="review">Review</option>
                </select>
              </div>
            </div>

            <fieldset className="space-y-3 rounded-lg border border-border p-3">
              <legend className="px-1 text-sm font-medium">Fields excluded from recording</legend>
              <p className="text-xs leading-5 text-muted-foreground">Use dummy values only. These fields are never recorded or persisted.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-sm" htmlFor="excluded-password">Password (excluded)</label>
                  <Input id="excluded-password" type="password" autoComplete="current-password" />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm" htmlFor="excluded-code">One-time code (excluded)</label>
                  <Input id="excluded-code" type="text" autoComplete="one-time-code" />
                </div>
              </div>
            </fieldset>

            <Button
              type="button"
              data-recorder-target="save-local-sample"
              onClick={() => setFixtureState((current) => ({ ...current, saved: true }))}
            >
              Save local sample
            </Button>
            {fixtureState.saved ? (
              <section aria-label="Fixture result" className="rounded-lg bg-muted px-3 py-2 text-sm">
                Fixture saved locally
              </section>
            ) : null}
          </section>

          {reviewSteps.length > 0 ? (
            <section aria-label="Recording review" className="space-y-3 rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Review recording</h2>
                  <p className="text-sm text-muted-foreground">Only fixed action names and fixture keys are stored.</p>
                </div>
                <Button type="button" onClick={() => void saveRecording()} disabled={saving || recording || latestConflict}>
                  {saving ? "Saving…" : saveFailed ? "Retry save" : "Save recording version"}
                </Button>
              </div>
              <ol aria-label="Recorded steps" className="space-y-2">
                {reviewSteps.map((step, index) => (
                  <li key={`${step.action}-${step.targetKey}-${index}`} className="rounded-lg border border-border px-3 py-2 text-sm">
                    <span className="mr-2 text-muted-foreground">{index + 1}.</span>
                    {describeStep(step)}
                  </li>
                ))}
              </ol>
              <p className="text-xs text-muted-foreground">Input values and credential fields are not shown or persisted.</p>
            </section>
          ) : null}

          {savedRecording.steps.length > 0 && pendingSteps.length === 0 ? (
            <section aria-label="Saved recording steps" className="space-y-3 rounded-xl border border-border bg-card p-4">
              <div>
                <h2 className="text-lg font-semibold">Saved version review</h2>
                <p className="text-sm text-muted-foreground">{savedRecording.name} · {savedRecording.steps.length} redacted steps</p>
              </div>
              <ol aria-label="Saved steps" className="space-y-2">
                {savedRecording.steps.map((step) => (
                  <li key={step.ordinal} className="rounded-lg border border-border px-3 py-2 text-sm">
                    <span className="mr-2 text-muted-foreground">{step.ordinal + 1}.</span>
                    {describeStep(step)}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {status ? <p role="status" aria-live="polite">{status}</p> : null}
        </>
      ) : null}
      {workspace && !loading && !error ? <p className="text-xs text-muted-foreground">Workspace: {workspace.name}</p> : null}
    </section>
  );
}
