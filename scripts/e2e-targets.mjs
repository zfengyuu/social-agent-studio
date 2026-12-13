import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(projectRoot, "src-tauri/runtime-generated/browsers");
const { chromium } = await import("playwright");
const baseUrl = "http://127.0.0.1:1424";
const workspaceId = "54cc45d8-c3ee-4381-89bc-9ee10a6ab05f";
const pageIdentity = {
  id: "12345678-aaaa-4aaa-8aaa-1234567890ab",
  accountId: "12345678-bbbb-4bbb-8bbb-1234567890ab",
  platform: "facebook",
  kind: "page",
  externalId: "123456789",
  displayName: "Studio Page",
};
const personalIdentity = {
  ...pageIdentity,
  id: "12345678-cccc-4ccc-8ccc-1234567890ab",
  kind: "personal",
  externalId: "person-001",
  displayName: "Studio Profile",
};
const vite = spawn(process.execPath, [
  resolve(projectRoot, "node_modules/vite/bin/vite.js"),
  "preview",
  "--host", "127.0.0.1",
  "--port", "1424",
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

let browser;
const externalRequests = [];
try {
  await waitForVite();
  browser = await chromium.launch({ headless: true, channel: "chromium" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  await page.route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin !== baseUrl) {
      externalRequests.push(requestUrl.origin);
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
  await page.addInitScript(({ selectedWorkspaceId, identities }) => {
    window.__SAS_E2E_PERF__ = { lcp: null };
    new PerformanceObserver((entries) => {
      const lastEntry = entries.getEntries().at(-1);
      if (lastEntry) window.__SAS_E2E_PERF__.lcp = lastEntry.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
    const calls = [];
    let targets = [];
    const mappingIds = [
      "12345678-dddd-4ddd-8ddd-1234567890ab",
      "12345678-aaaa-4aaa-8aaa-1234567890ac",
      "12345678-bbbb-4bbb-8bbb-1234567890ac",
    ];
    const targetBase = (args) => ({
      mappingId: mappingIds[targets.length],
      identityId: args.identityId,
      identityName: identities.find((identity) => identity.id === args.identityId)?.displayName,
      identityExternalId: identities.find((identity) => identity.id === args.identityId)?.externalId,
      targetId: `98765432-eeee-4eee-8eee-1234567890a${targets.length}`,
      kind: args.kind,
      canonicalUrl: args.targetUrl,
      externalId: args.externalId,
      pageUrlConfirmedAt: args.confirmPageUrl ? "2026-12-12T12:00:00.000Z" : null,
      linkPermissionConfirmedAt: null,
      accessState: "unverified",
      postingPermission: "unknown",
      reviewSource: null,
      reviewedAt: null,
      membershipState: args.kind === "group" ? "pending" : null,
      membershipSource: null,
      membershipCheckedAt: null,
      relevanceNote: args.relevanceNote,
      readReady: false,
      postingReady: false,
    });
    const refreshReadiness = (target) => ({
      ...target,
      readReady: Boolean(target.linkPermissionConfirmedAt)
        && ["public", "authorized"].includes(target.accessState),
      postingReady: Boolean(target.linkPermissionConfirmedAt)
        && target.accessState === "authorized"
        && target.postingPermission === "allowed"
        && (target.kind === "page" || target.membershipState === "joined"),
    });
    window.__SAS_E2E_CALLS__ = calls;
    window.__TAURI_INTERNALS__ = {
      invoke: async (command, args = {}) => {
        calls.push({ command, args });
        switch (command) {
          case "heartbeat_profile_leases": return null;
          case "get_selected_workspace": return { id: selectedWorkspaceId };
          case "list_social_identities": return identities;
          case "list_facebook_targets": return targets;
          case "create_facebook_target": {
            if (args.kind === "page" && args.externalId !== identities.find((identity) => identity.id === args.identityId)?.externalId) {
              throw new Error("Page identity mismatch");
            }
            if (args.kind === "page" && args.confirmPageUrl !== true) {
              throw new Error("Page URL confirmation is required");
            }
            const created = targetBase(args);
            targets = [...targets, created];
            return created;
          }
          case "record_facebook_target_review": {
            if (args.confirmManualCheck !== true) throw new Error("Manual review was not confirmed");
            targets = targets.map((target) => target.mappingId === args.mappingId
              ? refreshReadiness({ ...target, accessState: args.accessState,
                postingPermission: args.postingPermission, reviewSource: "user_confirmation",
                reviewedAt: "2026-12-12T12:00:00.000Z" })
              : target);
            return targets[0];
          }
          case "record_facebook_group_membership": {
            if (args.confirmManualCheck !== true) throw new Error("Membership check was not confirmed");
            targets = targets.map((target) => target.mappingId === args.mappingId
              ? refreshReadiness({ ...target, membershipState: args.membershipState,
                membershipSource: args.membershipState === "pending" ? null : "user_confirmation",
                membershipCheckedAt: args.membershipState === "pending" ? null : "2026-12-12T12:01:00.000Z",
                relevanceNote: args.relevanceNote })
              : target);
            return targets[0];
          }
          case "set_identity_target_permission": {
            targets = targets.map((target) => target.mappingId === args.mappingId
              ? refreshReadiness({ ...target, linkPermissionConfirmedAt: "2026-12-12T12:02:00.000Z" })
              : target);
            return { id: args.mappingId, permissionState: "user_confirmed" };
          }
          case "read_facebook_page_posts": {
            if (args.limit !== 25 || args.accessToken !== "fixture-token") throw new Error("Invalid bounded Page read request");
            return {
              items: Array.from({ length: 25 }, (_, index) => {
                const id = `123456789_${1111 + index}`;
                const message = index === 0 ? "Fixture post" : `Fixture post ${index}`;
                return {
                  externalId: id,
                  canonicalUrl: `https://www.facebook.com/page-001/posts/${1111 + index}`,
                  message,
                  createdAt: "2026-12-12T10:00:00Z",
                  rawSource: { id, message },
                };
              }),
              hasMore: true,
              duplicateCount: 1,
              incompleteCount: 0,
              truncatedCount: 1,
              readId: "fixture-read-session",
            };
          }
          case "read_facebook_post_comments": {
            if (args.limit !== 25 || args.readId !== "fixture-read-session"
              || args.postExternalId !== "123456789_1111" || args.accessToken !== "fixture-token") {
              throw new Error("Invalid bounded comment read request");
            }
            return {
              items: [{
                externalId: "comment-001",
                parentExternalId: "123456789_1111",
                message: "Fixture comment",
                createdAt: null,
                rawSource: { id: "comment-001", message: "Fixture comment" },
              }],
              hasMore: false,
              duplicateCount: 0,
              incompleteCount: 0,
              truncatedCount: 0,
              readId: null,
            };
          }
          default: throw new Error(`Unexpected E2E IPC command: ${command}`);
        }
      },
    };
  }, { selectedWorkspaceId: workspaceId, identities: [pageIdentity, personalIdentity] });

  await page.goto(`${baseUrl}/#/targets`);
  await page.getByRole("heading", { name: "Facebook targets" }).waitFor();
  await page.getByLabel("Facebook URL").waitFor({ state: "visible" });
  const targetReadyMs = await page.evaluate(() => Math.round(performance.now()));
  await page.getByLabel("Facebook URL").fill("https://www.facebook.com/page-001");
  await page.getByLabel("Page target ID").fill("999999999");
  await page.getByLabel(/I manually confirmed this URL belongs to that Page ID/).check();
  assert.equal(await page.getByRole("button", { name: "Save target" }).isEnabled(), false,
    "an entered Page ID that differs from the selected Page identity cannot be saved");
  assert.equal((await page.evaluate(() => window.__SAS_E2E_CALLS__)).filter(({ command }) => command === "create_facebook_target").length, 0);

  await page.getByLabel("Facebook URL").fill("https://www.facebook.com/another-page");
  assert.equal(await page.getByRole("button", { name: "Save target" }).isEnabled(), false,
    "changing the Page URL clears its previous manual attestation");
  await page.getByLabel("Facebook URL").fill("https://www.facebook.com/page-001");
  await page.getByLabel("Page target ID").fill("123456789");
  assert.equal(await page.getByRole("button", { name: "Save target" }).isEnabled(), false,
    "changing the Page ID requires a new manual attestation");
  await page.getByLabel(/I manually confirmed this URL belongs to that Page ID/).check();
  await page.getByRole("button", { name: "Save target" }).click();
  await page.getByText("Page URL manually matched").waitFor();

  const pageUrl = "https://www.facebook.com/page-001";
  await page.getByRole("button", { name: `Confirm identity-target link for ${pageUrl}` }).click();
  await page.getByLabel(`Access status for Studio Page at ${pageUrl}`).selectOption("authorized");
  await page.getByLabel(`I checked access and posting permissions manually in Facebook for ${pageUrl}`).check();
  await page.getByRole("button", { name: `Save manual review for ${pageUrl}` }).click();
  await page.getByRole("heading", { name: "Read Page posts and comments" }).waitFor();
  await page.getByLabel("Facebook Page access token").fill("fixture-token");
  await page.getByLabel(/I confirm I can read this Page and authorize a read/).check();
  const readerCallsBefore = (await page.evaluate(() => window.__SAS_E2E_CALLS__)).filter(({ command }) => command.startsWith("read_facebook_"));
  assert.equal(readerCallsBefore.length, 0, "the token is not used until a read button is clicked");
  await page.getByRole("button", { name: "Read Page posts" }).click();
  await page.getByText(/Partial read: more results are available from Meta\. This request fetched at most 25 items/i).waitFor();
  await page.getByText(/1 additional unique entries were omitted because the response exceeded the request limit of 25/i).waitFor();
  assert.equal((await page.getByText("25 posts returned in this response · 1 duplicate IDs merged.").count()), 1);
  await page.getByRole("button", { name: "Read comments for Fixture post · post 123456789_1111" }).click();
  await page.getByText("Fixture comment", { exact: true }).waitFor();

  await page.getByLabel("Target type").selectOption("group");
  await page.getByLabel("Facebook identity").selectOption(personalIdentity.id);
  await page.getByLabel("Facebook URL").fill("https://www.facebook.com/groups/group-001");
  await page.getByLabel("Group relevance note").fill("Discuss product fit before posting.");
  await page.getByRole("button", { name: "Save target" }).click();
  await page.getByText("Pending membership").waitFor();
  assert.equal(await page.getByRole("option", { name: "Pending", exact: true }).count(), 0,
    "pending is displayed as the initial state, not offered as a manual check result");
  await page.getByLabel("Facebook URL").fill("https://www.facebook.com/groups/group-002");
  await page.getByRole("button", { name: "Save target" }).click();
  await page.getByText("https://www.facebook.com/groups/group-002", { exact: true }).waitFor();

  const reviewButtons = page.getByRole("button", { name: /^Save manual review for https:/ });
  assert.equal(await reviewButtons.count(), 3, "each target has a uniquely named manual-review control");
  const firstGroupUrl = "https://www.facebook.com/groups/group-001";
  const reviewButton = page.getByRole("button", { name: `Save manual review for ${firstGroupUrl}` });
  assert.equal(await reviewButton.isEnabled(), false, "review needs a checked manual-confirmation control");
  await page.getByLabel(`Access status for Studio Profile at ${firstGroupUrl}`).selectOption("authorized");
  await page.getByLabel(`Posting permission for Studio Profile at ${firstGroupUrl}`).selectOption("allowed");
  await page.getByLabel(`I checked access and posting permissions manually in Facebook for ${firstGroupUrl}`).check();
  await page.getByLabel(`Posting permission for Studio Profile at ${firstGroupUrl}`).selectOption("restricted");
  assert.equal(await reviewButton.isEnabled(), false, "changing review values clears the manual confirmation");
  await page.getByLabel(`Posting permission for Studio Profile at ${firstGroupUrl}`).selectOption("allowed");
  await page.getByLabel(`I checked access and posting permissions manually in Facebook for ${firstGroupUrl}`).check();
  await reviewButton.click();
  await page.getByText("User-confirmed manually").last().waitFor();

  const membershipButton = page.getByRole("button", { name: `Save membership check for ${firstGroupUrl}` });
  const membershipConfirmation = page.getByLabel(`I checked group membership manually in Facebook for ${firstGroupUrl}`);
  await membershipConfirmation.check();
  assert.equal(await membershipButton.isEnabled(), false,
    "membership cannot be manually checked without choosing a result");
  await membershipConfirmation.uncheck();
  await page.getByLabel(`Membership status for Studio Profile at ${firstGroupUrl}`).selectOption("joined");
  assert.equal(await membershipButton.isEnabled(), false, "changing membership status clears its manual confirmation");
  await membershipConfirmation.check();
  await membershipButton.click();
  await page.getByText("Joined (user-confirmed)").waitFor();
  await page.getByRole("button", { name: `Confirm identity-target link for ${firstGroupUrl}` }).click();
  await page.getByText("Posting checklist ready").waitFor();

  const calls = await page.evaluate(() => window.__SAS_E2E_CALLS__);
  const allowed = new Set([
    "heartbeat_profile_leases",
    "get_selected_workspace",
    "list_social_identities",
    "list_facebook_targets",
    "create_facebook_target",
    "confirm_facebook_page_url",
    "record_facebook_target_review",
    "record_facebook_group_membership",
    "set_identity_target_permission",
    "read_facebook_page_posts",
    "read_facebook_post_comments",
  ]);
  assert.deepEqual(calls.map(({ command }) => command).filter((command) => !allowed.has(command)), []);
  const createCalls = calls.filter(({ command }) => command === "create_facebook_target");
  assert.equal(createCalls.length, 3, "only the matching Page and two Groups were saved");
  assert.deepEqual(createCalls[0].args, {
    identityId: pageIdentity.id,
    kind: "page",
    targetUrl: "https://www.facebook.com/page-001",
    externalId: "123456789",
    confirmPageUrl: true,
    relevanceNote: null,
  });
  assert.equal(createCalls[1].args.targetUrl, "https://www.facebook.com/groups/group-001",
    "group URL is sent only to local SQLite IPC");
  assert.equal(createCalls[2].args.targetUrl, "https://www.facebook.com/groups/group-002");
  assert.equal(externalRequests.length, 0, `No external origin was requested: ${externalRequests.join(", ")}`);
  const metrics = await page.evaluate(() => {
    const entry = performance.getEntriesByType("navigation")[0];
    const resources = performance.getEntriesByType("resource");
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    return {
      dcl: entry ? Math.round(entry.domContentLoadedEventEnd) : null,
      fcp: fcp ? Math.round(fcp.startTime) : null,
      lcp: window.__SAS_E2E_PERF__.lcp === null ? null : Math.round(window.__SAS_E2E_PERF__.lcp),
      jsEncodedBytes: resources
        .filter((resource) => resource.name.endsWith(".js"))
        .reduce((total, resource) => total + resource.encodedBodySize, 0),
      jsResourceNames: resources
        .filter((resource) => resource.name.endsWith(".js"))
        .map((resource) => resource.name),
    };
  });
  await page.getByRole("link", { name: "Extensions" }).click();
  await page.getByRole("heading", { name: "Extension library" }).waitFor();
  const jsAfterExtensions = await page.evaluate(() => performance.getEntriesByType("resource")
    .filter((resource) => resource.name.endsWith(".js"))
    .map((resource) => resource.name));
  assert.ok(jsAfterExtensions.length > metrics.jsResourceNames.length,
    "the Extensions route should load its JavaScript chunk only after navigation");
  metrics.targetReady = targetReadyMs;
  process.stdout.write(`Production Facebook targets E2E passed: local allowlist, manual states, pending gate, no external requests; DCL=${metrics.dcl} ms, FCP=${metrics.fcp} ms, LCP=${metrics.lcp} ms, target-ready=${metrics.targetReady} ms, JS encoded=${Math.round(metrics.jsEncodedBytes / 1024)} KiB.\n`);
} finally {
  await browser?.close();
  vite.kill("SIGTERM");
  if (vite.exitCode === null) await once(vite, "exit");
}
