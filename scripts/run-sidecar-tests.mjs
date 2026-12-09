import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const browsersPath = join(projectRoot, "src-tauri", "test-generated", "playwright-browsers");
const result = spawnSync(process.execPath, ["--test", "sidecar/worker.test.mjs"], {
  cwd: projectRoot,
  env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsersPath },
  stdio: "inherit",
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
