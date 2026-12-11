export type WorkflowRecordingStepInput = {
  action: "fill_redacted" | "select_option" | "click";
  targetKey: "sample-title" | "sample-category" | "save-local-sample";
  optionKey: "draft" | "review" | null;
};

export type WorkflowRecordingStep = WorkflowRecordingStepInput & {
  ordinal: number;
};

export type WorkflowRecordingSummary = {
  id: string;
  name: string;
  state: "draft";
  version: number;
  stepCount: number;
  createdAt: string;
  updatedAt: string;
};

export type WorkflowRecording = {
  id: string;
  name: string;
  state: "draft";
  version: number;
  fixtureId: "local_sample_v1";
  steps: WorkflowRecordingStep[];
};

export type FixtureState = {
  title: string;
  category: "draft" | "review";
  saved: boolean;
};

export const MAX_RECORDED_STEPS = 50;
export const REDACTED_REPLAY_VALUE = "Recorded sample";

export function appendRecorderStep(
  current: readonly WorkflowRecordingStepInput[],
  next: WorkflowRecordingStepInput,
): WorkflowRecordingStepInput[] {
  const previous = current[current.length - 1];
  if (
    next.action === "fill_redacted"
    && previous?.action === "fill_redacted"
    && previous.targetKey === next.targetKey
  ) {
    return [...current];
  }
  return [...current, next];
}

export function captureRecorderInteraction(
  target: EventTarget | null,
  eventType: "input" | "change" | "click",
): WorkflowRecordingStepInput | null {
  if (!(target instanceof Element)) return null;
  const element = target.closest<HTMLElement>("[data-recorder-target]");
  if (!element) return null;
  const targetKey = element.dataset.recorderTarget;

  if (
    eventType === "input"
    && element instanceof HTMLInputElement
    && targetKey === "sample-title"
    && element.type === "text"
    && (element.autocomplete === "" || element.autocomplete === "off")
  ) {
    return { action: "fill_redacted", targetKey: "sample-title", optionKey: null };
  }

  if (
    eventType === "change"
    && element instanceof HTMLSelectElement
    && targetKey === "sample-category"
    && (element.value === "draft" || element.value === "review")
  ) {
    return { action: "select_option", targetKey: "sample-category", optionKey: element.value };
  }

  if (
    eventType === "click"
    && element instanceof HTMLButtonElement
    && element.type === "button"
    && targetKey === "save-local-sample"
  ) {
    return { action: "click", targetKey: "save-local-sample", optionKey: null };
  }

  return null;
}

export function isSafeWorkflowRecording(value: unknown): value is WorkflowRecording {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const recording = value as Partial<WorkflowRecording>;
  if (
    typeof recording.id !== "string"
    || typeof recording.name !== "string"
    || recording.state !== "draft"
    || recording.fixtureId !== "local_sample_v1"
    || !Number.isInteger(recording.version)
    || (recording.version ?? 0) < 1
    || !Array.isArray(recording.steps)
    || recording.steps.length > MAX_RECORDED_STEPS
  ) {
    return false;
  }
  const allowedKeys = ["ordinal", "action", "targetKey", "optionKey"];
  return recording.steps.every((valueStep, ordinal) => {
    if (!valueStep || typeof valueStep !== "object" || Array.isArray(valueStep)) return false;
    const step = valueStep as Partial<WorkflowRecordingStep>;
    if (
      Object.keys(valueStep).some((key) => !allowedKeys.includes(key))
      || step.ordinal !== ordinal
    ) return false;
    if (step.action === "fill_redacted") {
      return step.targetKey === "sample-title" && step.optionKey === null;
    }
    if (step.action === "select_option") {
      return step.targetKey === "sample-category"
        && (step.optionKey === "draft" || step.optionKey === "review");
    }
    return step.action === "click"
      && step.targetKey === "save-local-sample"
      && step.optionKey === null;
  });
}

export function createInitialFixtureState(): FixtureState {
  return { title: "", category: "draft", saved: false };
}

export function replayRecorderSteps(
  initial: FixtureState,
  steps: readonly WorkflowRecordingStepInput[],
): FixtureState {
  const state = { ...initial };
  for (const step of steps) {
    if (step.action === "fill_redacted" && step.targetKey === "sample-title" && step.optionKey === null) {
      state.title = REDACTED_REPLAY_VALUE;
      state.saved = false;
    } else if (
      step.action === "select_option"
      && step.targetKey === "sample-category"
      && (step.optionKey === "draft" || step.optionKey === "review")
    ) {
      state.category = step.optionKey;
      state.saved = false;
    } else if (step.action === "click" && step.targetKey === "save-local-sample" && step.optionKey === null) {
      state.saved = true;
    }
  }
  return state;
}
