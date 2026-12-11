import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(projectRoot, "src-tauri/runtime-generated/browsers");
const { chromium } = await import("playwright");
const baseUrl = "http://127.0.0.1:1422";
const workspaceId = "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f";
const recordingId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const secretText = "E2E private text value";
const secretPassword = "E2E dummy password value";
const vite = spawn(process.execPath, [
  resolve(projectRoot, "node_modules/vite/bin/vite.js"),
  "--host", "127.0.0.1",
  "--port", "1422",
  "--strictPort",
], { cwd: projectRoot, stdio: ["ignore", "pipe", "pipe"] });
let viteOutput = "";
vite.stdout.setEncoding("utf8").on("data", (chunk) => { viteOutput += chunk; });
vite.stderr.setEncoding("utf8").on("data", (chunk) => { viteOutput += chunk; });

async function waitForVite() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (vite.exitCode !== null) throw new Error(`Vite exited before the E2E run:\n${viteOutput}`);
    try {
      const response = await fetch(`${baseUrl}/automation`);
      if (response.ok) return;
    } catch {
      // The local server is starting.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(`Vite did not start in time:\n${viteOutput}`);
}

function installLocalIpcMock(context) {
  return context.addInitScript(({ workspaceId: selectedWorkspaceId, recordingId: id }) => {
    const storageKey = "sas-e2e-workflow-recordings-v1";
    const calls = [];
    const workspace = {
      id: selectedWorkspaceId,
      name: "Workflow recorder E2E workspace",
      timezone: "Asia/Ho_Chi_Minh",
      contentLanguage: "vi",
    };
    const readRecords = () => {
      try {
        return JSON.parse(localStorage.getItem(storageKey) ?? "{}") ?? {};
      } catch {
        return {};
      }
    };
    const writeRecords = (records) => localStorage.setItem(storageKey, JSON.stringify(records));
    window.__SAS_E2E_CALLS__ = calls;
    window.__TAURI_INTERNALS__ = {
      invoke: async (command, args = {}) => {
        calls.push({ command, args });
        switch (command) {
          case "heartbeat_profile_leases": return null;
          case "get_selected_workspace": return workspace;
          case "list_workflow_templates": return [];
          case "list_workflow_drafts": return [];
          case "list_profiles": return [];
          case "list_schedules": return [];
          case "list_workflow_recordings": return Object.values(readRecords()).map((recording) => ({
            id: recording.id,
            name: recording.name,
            state: recording.state,
            version: recording.version,
            stepCount: recording.steps.length,
            createdAt: "2026-12-11T00:00:00.000Z",
            updatedAt: "2026-12-11T00:01:00.000Z",
          }));
          case "create_workflow_recording": {
            if (args.workspaceId !== selectedWorkspaceId) throw new Error("unexpected workspace");
            const detail = {
              id,
              name: args.name,
              state: "draft",
              version: 1,
              fixtureId: "local_sample_v1",
              steps: [],
            };
            writeRecords({ ...readRecords(), [id]: detail });
            return {
              id,
              name: args.name,
              state: "draft",
              version: 1,
              stepCount: 0,
              createdAt: "2026-12-11T00:00:00.000Z",
              updatedAt: "2026-12-11T00:00:00.000Z",
            };
          }
          case "get_workflow_recording": {
            if (args.workspaceId !== selectedWorkspaceId) throw new Error("unexpected workspace");
            const detail = readRecords()[args.recordingId];
            if (!detail) throw new Error("missing local fixture recording");
            return detail;
          }
          case "save_workflow_recording": {
            if (args.workspaceId !== selectedWorkspaceId || args.recordingId !== id) {
              throw new Error("unexpected local recording scope");
            }
            const records = readRecords();
            const current = records[id];
            if (!current || current.version !== args.expectedVersion) {
              throw { code: "workflow_recording_changed" };
            }
            const saved = {
              ...current,
              version: current.version + 1,
              steps: args.steps.map((step, ordinal) => ({ ...step, ordinal })),
            };
            writeRecords({ ...records, [id]: saved });
            return saved;
          }
          default: throw new Error(`Unexpected E2E IPC command: ${command}`);
        }
      },
    };
  }, { workspaceId, recordingId });
}

const forbiddenCommand = /(?:navigate_profile_page|read_profile_page|snapshot_profile_page|run_job_batch|create_profile_read_batch|claim_action_approval|approve_action_approval|publish_post|reply_comment|execute|run_workflow)/i;

