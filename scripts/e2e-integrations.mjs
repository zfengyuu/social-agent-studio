import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(projectRoot, "src-tauri/runtime-generated/browsers");
const { chromium } = await import("playwright");
const baseUrl = "http://127.0.0.1:1423";
const workspaceId = "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f";
const privateKeyCanary = "E2E-only-private-key-canary";
const model = {
  providerKey: "openai",
  modelId: "gpt-5.4-mini",
  displayName: "GPT-5.4 mini",
  maxOutputTokens: 16,
};
const vite = spawn(process.execPath, [
  resolve(projectRoot, "node_modules/vite/bin/vite.js"),
  "--host", "127.0.0.1",
  "--port", "1423",
  "--strictPort",
], { cwd: projectRoot, stdio: ["ignore", "pipe", "pipe"] });
let viteOutput = "";
vite.stdout.setEncoding("utf8").on("data", (chunk) => { viteOutput += chunk; });
vite.stderr.setEncoding("utf8").on("data", (chunk) => { viteOutput += chunk; });

async function waitForVite() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (vite.exitCode !== null) throw new Error(`Vite exited before the E2E run:\n${viteOutput}`);
    try {
      const response = await fetch(`${baseUrl}/integrations`);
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
  await page.addInitScript(({ selectedWorkspaceId, curatedModel }) => {
    const calls = [];
    let keyState = "missing";
    let configuration = null;
    let usage = [];
    window.__SAS_E2E_CALLS__ = calls;
    window.__TAURI_INTERNALS__ = {
      invoke: async (command, args = {}) => {
        calls.push({ command, args });
        switch (command) {
          case "get_selected_workspace": return { id: selectedWorkspaceId };
          case "list_ai_models": return [curatedModel];
          case "get_ai_provider_configuration": return configuration;
          case "list_ai_provider_usage": return usage;
          case "get_ai_provider_key_status": return { state: keyState };
          case "save_ai_provider_key":
            if (args.workspaceId !== selectedWorkspaceId || typeof args.apiKey !== "string") {
              throw new Error("Unexpected key-save workspace or value shape");
            }
            keyState = "saved";
            return { state: keyState };
          case "configure_ai_provider":
            if (args.workspaceId !== selectedWorkspaceId) throw new Error("Unexpected provider workspace");
            configuration = {
              providerKey: args.providerKey,
              modelId: args.modelId,
              displayName: curatedModel.displayName,
              lastTestState: "not_tested",
              lastTestAt: null,
            };
            return configuration;
          case "test_ai_provider": {
            if (args.workspaceId !== selectedWorkspaceId) throw new Error("Unexpected test workspace");
            configuration = { ...configuration, lastTestState: "connected" };
            const testUsage = {
              modelId: curatedModel.modelId,
              inputTokens: 12,
              outputTokens: 2,
              totalTokens: 14,
              latencyMs: 321,
              createdAt: "2026-12-12T12:00:00.000Z",
            };
            usage = [testUsage];
            return { status: "connected", usage: testUsage };
          }
          default: throw new Error(`Unexpected E2E IPC command: ${command}`);
        }
      },
    };
  }, { selectedWorkspaceId: workspaceId, curatedModel: model });

  await page.goto(`${baseUrl}/integrations`);
  await page.getByRole("heading", { name: "Integrations" }).waitFor();
  await page.getByRole("heading", { name: "Connection test" }).waitFor();
  assert.match(await page.getByText(/fixed probe with no workspace content/i).textContent(), /may incur a small token charge/i);
  assert.equal(await page.getByRole("button", { name: "Test connection (may incur token charges)" }).isDisabled(), true,
    "testing remains disabled until both provider selection and Keychain status are ready");
  assert.equal(await page.evaluate(() => window.__SAS_E2E_CALLS__.some(({ command }) => command === "test_ai_provider")), false,
    "page load must never issue a provider request");

  await page.getByRole("button", { name: "Save provider and model" }).click();
  await page.getByText(/Saved as GPT-5\.4 mini\. Connection: Not tested\./).waitFor();
  const keyField = page.getByLabel("AI provider API key");
  await keyField.fill(privateKeyCanary);
  await page.getByRole("button", { name: "Save key" }).click();
  await page.waitForFunction(() => document.querySelector("#ai-provider-api-key")?.value === "");
  assert.equal(await keyField.inputValue(), "", "the API key field is cleared after the save action");

  const testButton = page.getByRole("button", { name: "Test connection (may incur token charges)" });
  await testButton.waitFor({ state: "visible" });
  assert.equal(await testButton.isEnabled(), true);
  await testButton.click();
  await page.getByText("The connection test succeeded. Only token counts and latency were saved.").waitFor();
  await page.getByText(/14 tokens \(12 input, 2 output\)/).waitFor();
  await page.getByText(/321 ms/).waitFor();
  assert.doesNotMatch(await page.locator("body").innerText(), /E2E-only-private-key-canary/);

  const calls = await page.evaluate(() => window.__SAS_E2E_CALLS__);
  const allowedCommands = new Set([
    "heartbeat_profile_leases",
    "get_selected_workspace",
    "list_ai_models",
    "get_ai_provider_configuration",
    "list_ai_provider_usage",
    "get_ai_provider_key_status",
    "configure_ai_provider",
    "save_ai_provider_key",
    "test_ai_provider",
  ]);
  assert.deepEqual(calls.map(({ command }) => command).filter((command) => !allowedCommands.has(command)), [],
    "the route may call only the scoped provider/key commands");
  const testCalls = calls.filter(({ command }) => command === "test_ai_provider");
  assert.equal(testCalls.length, 1, "one explicit user click produces exactly one provider test");
  assert.deepEqual(testCalls[0].args, { workspaceId });
  const keyCall = calls.find(({ command }) => command === "save_ai_provider_key");
  assert.equal(keyCall?.args.apiKey, privateKeyCanary, "only the Keychain save IPC receives the entered key");
  assert.equal(calls.filter(({ command }) => command !== "save_ai_provider_key")
    .some(({ args }) => JSON.stringify(args).includes(privateKeyCanary)), false);

  const navigation = await page.evaluate(() => {
    const entry = performance.getEntriesByType("navigation")[0];
    return entry ? Math.round(entry.domContentLoadedEventEnd) : null;
  });
  process.stdout.write(`Integrations browser E2E passed: scoped setup, cleared key input, explicit single test, safe usage; local DCL=${navigation} ms.\n`);
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
  if (vite.exitCode === null) await once(vite, "exit");
}
