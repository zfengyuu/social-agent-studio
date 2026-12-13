import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(projectRoot, "src-tauri/runtime-generated/browsers");
const { chromium } = await import("playwright");
const baseUrl = "http://127.0.0.1:1428";
const vite = spawn(process.execPath, [
  resolve(projectRoot, "node_modules/vite/bin/vite.js"),
  "preview",
  "--host", "127.0.0.1",
  "--port", "1428",
  "--strictPort",
], { cwd: projectRoot, stdio: ["ignore", "pipe", "pipe"] });
let viteOutput = "";
vite.stdout.setEncoding("utf8").on("data", (chunk) => { viteOutput += chunk; });
vite.stderr.setEncoding("utf8").on("data", (chunk) => { viteOutput += chunk; });

async function waitForVite() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (vite.exitCode !== null) throw new Error(`Vite exited before the E2E run:\n${viteOutput}`);
    try {
      if ((await fetch(`${baseUrl}/`)).ok) return;
    } catch {
      // Vite is still starting.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(`Vite did not start in time:\n${viteOutput}`);
}

const routes = [
  ["inbox", "Inbox & customer care"],
  ["content", "Content studio"],
  ["posts", "Publishing calendar"],
  ["analysis", "Analysis & insights"],
  ["agent", "Agent workspace"],
  ["office", "Agent office"],
  ["brain", "Company brain"],
  ["products", "Product knowledge"],
  ["skills", "Skills library"],
  ["ads", "Ads studio"],
];
const appRoutes = [
  ["", "Workspace overview"],
  ["profiles", "Accounts"],
  ["profiles/ui-check", "Profile details"],
  ["automation", "Automation catalog"],
  ["automation/recorder/ui-check", "Local workflow recorder"],
  ["jobs", "Job queue"],
  ["activity", "Activity"],
  ["inbox", "Inbox & customer care"],
  ["approvals", "Action approvals"],
  ["content", "Content studio"],
  ["posts", "Publishing calendar"],
  ["targets", "Facebook targets"],
  ["analysis", "Analysis & insights"],
  ["agent", "Agent workspace"],
  ["office", "Agent office"],
  ["brain", "Company brain"],
  ["products", "Product knowledge"],
  ["skills", "Skills library"],
  ["ads", "Ads studio"],
  ["network", "Network settings"],
  ["extensions", "Extension library"],
  ["integrations", "Integrations"],
  ["settings", "Workspace settings"],
  ["diagnostics", "Diagnostics"],
  ["design-system", "Design system"],
];
const pageErrors = [];
const externalRequests = [];
let browser;
try {
  await waitForVite();
  browser = await chromium.launch({ headless: true, channel: "chromium" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin !== baseUrl) {
      externalRequests.push(requestUrl.origin);
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });

  const renderTimes = [];
  async function openRoute(slug, heading) {
    const startedAt = await page.evaluate(() => performance.now());
    if (page.url().endsWith(`/#/${slug}`)) {
      await page.getByRole("heading", { name: heading, level: 1 }).waitFor();
    } else if (page.url().includes("/#/")) {
      await page.evaluate((nextSlug) => { window.location.hash = `#/${nextSlug}`; }, slug);
      await page.getByRole("heading", { name: heading, level: 1 }).waitFor();
    } else {
      await page.goto(`${baseUrl}/#/${slug}`);
      await page.getByRole("heading", { name: heading, level: 1 }).waitFor();
    }
    return Math.round(await page.evaluate((started) => performance.now() - started, startedAt));
  }

  for (const [slug, heading] of routes) {
    const renderMs = await openRoute(slug, heading);
    await page.getByRole("complementary", { name: "Preview status" }).waitFor();
    assert.equal(await page.getByText("This screen is planned but not implemented.").count(), 0,
      `${slug} must not fall back to the generic placeholder`);
    assert.equal(await page.getByText("Route unavailable").count(), 0,
      `${slug} must resolve to a page component`);
    renderTimes.push([slug, renderMs]);
  }

  await openRoute("inbox", "Inbox & customer care");
  await page.getByRole("tab", { name: "Needs human" }).click();
  assert.equal(await page.getByRole("tab", { name: "Needs human" }).getAttribute("aria-selected"), "true");
  assert.equal(await page.getByRole("button", { name: "Send reply unavailable" }).isDisabled(), true);

  await openRoute("content", "Content studio");
  await page.getByRole("button", { name: "Instagram" }).click();
  assert.equal(await page.getByRole("button", { name: "Instagram" }).getAttribute("aria-pressed"), "true");
  assert.equal(await page.getByRole("button", { name: /Save draft/ }).isDisabled(), true);

  await openRoute("posts", "Publishing calendar");
  await page.getByRole("button", { name: "List" }).click();
  await page.getByText("No publication records loaded").waitFor();
  assert.equal(await page.getByRole("button", { name: "Schedule post" }).isDisabled(), true);

  await openRoute("analysis", "Analysis & insights");
  await page.getByRole("button", { name: "7 days" }).click();
  assert.equal(await page.getByRole("button", { name: "7 days" }).getAttribute("aria-pressed"), "true");

  await openRoute("brain", "Company brain");
  await page.getByRole("tab", { name: "Memory & history" }).click();
  assert.equal(await page.getByRole("button", { name: "Approve memory" }).isDisabled(), true);

  await openRoute("products", "Product knowledge");
  await page.getByRole("searchbox", { name: "Search products" }).fill("no-match");
  await page.getByText("No preview examples match this search.").waitFor();

  await openRoute("skills", "Skills library");
  await page.getByRole("searchbox", { name: "Search example skills" }).fill("unmatched skill");
  await page.getByText("No example skills found").waitFor();
  assert.equal(await page.getByRole("button", { name: /Enable selected skill/ }).isDisabled(), true);

  await openRoute("ads", "Ads studio");
  await page.getByLabel("Primary text").fill("Preview copy only");
  await page.getByRole("region", { name: "Creative preview" }).getByText("Preview copy only").waitFor();
  assert.equal(await page.getByRole("button", { name: /Activate campaign/ }).first().isDisabled(), true);

  for (const [slug, heading] of appRoutes) {
    await openRoute(slug, heading);
    assert.equal(await page.getByText("Route unavailable").count(), 0,
      `${slug || "/"} must not show the route-unavailable state`);
    assert.equal(await page.getByText("Something went wrong").count(), 0,
      `${slug || "/"} must not show the app error boundary`);
  }

  assert.deepEqual(pageErrors, [], `Browser errors: ${pageErrors.join(" | ")}`);
  assert.deepEqual(externalRequests, [], `Unexpected external requests: ${externalRequests.join(", ")}`);
  console.log(`UI preview E2E passed: ${routes.length} routes; local interactions and disabled-write checks passed.`);
  console.log(`All-route UI smoke passed: ${appRoutes.length} navigation and detail routes resolved without route or app error states.`);
  console.log(`Route render latency (ms): ${renderTimes.map(([slug, ms]) => `${slug}=${ms}`).join(", ")}`);
  console.log("External requests: 0; browser errors: 0.");
} finally {
  if (browser) await browser.close();
  vite.kill("SIGTERM");
}
