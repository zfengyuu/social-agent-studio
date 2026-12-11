import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(projectRoot, "src-tauri/runtime-generated/browsers");
const { chromium } = await import("playwright");
const baseUrl = "http://127.0.0.1:1420";
const vite = spawn(process.execPath, [
  resolve(projectRoot, "node_modules/vite/bin/vite.js"),
  "--host", "127.0.0.1",
  "--port", "1420",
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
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
      name: "Scheduler E2E workspace",
      timezone: "Asia/Ho_Chi_Minh",
      contentLanguage: "vi",
    };
    const profile = {
      id: "06fd34be-af58-4a93-9288-01fb25b39b9a",
      name: "Scheduler E2E profile",
      status: "active",
      archivedAt: null,
    };
    const calls = [];
    let schedules = [];
    window.__SAS_E2E_CALLS__ = calls;
    window.__TAURI_INTERNALS__ = {
      invoke: async (command, args = {}) => {
        calls.push({ command, args });
        switch (command) {
          case "heartbeat_profile_leases": return null;
          case "get_selected_workspace": return workspace;
          case "list_workflow_templates": return [];
          case "list_workflow_drafts": return [];
          case "list_profiles": return [profile];
          case "list_schedules": return schedules;
          case "preview_schedule_time":
            return {
              timezone: workspace.timezone,
              localDateTime: args.localDateTime,
              scheduledForUtc: "2027-01-02T03:30:00Z",
              offsetSeconds: 25200,
            };
          case "create_one_time_schedule": {
            const created = {
              id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
              profileId: args.profileId,
              name: args.name,
              timezone: workspace.timezone,
              localDateTime: args.localDateTime,
              scheduledForUtc: "2027-01-02T03:30:00Z",
              offsetSeconds: 25200,
              sourceCount: args.sourceUrls.length,
              state: "scheduled",
              jobBatchId: null,
              missedReason: null,
              failureReason: null,
              createdAt: "2026-12-11T00:00:00.000Z",
            };
            schedules = [created];
            return created;
          }
          case "cancel_schedule": {
            schedules = schedules.map((schedule) => schedule.id === args.scheduleId
              ? { ...schedule, state: "cancelled" }
              : schedule);
            return schedules.find((schedule) => schedule.id === args.scheduleId);
          }
          default: throw new Error(`Unexpected E2E IPC command: ${command}`);
        }
      },
    };
  });

  await page.goto(`${baseUrl}/automation`);
  await page.getByRole("heading", { name: "Automation catalog" }).waitFor();
  await page.getByRole("heading", { name: "One-time schedules" }).waitFor();
  await page.getByLabel("Schedule name").fill("E2E schedule");
  await page.getByLabel("Local date and time").fill("2027-01-02T10:30");
  await page.getByLabel("Source URLs").fill("https://www.facebook.com/groups/123");
  await page.getByText(/2027-01-02T03:30:00/).waitFor();

  const createButton = page.getByRole("button", { name: "Schedule once" });
  await createButton.waitFor();
  assert.equal(await createButton.isEnabled(), true, "a validated preview should enable schedule creation");
  await createButton.click();
  await page.getByRole("status").filter({ hasText: "One-time schedule created." }).waitFor();

  const createdRow = page.getByRole("group", { name: "E2E schedule" });
  await createdRow.getByRole("button", { name: "Cancel schedule" }).click();
  await createdRow.getByText("Cancelled", { exact: true }).waitFor();
  assert.equal(await createdRow.getByRole("button", { name: "Cancel schedule" }).count(), 0);

  const calls = await page.evaluate(() => window.__SAS_E2E_CALLS__);
  const allowedCommands = new Set([
    "heartbeat_profile_leases",
    "get_selected_workspace",
    "list_workflow_templates",
    "list_workflow_drafts",
    "list_profiles",
    "list_schedules",
    "preview_schedule_time",
    "create_one_time_schedule",
    "cancel_schedule",
  ]);
  assert.deepEqual(
    calls.map(({ command }) => command).filter((command) => !allowedCommands.has(command)),
    [],
    "only workspace/catalog/schedule IPC may be called by this E2E flow",
  );
  const createCall = calls.find(({ command }) => command === "create_one_time_schedule");
  assert.deepEqual(createCall?.args, {
    workspaceId: "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f",
    profileId: "06fd34be-af58-4a93-9288-01fb25b39b9a",
    name: "E2E schedule",
    expectedTimezone: "Asia/Ho_Chi_Minh",
    localDateTime: "2027-01-02T10:30",
    sourceUrls: ["https://www.facebook.com/groups/123"],
  });
  assert.equal(calls.some(({ command }) => [
    "run_job_batch",
    "launch_profile_browser",
    "publish_post",
    "reply_comment",
  ].includes(command)), false, "scheduling must not run a batch, open a browser, or write socially");
  process.stdout.write("Scheduler browser E2E passed: preview, create IPC, cancel UI, and no external execution.\n");
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
  if (vite.exitCode === null) await once(vite, "exit");
}
