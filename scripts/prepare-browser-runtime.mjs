import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pipeline } from "node:stream/promises";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const packageJson = JSON.parse(await readFile(join(projectRoot, "package.json"), "utf8"));
const nodeVersion = "26.14.0";
const playwrightVersion = "1.65.0";
const triple = execFileSync("rustc", ["--print", "host-tuple"], { encoding: "utf8" }).trim();
const expectedTriple = "aarch64-apple-darwin";
const [hostNodeMajor, hostNodeMinor] = process.versions.node.split(".").map(Number);

if (hostNodeMajor !== 26 || hostNodeMinor < 14) {
  throw new Error(`Runtime preparation requires Node >=26.14.0 <27; found ${process.version}.`);
}
if (triple !== expectedTriple) {
  throw new Error(`Browser runtime preparation supports only ${expectedTriple}; found ${triple}.`);
}
if (packageJson.dependencies?.playwright !== playwrightVersion) {
  throw new Error(`Playwright must be pinned to ${playwrightVersion} in package.json.`);
}

const generatedRoot = join(projectRoot, "src-tauri", "runtime-generated");
const nodePath = join(generatedRoot, "node", "bin", "node");
const nodeLicensePath = join(generatedRoot, "licenses", "NODE_LICENSE");
const workerPath = join(generatedRoot, "sidecar", "worker.mjs");
const markerPath = join(generatedRoot, "runtime.json");
const browsersPath = join(generatedRoot, "browsers");
const workerSource = join(projectRoot, "sidecar", "worker.mjs");
const workerHash = createHash("sha256").update(await readFile(workerSource)).digest("hex");
process.env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
const { chromium } = await import("playwright");
const chromiumExecutable = chromium.executablePath();
const runtimeMarker = {
  target: expectedTriple,
  node: nodeVersion,
  playwright: playwrightVersion,
  browser: "bundled-chromium",
  chromiumExecutable: relative(generatedRoot, chromiumExecutable),
  workerSha256: workerHash,
};
let previousMarker = {};
try {
  previousMarker = JSON.parse(await readFile(markerPath, "utf8"));
} catch {
  previousMarker = {};
}
let ready = false;
try {
  ready = JSON.stringify(previousMarker) === JSON.stringify(runtimeMarker)
    && existsSync(nodePath)
    && existsSync(nodeLicensePath)
    && existsSync(workerPath)
    && existsSync(join(generatedRoot, "sidecar", "node_modules", "playwright-core", "index.mjs"))
    && existsSync(chromiumExecutable);
} catch {
  ready = false;
}
if (ready) {
  process.stdout.write(`Browser runtime is ready for ${expectedTriple}.\n`);
  process.exit(0);
}

await mkdir(join(generatedRoot, "node", "bin"), { recursive: true });
await mkdir(join(generatedRoot, "licenses"), { recursive: true });
await mkdir(join(generatedRoot, "sidecar", "node_modules"), { recursive: true });
await mkdir(browsersPath, { recursive: true });

if (previousMarker.node !== nodeVersion || previousMarker.target !== expectedTriple) {
  await rm(join(generatedRoot, "node"), { recursive: true, force: true });
  await mkdir(dirname(nodePath), { recursive: true });
}
if (previousMarker.playwright !== playwrightVersion) {
  await rm(join(generatedRoot, "sidecar", "node_modules", "playwright-core"), { recursive: true, force: true });
}

if (!existsSync(nodePath) || !existsSync(nodeLicensePath)) {
  const archiveName = `node-v${nodeVersion}-darwin-arm64.tar.xz`;
  const baseUrl = `https://nodejs.org/dist/v${nodeVersion}`;
  const temporaryRoot = await mkdtemp(join(tmpdir(), "sas-node-runtime-"));
  try {
    const checksumResponse = await fetch(`${baseUrl}/SHASUMS256.txt`);
    if (!checksumResponse.ok) throw new Error("Could not verify the official Node.js runtime checksum.");
    const checksumLines = (await checksumResponse.text()).split(/\r?\n/);
    const expectedHash = checksumLines
      .map((line) => line.trim().split(/\s+/))
      .find(([, filename]) => filename === archiveName)?.[0];
    if (!expectedHash || !/^[a-f0-9]{64}$/i.test(expectedHash)) {
      throw new Error("The official Node.js checksum list did not contain the selected runtime archive.");
    }

    const archiveResponse = await fetch(`${baseUrl}/${archiveName}`);
    if (!archiveResponse.ok || !archiveResponse.body) throw new Error("Could not download the official Node.js runtime archive.");
    const archivePath = join(temporaryRoot, archiveName);
    await pipeline(archiveResponse.body, createWriteStream(archivePath));
    const archiveHash = createHash("sha256").update(await readFile(archivePath)).digest("hex");
    if (archiveHash.toLowerCase() !== expectedHash.toLowerCase()) {
      throw new Error("The downloaded Node.js runtime did not match its official SHA-256 checksum.");
    }

    const extractionPath = join(temporaryRoot, "extracted");
    await mkdir(extractionPath);
    const extraction = spawnSync("tar", ["-xJf", archivePath, "-C", extractionPath], { encoding: "utf8" });
    if (extraction.status !== 0) throw new Error("Could not extract the verified Node.js runtime archive.");
    const extractedRoot = join(extractionPath, `node-v${nodeVersion}-darwin-arm64`);
    const extractedNode = join(extractedRoot, "bin", "node");
    if (!existsSync(nodePath)) {
      await cp(extractedNode, nodePath);
      await chmod(nodePath, 0o755);
    }
    await cp(join(extractedRoot, "LICENSE"), nodeLicensePath);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

await cp(workerSource, workerPath);
await rm(join(generatedRoot, "sidecar", "node_modules", "playwright"), { recursive: true, force: true });
if (!existsSync(join(generatedRoot, "sidecar", "node_modules", "playwright-core", "index.mjs"))) {
  await cp(join(projectRoot, "node_modules", "playwright-core"), join(generatedRoot, "sidecar", "node_modules", "playwright-core"), { recursive: true });
}

if (!existsSync(chromiumExecutable)) {
  const result = spawnSync(process.execPath, [
    join(projectRoot, "node_modules", "playwright", "cli.js"),
    "install", "chromium", "--no-shell", "--no-progress",
  ], {
    cwd: projectRoot,
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsersPath },
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Playwright Chromium installation exited with status ${result.status ?? "unknown"}.`);
  }
  if (!existsSync(chromiumExecutable)) {
    throw new Error("Playwright did not install the Chromium executable pinned to its package revision.");
  }
}

await writeFile(markerPath, `${JSON.stringify(runtimeMarker, null, 2)}\n`, { mode: 0o600 });
process.stdout.write(`Prepared Node ${nodeVersion} and Playwright ${playwrightVersion} for ${expectedTriple}.\n`);
