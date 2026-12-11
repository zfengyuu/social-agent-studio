import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, afterEach, describe, it } from "node:test";
import { chromium } from "playwright";
import { createBrowserWorker, PROTOCOL_VERSION } from "./worker.mjs";

const profileA = "11111111-1111-4111-8111-111111111111";
const profileB = "22222222-2222-4222-8222-222222222222";
const storageA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const storageB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const extensionHash = "0123456789abcdef".repeat(4);

let root;
let worker;
let server;
let origin;

before(async () => {
  server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<!doctype html><title>Local profile fixture</title><main>Browser storage fixture</main>");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${server.address().port}/`;
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sas-sidecar-test-"));
  worker = createBrowserWorker({ chromium, profileRoot: root, headless: true, channel: "chromium", log: () => {} });
});

afterEach(async () => {
  await worker?.closeAll();
  await rm(root, { recursive: true, force: true });
});

after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

describe("browser sidecar protocol", () => {
  it("uses bundled Chromium with fixed extension flags for validated managed hashes", async () => {
    const extensionRoot = join(root, "extensions");
    const extensionPath = join(extensionRoot, extensionHash);
    await mkdir(extensionPath, { recursive: true });
    await writeFile(join(extensionPath, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Fixture", version: "1.0" }));
    let options;
    const isolatedWorker = createBrowserWorker({
      chromium: {
        launchPersistentContext: async (_directory, receivedOptions) => {
          options = receivedOptions;
          return { on() {}, async close() {} };
        },
      },
      profileRoot: root,
      extensionRoot,
      headless: false,
      channel: "chrome",
      log: () => {},
    });

    const response = await isolatedWorker.handle({
      id: 16,
      version: PROTOCOL_VERSION,
      method: "launch_profile",
      params: {
        profileId: profileA,
        storageKey: storageA,
        proxyServer: "socks5://127.0.0.1:43127",
        extensionHashes: [extensionHash],
      },
    });

    assert.equal(response.result.state, "running");
    assert.equal("channel" in options, false);
    const canonicalExtensionPath = await realpath(extensionPath);
    assert.deepEqual(options.args, [
      `--disable-extensions-except=${canonicalExtensionPath}`,
      `--load-extension=${canonicalExtensionPath}`,
    ]);
    assert.deepEqual(options.proxy, { server: "socks5://127.0.0.1:43127" });
    await isolatedWorker.closeAll();
  });

  it("keeps Chrome Stable for empty assignments and rejects arbitrary extension paths", async () => {
    let options;
    let launchCount = 0;
    const isolatedWorker = createBrowserWorker({
      chromium: {
        launchPersistentContext: async (_directory, receivedOptions) => {
          options = receivedOptions;
          launchCount += 1;
          return { on() {}, async close() {} };
        },
      },
      profileRoot: root,
      extensionRoot: join(root, "extensions"),
      headless: false,
      channel: "chrome",
      log: () => {},
    });
    const empty = await isolatedWorker.handle({
      id: 17, version: PROTOCOL_VERSION, method: "launch_profile",
      params: { profileId: profileA, storageKey: storageA, extensionHashes: [] },
    });
    assert.equal(empty.result.state, "running");
    assert.equal(options.channel, "chrome");
    assert.equal("args" in options, false);

    const invalid = await isolatedWorker.handle({
      id: 18, version: PROTOCOL_VERSION, method: "launch_profile",
      params: { profileId: profileB, storageKey: storageB, extensionHashes: ["../../outside"] },
    });
    assert.deepEqual(invalid.error, { code: "invalid_extension_reference" });
    assert.equal(launchCount, 1);
    await isolatedWorker.closeAll();
  });

  it("loads a local MV3 content script in real Playwright Chromium without network access", async () => {
    const extensionRoot = join(root, "managed-extensions");
    const extensionPath = join(extensionRoot, extensionHash);
    await mkdir(extensionPath, { recursive: true });
    await writeFile(join(extensionPath, "manifest.json"), JSON.stringify({
      manifest_version: 3,
      name: "Local extension smoke fixture",
      version: "1.0.0",
      content_scripts: [{ matches: ["http://127.0.0.1/*"], js: ["content.js"] }],
    }));
    await writeFile(join(extensionPath, "content.js"), "document.documentElement.dataset.sasExtension = 'loaded';");
    const isolatedWorker = createBrowserWorker({
      chromium,
      profileRoot: root,
      extensionRoot,
      headless: false,
      channel: "chrome",
      log: () => {},
    });

    const response = await isolatedWorker.handle({
      id: 19, version: PROTOCOL_VERSION, method: "launch_profile",
      params: { profileId: profileA, storageKey: storageA, extensionHashes: [extensionHash] },
    });
    assert.equal(response.result.state, "running");
    const page = isolatedWorker.contextForTest(profileA).pages()[0];
    await page.goto(origin);
    await page.waitForFunction(() => document.documentElement.dataset.sasExtension === "loaded", null, { timeout: 10_000 });
    assert.equal(await page.locator("html").getAttribute("data-sas-extension"), "loaded");
    await isolatedWorker.closeAll();
  });

  it("rejects a symlinked extension directory without exposing its resolved path", async () => {
    const { symlink } = await import("node:fs/promises");
    const extensionRoot = join(root, "managed-extensions");
    const outside = join(root, "outside-extension");
    await mkdir(outside, { recursive: true });
    await writeFile(join(outside, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "Outside", version: "1.0" }));
    await mkdir(extensionRoot);
    await symlink(outside, join(extensionRoot, extensionHash));
    const isolatedWorker = createBrowserWorker({
      chromium: { launchPersistentContext: async () => { throw new Error("must not launch"); } },
      profileRoot: root,
      extensionRoot,
      headless: false,
      channel: "chrome",
      log: () => {},
    });
    const response = await isolatedWorker.handle({
      id: 20, version: PROTOCOL_VERSION, method: "launch_profile",
      params: { profileId: profileA, storageKey: storageA, extensionHashes: [extensionHash] },
    });

    assert.deepEqual(response.error, { code: "invalid_extension_path" });
    assert.equal(JSON.stringify(response).includes(root), false);
    await isolatedWorker.closeAll();
  });

  it("rejects an unsupported protocol version and an unknown method safely", async () => {
    const versionError = await worker.handle({ id: 1, version: PROTOCOL_VERSION + 1, method: "status", params: {} });
    const methodError = await worker.handle({ id: 2, version: PROTOCOL_VERSION, method: "run_arbitrary_script", params: {} });

    assert.deepEqual(versionError.error, { code: "unsupported_protocol_version" });
    assert.deepEqual(methodError.error, { code: "unknown_method" });
    assert.equal(JSON.stringify(versionError).includes(root), false);
  });

  it("rejects malformed IDs and path-like storage keys without leaking paths", async () => {
    const response = await worker.handle({
      id: 3,
      version: PROTOCOL_VERSION,
      method: "launch_profile",
      params: { profileId: "../../outside", storageKey: "../../outside" },
    });

    assert.deepEqual(response.error, { code: "invalid_profile_reference" });
    assert.equal(JSON.stringify(response).includes(root), false);
  });

  it("passes a validated loopback proxy server to Playwright without proxy credentials", async () => {
    let options;
    const context = { on() {}, async close() {} };
    const isolatedWorker = createBrowserWorker({
      chromium: {
        launchPersistentContext: async (_directory, receivedOptions) => {
          options = receivedOptions;
          return context;
        },
      },
      profileRoot: root,
      headless: true,
      channel: "chromium",
      log: () => {},
    });
    const response = await isolatedWorker.handle({
      id: 13,
      version: PROTOCOL_VERSION,
      method: "launch_profile",
      params: {
        profileId: profileA,
        storageKey: storageA,
        proxyServer: "socks5://127.0.0.1:43127",
      },
    });

    assert.equal(response.result.state, "running");
    assert.deepEqual(options.proxy, { server: "socks5://127.0.0.1:43127" });
    assert.equal("username" in options.proxy, false);
    assert.equal("password" in options.proxy, false);
    await isolatedWorker.closeAll();
  });

  it("rejects remote proxy endpoints and credential-bearing sidecar parameters", async () => {
    let launchCount = 0;
    const isolatedWorker = createBrowserWorker({
      chromium: {
        launchPersistentContext: async () => {
          launchCount += 1;
          return { on() {}, async close() {} };
        },
      },
      profileRoot: root,
      headless: true,
      channel: "chromium",
      log: () => {},
    });
    const remote = await isolatedWorker.handle({
      id: 14, version: PROTOCOL_VERSION, method: "launch_profile",
      params: { profileId: profileA, storageKey: storageA, proxyServer: "socks5://proxy.example:1080" },
    });
    const credentials = await isolatedWorker.handle({
      id: 15, version: PROTOCOL_VERSION, method: "launch_profile",
      params: {
        profileId: profileB,
        storageKey: storageB,
        proxyServer: "socks5://127.0.0.1:43127",
        proxyUsername: "proxy-user",
        proxyPassword: "proxy-secret-canary",
      },
    });

    assert.deepEqual(remote.error, { code: "invalid_proxy_server" });
    assert.deepEqual(credentials.error, { code: "invalid_request" });
    assert.equal(launchCount, 0);
    assert.equal(JSON.stringify(remote).includes("proxy-secret-canary"), false);
    assert.equal(JSON.stringify(credentials).includes("proxy-secret-canary"), false);
    await isolatedWorker.closeAll();
  });

  it("isolates two profiles and preserves each profile's own local storage after close and reopen", async () => {
    const launchedA = await worker.handle({
      id: 4, version: PROTOCOL_VERSION, method: "launch_profile", params: { profileId: profileA, storageKey: storageA },
    });
    const launchedB = await worker.handle({
      id: 5, version: PROTOCOL_VERSION, method: "launch_profile", params: { profileId: profileB, storageKey: storageB },
    });
    assert.equal(launchedA.result.state, "running");
    assert.equal(launchedB.result.state, "running");

    const contextA = worker.contextForTest(profileA);
    const contextB = worker.contextForTest(profileB);
    await contextA.pages()[0].goto(origin);
    await contextB.pages()[0].goto(origin);
    await contextA.pages()[0].evaluate(() => localStorage.setItem("profile-marker", "alpha"));
    await contextB.pages()[0].evaluate(() => localStorage.setItem("profile-marker", "beta"));

    assert.equal(await contextA.pages()[0].evaluate(() => localStorage.getItem("profile-marker")), "alpha");
    assert.equal(await contextB.pages()[0].evaluate(() => localStorage.getItem("profile-marker")), "beta");
    assert.notEqual(contextA, contextB);

    await worker.handle({ id: 6, version: PROTOCOL_VERSION, method: "close_profile", params: { profileId: profileA } });
    await worker.handle({ id: 7, version: PROTOCOL_VERSION, method: "close_profile", params: { profileId: profileB } });
    await worker.handle({
      id: 8, version: PROTOCOL_VERSION, method: "launch_profile", params: { profileId: profileA, storageKey: storageA },
    });
    await worker.handle({
      id: 9, version: PROTOCOL_VERSION, method: "launch_profile", params: { profileId: profileB, storageKey: storageB },
    });

    const reopenedA = worker.contextForTest(profileA);
    const reopenedB = worker.contextForTest(profileB);
    await reopenedA.pages()[0].goto(origin);
    await reopenedB.pages()[0].goto(origin);
    assert.equal(await reopenedA.pages()[0].evaluate(() => localStorage.getItem("profile-marker")), "alpha");
    assert.equal(await reopenedB.pages()[0].evaluate(() => localStorage.getItem("profile-marker")), "beta");
  });

  it("returns only a stable error code when Playwright cannot launch a profile", async () => {
    const isolatedWorker = createBrowserWorker({
      chromium: { launchPersistentContext: async () => { throw new Error(`sensitive /private/path ${root}`); } },
      profileRoot: root,
      headless: true,
      channel: "chromium",
      log: () => {},
    });
    const response = await isolatedWorker.handle({
      id: 10, version: PROTOCOL_VERSION, method: "launch_profile", params: { profileId: profileA, storageKey: storageA },
    });

    assert.deepEqual(response.error, { code: "browser_launch_failed" });
    assert.equal(JSON.stringify(response).includes(root), false);
    await isolatedWorker.closeAll();
  });

  it("keeps stdout as JSON-RPC only and answers malformed input with a safe error", async () => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("./worker.mjs", import.meta.url))], {
      env: { ...process.env, SOCIAL_AGENT_BROWSER_ROOT: root },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const lines = createInterface({ input: child.stdout });
    const readResponse = async () => {
      const [line] = await once(lines, "line");
      return JSON.parse(line);
    };

    try {
      child.stdin.write("not-json\n");
      const malformed = await readResponse();
      assert.deepEqual(malformed.error, { code: "invalid_request" });
      assert.equal(JSON.stringify(malformed).includes(root), false);

      child.stdin.write(JSON.stringify({ id: 11, version: PROTOCOL_VERSION, method: "status", params: {} }) + "\n");
      const unknown = await readResponse();
      assert.deepEqual(unknown.error, { code: "unknown_method" });

      child.stdin.write(JSON.stringify({ id: 12, version: PROTOCOL_VERSION, method: "shutdown", params: {} }) + "\n");
      const shutdown = await readResponse();
      assert.equal(shutdown.result.state, "closed");
      await once(child, "exit");
    } finally {
      lines.close();
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  });
});