async function runScenario(browser, scenarioNumber) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  await installLocalIpcMock(context);
  const blockedOrigins = [];
  await context.route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin !== baseUrl) {
      blockedOrigins.push(requestUrl.origin);
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });

  try {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/automation`);
    await page.getByRole("heading", { name: "Automation catalog" }).waitFor();
    const recorderSection = page.getByRole("region", { name: "Local fixture recordings" });
    await recorderSection.getByLabel("Recording name").fill(`E2E local fixture ${scenarioNumber}`);
    await recorderSection.getByRole("button", { name: "Create fixture recording" }).click();
    await recorderSection.getByRole("link", { name: "Open local recorder" }).waitFor();
    await recorderSection.getByRole("link", { name: "Open local recorder" }).click();

    await page.getByRole("heading", { name: "Local workflow recorder" }).waitFor();
    await page.getByRole("button", { name: "Start recording" }).click();
    await page.getByRole("textbox", { name: "Sample title" }).pressSequentially(secretText);
    await page.getByLabel("Password (excluded)").fill(secretPassword);
    await page.getByLabel("One-time code (excluded)").fill("012345");
    await page.getByRole("combobox", { name: "Sample category" }).selectOption("review");
    await page.getByRole("button", { name: "Save local sample" }).click();
    await page.getByRole("button", { name: "Stop recording" }).click();

    const review = page.getByRole("region", { name: "Recording review" });
    await review.getByText("Fill Sample title · value redacted").first().waitFor();
    const reviewText = await review.innerText();
    assert.equal(reviewText.includes(secretText), false, "typed text must never appear in the recorder review");
    assert.equal(reviewText.includes(secretPassword), false, "password must never appear in the recorder review");
    assert.equal(reviewText.includes("012345"), false, "one-time code must never appear in the recorder review");

    await review.getByRole("button", { name: "Save recording version" }).click();
    await page.getByText("Saved version 2").waitFor();
    const firstDocumentCalls = await page.evaluate(() => window.__SAS_E2E_CALLS__ ?? []);
    const saveCall = firstDocumentCalls.find((call) => call.command === "save_workflow_recording");
    assert.ok(saveCall, "the explicit save should call only the recorder persistence command");
    assert.deepEqual(saveCall.args.steps, [
      { action: "fill_redacted", targetKey: "sample-title", optionKey: null },
      { action: "select_option", targetKey: "sample-category", optionKey: "review" },
      { action: "click", targetKey: "save-local-sample", optionKey: null },
    ]);
    assert.equal(JSON.stringify(saveCall.args).includes(secretText), false);
    assert.equal(JSON.stringify(saveCall.args).includes(secretPassword), false);
    assert.ok(firstDocumentCalls.every((call) => !forbiddenCommand.test(call.command)));

    await page.reload();
    await page.getByRole("heading", { name: "Saved version review" }).waitFor();
    await page.getByRole("button", { name: "Replay saved version" }).click();
    await page.getByRole("status").filter({ hasText: "Fixture saved locally" }).waitFor();
    assert.equal(await page.getByRole("textbox", { name: "Sample title" }).inputValue(), "Recorded sample");
    assert.equal(await page.getByRole("combobox", { name: "Sample category" }).inputValue(), "review");
    const replayCalls = await page.evaluate(() => window.__SAS_E2E_CALLS__ ?? []);
    assert.ok(replayCalls.every((call) => !forbiddenCommand.test(call.command)));
    assert.deepEqual(blockedOrigins, [], "all non-local browser requests must remain blocked and unused");
    return { scenarioNumber, version: 2, steps: saveCall.args.steps.length, commands: [...new Set([...firstDocumentCalls, ...replayCalls].map((call) => call.command))] };
  } finally {
    await context.close();
  }
}

let browser;
try {
  await waitForVite();
  browser = await chromium.launch({ headless: true, channel: "chromium" });
  const results = [];
  results.push(await runScenario(browser, 1));
  results.push(await runScenario(browser, 2));
  assert.deepEqual(results.map((result) => result.steps), [3, 3]);
  assert.ok(results.every((result) => result.version === 2));
  console.log(JSON.stringify({ e2e: "workflow-recorder", scenarios: results }, null, 2));
} finally {
  if (browser) await browser.close();
  vite.kill("SIGTERM");
}
