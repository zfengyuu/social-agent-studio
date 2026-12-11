import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(projectRoot, "src-tauri/runtime-generated/browsers");
const { chromium } = await import("playwright");
const baseUrl = "http://127.0.0.1:1421";
const profileId = "06fd34be-af58-4a93-9288-01fb25b39b9a";
const vite = spawn(process.execPath, [
  resolve(projectRoot, "node_modules/vite/bin/vite.js"),
  "--host", "127.0.0.1",
  "--port", "1421",
  "--strictPort",
], { cwd: projectRoot, stdio: ["ignore", "pipe", "pipe"] });
let viteOutput = "";
vite.stdout.setEncoding("utf8").on("data", (chunk) => { viteOutput += chunk; });
vite.stderr.setEncoding("utf8").on("data", (chunk) => { viteOutput += chunk; });

async function waitForVite() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (vite.exitCode !== null) throw new Error(`Vite exited before the E2E run:\n${viteOutput}`);
    try {
      const response = await fetch(`${baseUrl}/activity`);
      if (response.ok) return;
    } catch {
      // The local development server is still starting.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(`Vite did not start in time:\n${viteOutput}`);
}

let browser;
try {
  await waitForVite();
  browser = await chromium.launch({ headless: true, channel: "chromium" });
  const context = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1440, height: 1100 },
  });
  const page = await context.newPage();
  await page.route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin !== baseUrl) {
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
  await page.addInitScript(() => {
    const workspace = {
      id: "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
      name: "Activity E2E workspace",
      timezone: "Asia/Ho_Chi_Minh",
      contentLanguage: "vi",
    };
    const profile = {
      id: "06fd34be-af58-4a93-9288-01fb25b39b9a",
      name: "=E2E profile",
      status: "active",
      archivedAt: null,
    };
    const secondProfile = {
      id: "06fd34be-af58-4a93-9288-01fb25b39b90",
      name: "Second E2E profile",
      status: "active",
      archivedAt: null,
    };
    const batch = {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      name: "Activity read batch",
    };
    const jobId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const runId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    const events = [
      {
        id: "activity:8",
        recordKind: "activity",
        eventType: "run_finished",
        workspaceId: workspace.id,
        profileId: profile.id,
        profileName: profile.name,
        batchId: batch.id,
        batchName: batch.name,
        jobId,
        jobRunId: runId,
        fromState: "running",
        toState: "unknown_result",
        errorCode: null,
        occurredAt: "2026-12-11T10:00:03.000Z",
        durationMs: 3000,
      },
      {
        id: "activity:7",
        recordKind: "activity",
        eventType: "job_created",
        workspaceId: workspace.id,
        profileId: secondProfile.id,
        profileName: secondProfile.name,
        batchId: batch.id,
        batchName: batch.name,
        jobId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        jobRunId: null,
        fromState: "running",
        toState: "queued",
        errorCode: null,
        occurredAt: "2026-12-11T09:00:03.000Z",
        durationMs: 3000,
      },
    ];
    const calls = [];
    window.__SAS_E2E_CALLS__ = calls;
    window.__TAURI_INTERNALS__ = {
      invoke: async (command, args = {}) => {
        calls.push({ command, args });
        switch (command) {
          case "heartbeat_profile_leases": return null;
          case "get_selected_workspace": return workspace;
          case "list_profiles": return [profile, secondProfile];
          case "list_activity_events": {
            let filtered = events;
            if (args.profileId) filtered = filtered.filter((event) => event.profileId === args.profileId);
            if (args.eventType) filtered = filtered.filter((event) => event.eventType === args.eventType);
            if (args.outcome) filtered = filtered.filter((event) => event.toState === args.outcome);
            return filtered.slice(0, args.limit ?? 250);
          }
          case "get_activity_run_detail": return {
            runId,
            attempt: 1,
            state: "unknown_result",
            errorCode: null,
            startedAt: "2026-12-11T10:00:00.000Z",
            finishedAt: "2026-12-11T10:00:03.000Z",
            durationMs: 3000,
            jobId,
            profileId: profile.id,
            profileName: profile.name,
            batchId: batch.id,
            batchName: batch.name,
            sourceUrl: "https://www.facebook.com/groups/123",
            steps: [{
              stepKey: "read",
              state: "succeeded",
              errorCode: null,
              startedAt: "2026-12-11T10:00:00.000Z",
              finishedAt: "2026-12-11T10:00:03.000Z",
              durationMs: 3000,
              completeness: "complete",
              resultByteCount: 10,
              resultCharacterCount: 8,
            }],
          };
          case "open_activity_source": return null;
          default: throw new Error(`Unexpected E2E IPC command: ${command}`);
        }
      },
    };
  });

  await page.goto(`${baseUrl}/activity`);
  await page.getByRole("heading", { name: "Activity" }).waitFor();
  await page.getByRole("row").nth(2).waitFor();
  assert.equal(await page.getByRole("row").count(), 3, "the initial timeline shows both workspace runs");

  const profileFilter = page.getByRole("combobox", { name: "Profile" });
  await profileFilter.focus();
  await profileFilter.selectOption(profileId);
  await page.getByRole("row").nth(2).waitFor({ state: "detached" });
  assert.equal(await page.getByRole("row").count(), 2, "the profile filter narrows the timeline");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "Profile", "filter focus survives refresh");

  await page.getByRole("combobox", { name: "Event type" }).selectOption("run_finished");
  await page.getByRole("row").nth(2).waitFor({ state: "detached" });

  await page.getByRole("combobox", { name: "Outcome" }).selectOption("unknown_result");
  assert.equal(await page.getByRole("row").count(), 2, "the outcome filter narrows the timeline");
  await page.getByRole("button", { name: "View run details" }).click();
  const details = page.getByRole("region", { name: "Run details" });
  await details.getByText("Structured run evidence").waitFor();
  await details.getByText("Unknown result", { exact: true }).waitFor();
  await details.getByText("10 bytes · 8 characters").waitFor();
  await details.getByText(/Started:/).waitFor();
  await details.getByText(/Finished:/).waitFor();
  assert.equal(await page.getByText("private page body sentinel").count(), 0, "run details do not display page content");

  await details.getByRole("button", { name: "Open source page" }).click();
  await page.getByRole("status").filter({ hasText: "Source page opened" }).waitFor();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export filtered CSV" }).click();
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), "social-agent-studio-activity.csv");
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const csv = Buffer.concat(chunks).toString("utf8");
  assert.match(csv, /"'=E2E profile"/, "CSV neutralizes formula-leading profile names");
  assert.doesNotMatch(csv, /https:\/\//, "CSV excludes source URLs");

  const calls = await page.evaluate(() => window.__SAS_E2E_CALLS__);
  const allowedCommands = new Set([
    "heartbeat_profile_leases",
    "get_selected_workspace",
    "list_profiles",
    "list_activity_events",
    "get_activity_run_detail",
    "open_activity_source",
  ]);
  assert.deepEqual(
    calls.map(({ command }) => command).filter((command) => !allowedCommands.has(command)),
    [],
    "only selected-workspace activity IPC may run",
  );
  assert.ok(calls.some(({ command, args }) => command === "list_activity_events" && args.profileId === profileId));
  assert.ok(calls.some(({ command, args }) => command === "list_activity_events" && args.eventType === "run_finished"));
  assert.ok(calls.some(({ command, args }) => command === "list_activity_events" && args.outcome === "unknown_result"));
  assert.deepEqual(calls.find(({ command }) => command === "open_activity_source")?.args, {
    workspaceId: "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
    jobId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  });
  process.stdout.write("Activity browser E2E passed: workspace filters, unknown-result detail, safe source IPC, and formula-safe filtered CSV. Tauri IPC was mocked; no social action or external browser write was run.\n");
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
  if (vite.exitCode === null) await once(vite, "exit");
}
