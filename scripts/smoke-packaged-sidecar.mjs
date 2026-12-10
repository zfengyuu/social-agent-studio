import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultRuntimeRoot = join(
  projectRoot,
  "src-tauri/target/release/bundle/macos/Social Agent Studio.app/Contents/Resources/runtime-generated",
);
const runtimeRoot = resolve(process.argv[2] ?? defaultRuntimeRoot);
const marker = JSON.parse(await readFile(join(runtimeRoot, "runtime.json"), "utf8"));

if (
  marker.target !== "aarch64-apple-darwin"
  || marker.node !== "26.14.0"
  || marker.playwright !== "1.65.0"
  || marker.browser !== "bundled-chromium"
  || typeof marker.chromiumExecutable !== "string"
  || isAbsolute(marker.chromiumExecutable)
  || marker.chromiumExecutable.split(/[\\/]/).includes("..")
) {
  throw new Error("Packaged browser runtime marker is unsupported or unsafe.");
}

const nodePath = join(runtimeRoot, "node/bin/node");
const workerPath = join(runtimeRoot, "sidecar/worker.mjs");
const playwrightCorePath = join(runtimeRoot, "sidecar/node_modules/playwright-core/index.mjs");
const playwrightCorePackagePath = join(runtimeRoot, "sidecar/node_modules/playwright-core/package.json");
const browsersPath = join(runtimeRoot, "browsers");
const chromiumPath = resolve(runtimeRoot, marker.chromiumExecutable);
const chromiumRelative = relative(runtimeRoot, chromiumPath);
if (chromiumRelative.startsWith(`..${sep}`) || chromiumRelative === "..") {
  throw new Error("Packaged Chromium executable escapes the runtime directory.");
}

await Promise.all([
  nodePath,
  workerPath,
  playwrightCorePath,
  playwrightCorePackagePath,
  chromiumPath,
].map((path) => access(path)));
const nodeVersion = spawnSync(nodePath, ["--version"], { encoding: "utf8" });
assert.equal(nodeVersion.status, 0, "packaged Node should run successfully");
assert.equal(nodeVersion.stdout.trim(), `v${marker.node}`, "packaged Node should match its marker");
const playwrightCorePackage = JSON.parse(await readFile(playwrightCorePackagePath, "utf8"));
assert.equal(playwrightCorePackage.version, marker.playwright, "Playwright-core should match its marker");
const workerHash = createHash("sha256").update(await readFile(workerPath)).digest("hex");
assert.equal(workerHash, marker.workerSha256, "packaged sidecar must match its runtime marker");

const tempRoot = await mkdtemp(join(tmpdir(), "sas-packaged-sidecar-smoke-"));
const browserRoot = join(tempRoot, "profiles");
const extensionRoot = join(tempRoot, "extensions");
await Promise.all([mkdir(browserRoot), mkdir(extensionRoot)]);

const profileId = "11111111-1111-4111-8111-111111111111";
const child = spawn(nodePath, [workerPath], {
  cwd: runtimeRoot,
  env: {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    PLAYWRIGHT_BROWSERS_PATH: browsersPath,
    SOCIAL_AGENT_BROWSER_ROOT: browserRoot,
    SOCIAL_AGENT_EXTENSION_ROOT: extensionRoot,
  },
  stdio: ["pipe", "pipe", "pipe"],
});

let stdout = "";
let stderr = "";
child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
const completion = new Promise((resolveExit, rejectExit) => {
  child.once("error", () => rejectExit(new Error("Packaged sidecar could not start.")));
  child.once("exit", (code) => {
    if (code === 0) resolveExit();
    else rejectExit(new Error("Packaged sidecar exited with a nonzero status."));
  });
});
const timeout = setTimeout(() => {
  child.kill("SIGKILL");
}, 10_000);

try {
  child.stdin.write(`${JSON.stringify({
    id: 1,
    version: 1,
    method: "get_profile_status",
    params: { profileId },
  })}\n`);
  child.stdin.write(`${JSON.stringify({ id: 2, version: 1, method: "shutdown", params: {} })}\n`);
  await completion;
  const responses = stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.deepEqual(responses, [
    { id: 1, version: 1, result: { state: "closed" } },
    { id: 2, version: 1, result: { state: "closed" } },
  ]);
  if (stderr.trim()) throw new Error("Packaged sidecar wrote unexpected diagnostic output.");
  console.log("Packaged Node + Playwright-core sidecar protocol smoke passed (2 RPC responses).");
} finally {
  clearTimeout(timeout);
  if (child.exitCode === null) child.kill("SIGKILL");
  await rm(tempRoot, { recursive: true, force: true });
}
