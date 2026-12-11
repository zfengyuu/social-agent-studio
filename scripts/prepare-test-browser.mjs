import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const nodeVersion = "26.14.0";
const playwrightVersion = "1.65.0";
const expectedTriple = "aarch64-apple-darwin";
const [hostNodeMajor, hostNodeMinor] = process.versions.node.split(".").map(Number);
const triple = spawnSync("rustc", ["--print", "host-tuple"], { encoding: "utf8" });
if (triple.status !== 0) throw new Error("Could not determine the Rust host target for test browser preparation.");
if (hostNodeMajor !== 26 || hostNodeMinor < 14) {
  throw new Error(`Test browser preparation requires Node >=26.14.0 <27; found ${process.version}.`);
}
if (triple.stdout.trim() !== expectedTriple) {
  throw new Error(`Test browser preparation supports only ${expectedTriple}; found ${triple.stdout.trim()}.`);
}

const packageJson = JSON.parse(await readFile(join(projectRoot, "package.json"), "utf8"));
if (packageJson.dependencies?.playwright !== playwrightVersion) {
  throw new Error(`Playwright must be pinned to ${playwrightVersion} in package.json.`);
}

const browsersPath = join(projectRoot, "src-tauri", "test-generated", "playwright-browsers");
const markerPath = join(projectRoot, "src-tauri", "test-generated", "playwright-runtime.json");
process.env.PLAYWRIGHT_BROWSERS_PATH = browsersPath;
const { chromium } = await import("playwright");
const executablePath = chromium.executablePath();
const marker = { target: expectedTriple, node: nodeVersion, playwright: playwrightVersion, executablePath };
let previousMarker;
try {
  previousMarker = JSON.parse(await readFile(markerPath, "utf8"));
} catch {
  previousMarker = undefined;
}

if (JSON.stringify(previousMarker) === JSON.stringify(marker) && existsSync(executablePath)) {
  process.stdout.write(`Playwright test Chromium is ready for ${expectedTriple}.\n`);
  process.exit(0);
}

await mkdir(browsersPath, { recursive: true });
const result = spawnSync(process.execPath, [
  join(projectRoot, "node_modules", "playwright", "cli.js"),
  "install", "chromium", "--no-shell", "--no-progress",
], {
  cwd: projectRoot,
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsersPath },
  stdio: "inherit",
});
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`Playwright Chromium installation exited with status ${result.status ?? "unknown"}.`);
if (!existsSync(executablePath)) throw new Error("Playwright did not install the expected test Chromium executable.");

await writeFile(markerPath, `${JSON.stringify(marker, null, 2)}\n`, { mode: 0o600 });
process.stdout.write(`Prepared Playwright test Chromium ${playwrightVersion} for ${expectedTriple}.\n`);
