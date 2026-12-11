import { describe, expect, it } from "vitest";
import {
  captureRecorderInteraction,
  createInitialFixtureState,
  appendRecorderStep,
  isSafeWorkflowRecording,
  replayRecorderSteps,
  type WorkflowRecordingStepInput,
} from "./recorder";

describe("local workflow recorder contract", () => {
  it("records only the fixed text-fill target and never includes its typed value", () => {
    const title = document.createElement("input");
    title.type = "text";
    title.autocomplete = "off";
    title.value = "private draft body";
    title.dataset.recorderTarget = "sample-title";

    expect(captureRecorderInteraction(title, "input")).toEqual({
      action: "fill_redacted",
      targetKey: "sample-title",
      optionKey: null,
    });
    expect(captureRecorderInteraction(title, "input")).not.toHaveProperty("value");
  });

  it("coalesces consecutive keystrokes into one redacted fill step", () => {
    const title = document.createElement("input");
    title.type = "text";
    title.autocomplete = "off";
    title.dataset.recorderTarget = "sample-title";
    let steps: WorkflowRecordingStepInput[] = [];
    for (const character of "Sample title typed one key at a time") {
      title.value += character;
      const captured = captureRecorderInteraction(title, "input");
      if (captured) steps = appendRecorderStep(steps, captured);
    }
    expect(steps).toEqual([
      { action: "fill_redacted", targetKey: "sample-title", optionKey: null },
    ]);
  });

  it("ignores passwords, OTP, email, files, hidden, sensitive autocomplete and unregistered controls", () => {
    const cases = [
      { type: "password", autocomplete: "current-password" },
      { type: "text", autocomplete: "one-time-code" },
      { type: "email", autocomplete: "email" },
      { type: "file", autocomplete: "off" },
      { type: "hidden", autocomplete: "off" },
      { type: "text", autocomplete: "cc-number" },
    ];

    for (const { type, autocomplete } of cases) {
      const input = document.createElement("input");
      input.type = type;
      input.setAttribute("autocomplete", autocomplete);
      input.dataset.recorderTarget = "sample-title";
      expect(captureRecorderInteraction(input, "input")).toBeNull();
    }

    const unregistered = document.createElement("input");
    unregistered.type = "text";
    expect(captureRecorderInteraction(unregistered, "input")).toBeNull();
  });

  it("records only the fixed category choices and local fixture save click", () => {
    const category = document.createElement("select");
    category.dataset.recorderTarget = "sample-category";
    category.innerHTML = '<option value="draft">Draft</option><option value="review">Review</option>';
    category.value = "review";
    expect(captureRecorderInteraction(category, "change")).toEqual({
      action: "select_option",
      targetKey: "sample-category",
      optionKey: "review",
    });
    category.add(new Option("External destination", "https://example.test/publish"));
    category.value = "https://example.test/publish";
    expect(captureRecorderInteraction(category, "change")).toBeNull();

    const button = document.createElement("button");
    button.type = "button";
    button.dataset.recorderTarget = "save-local-sample";
    const nested = document.createElement("span");
    button.append(nested);
    expect(captureRecorderInteraction(nested, "click")).toEqual({
      action: "click",
      targetKey: "save-local-sample",
      optionKey: null,
    });
  });

  it("rejects selector-like, script-like and unknown fixture targets", () => {
    const button = document.createElement("button");
    button.dataset.recorderTarget = "document.querySelector('button').click()";
    expect(captureRecorderInteraction(button, "click")).toBeNull();
    const external = document.createElement("button");
    external.dataset.recorderTarget = "publish-post";
    expect(captureRecorderInteraction(external, "click")).toBeNull();
  });

  it("replays saved redacted steps deterministically with a fixed harmless replacement", () => {
    const steps: WorkflowRecordingStepInput[] = [
      { action: "fill_redacted", targetKey: "sample-title", optionKey: null },
      { action: "select_option", targetKey: "sample-category", optionKey: "review" },
      { action: "click", targetKey: "save-local-sample", optionKey: null },
    ];

    expect(replayRecorderSteps(createInitialFixtureState(), steps)).toEqual({
      title: "Recorded sample",
      category: "review",
      saved: true,
    });
    expect(replayRecorderSteps(createInitialFixtureState(), steps)).toEqual(
      replayRecorderSteps(createInitialFixtureState(), steps),
    );
  });

  it("marks replay unsaved when an edit follows the local save click", () => {
    const steps: WorkflowRecordingStepInput[] = [
      { action: "click", targetKey: "save-local-sample", optionKey: null },
      { action: "fill_redacted", targetKey: "sample-title", optionKey: null },
    ];
    expect(replayRecorderSteps(createInitialFixtureState(), steps)).toEqual({
      title: "Recorded sample",
      category: "draft",
      saved: false,
    });
  });

  it("rejects persisted steps containing a value, selector or unknown object field", () => {
    const unsafe = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Unsafe fixture",
      state: "draft",
      version: 2,
      fixtureId: "local_sample_v1",
      steps: [{
        ordinal: 0,
        action: "fill_redacted",
        targetKey: "sample-title",
        optionKey: null,
        value: "must not be rendered or replayed",
      }],
    };
    expect(isSafeWorkflowRecording(unsafe)).toBe(false);
  });
});
