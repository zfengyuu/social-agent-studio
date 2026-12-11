import { chmod, lstat, mkdir, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";

export const PROTOCOL_VERSION = 1;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const EXTENSION_HASH_PATTERN = /^[0-9a-f]{64}$/;

function safeResponse(id, errorCode) {
  return { id, version: PROTOCOL_VERSION, error: { code: errorCode } };
}

function validParams(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validLoopbackProxyServer(value) {
  if (typeof value !== "string") return false;
  try {
    const server = new URL(value);
    const port = Number(server.port);
    return server.protocol === "socks5:"
      && server.hostname === "127.0.0.1"
      && Number.isInteger(port) && port >= 1 && port <= 65535
      && !server.username && !server.password
      && (server.pathname === "" || server.pathname === "/")
      && !server.search && !server.hash;
  } catch {
    return false;
  }
}

async function ensureProfileDirectory(profileRoot, storageKey) {
  const rootPath = resolve(profileRoot);
  const targetPath = join(rootPath, storageKey);
  if (dirname(targetPath) !== rootPath) throw new Error("invalid profile directory");

  await mkdir(rootPath, { recursive: true, mode: 0o700 });
  const rootInfo = await lstat(rootPath);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error("invalid profile root");

  try {
    await mkdir(targetPath, { mode: 0o700 });
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
  }

  const targetInfo = await lstat(targetPath);
  if (targetInfo.isSymbolicLink() || !targetInfo.isDirectory()) throw new Error("invalid profile directory");
  const [canonicalRoot, canonicalTarget] = await Promise.all([realpath(rootPath), realpath(targetPath)]);
  if (dirname(canonicalTarget) !== canonicalRoot || canonicalTarget !== join(canonicalRoot, storageKey)) {
    throw new Error("profile directory escaped root");
  }
  await chmod(canonicalTarget, 0o700);
  return canonicalTarget;
}

async function managedExtensionDirectories(extensionRoot, extensionHashes) {
  if (!Array.isArray(extensionHashes)
    || extensionHashes.some((hash) => typeof hash !== "string" || !EXTENSION_HASH_PATTERN.test(hash))
    || new Set(extensionHashes).size !== extensionHashes.length) {
    throw new Error("invalid extension reference");
  }
  if (extensionHashes.length === 0) return [];
  if (typeof extensionRoot !== "string" || extensionRoot.length === 0) {
    throw new Error("extension storage unavailable");
  }

  const rootInfo = await lstat(extensionRoot);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error("invalid extension root");
  const canonicalRoot = await realpath(extensionRoot);
  if (canonicalRoot.includes(",")) throw new Error("unsupported extension path");
  const directories = [];
  for (const hash of extensionHashes) {
    const directory = join(canonicalRoot, hash);
    const info = await lstat(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("invalid extension directory");
    const canonicalDirectory = await realpath(directory);
    if (dirname(canonicalDirectory) !== canonicalRoot
      || basename(canonicalDirectory) !== hash
      || canonicalDirectory.includes(",")) {
      throw new Error("extension directory escaped managed root");
    }
    const manifestPath = join(canonicalDirectory, "manifest.json");
    const manifestInfo = await lstat(manifestPath);
    if (manifestInfo.isSymbolicLink() || !manifestInfo.isFile()) throw new Error("invalid extension manifest path");
    directories.push(canonicalDirectory);
  }
  return directories;
}

export function createBrowserWorker({
  chromium: browserType = chromium,
  profileRoot,
  extensionRoot = process.env.SOCIAL_AGENT_EXTENSION_ROOT,
  headless = false,
  channel,
  log = (code) => process.stderr.write(`${JSON.stringify({ event: "browser_sidecar", code })}\n`),
}) {
  const sessions = new Map();

  async function closeProfile(profileId) {
    const session = sessions.get(profileId);
    if (!session) return { state: "closed" };
    await session.context.close();
    if (sessions.get(profileId) === session) sessions.delete(profileId);
    return { state: "closed" };
  }

  async function closeAll() {
    const results = await Promise.allSettled([...sessions.keys()].map((profileId) => closeProfile(profileId)));
    return results.every((result) => result.status === "fulfilled");
  }

  async function handle(request) {
    const id = Number.isSafeInteger(request?.id) && request.id >= 0 ? request.id : null;
    if (!validParams(request) || id === null || typeof request.method !== "string") {
      return safeResponse(id, "invalid_request");
    }
    if (request.version !== PROTOCOL_VERSION) return safeResponse(id, "unsupported_protocol_version");
    const params = request.params;
    if (!validParams(params)) return safeResponse(id, "invalid_request");

    try {
      switch (request.method) {
        case "launch_profile": {
          const { profileId, storageKey } = params;
          if (Object.keys(params).some((key) => !["profileId", "storageKey", "proxyServer", "extensionHashes"].includes(key))) {
            return safeResponse(id, "invalid_request");
          }
          if (typeof profileId !== "string" || !UUID_PATTERN.test(profileId)
            || typeof storageKey !== "string" || !UUID_PATTERN.test(storageKey)) {
            return safeResponse(id, "invalid_profile_reference");
          }
          if (params.proxyServer !== undefined && !validLoopbackProxyServer(params.proxyServer)) {
            return safeResponse(id, "invalid_proxy_server");
          }
          const extensionHashes = params.extensionHashes ?? [];
          if (!Array.isArray(extensionHashes)
            || extensionHashes.some((hash) => typeof hash !== "string" || !EXTENSION_HASH_PATTERN.test(hash))
            || new Set(extensionHashes).size !== extensionHashes.length) {
            return safeResponse(id, "invalid_extension_reference");
          }
          let extensionDirectories;
          try {
            extensionDirectories = await managedExtensionDirectories(extensionRoot, extensionHashes);
          } catch {
            return safeResponse(id, "invalid_extension_path");
          }
          const existing = sessions.get(profileId);
          if (existing) {
            return existing.storageKey === storageKey
              ? { id, version: PROTOCOL_VERSION, result: { state: "running" } }
              : safeResponse(id, "profile_identity_conflict");
          }

          const userDataDir = await ensureProfileDirectory(profileRoot, storageKey);
          const context = await browserType.launchPersistentContext(userDataDir, {
            headless,
            acceptDownloads: false,
            ...(extensionDirectories.length
              ? {
                  args: [
                    `--disable-extensions-except=${extensionDirectories.join(",")}`,
                    `--load-extension=${extensionDirectories.join(",")}`,
                  ],
                }
              : channel ? { channel } : {}),
            ...(params.proxyServer ? { proxy: { server: params.proxyServer } } : {}),
          });
          const session = { storageKey, context };
          sessions.set(profileId, session);
          context.on("close", () => {
            if (sessions.get(profileId) === session) sessions.delete(profileId);
          });
          return { id, version: PROTOCOL_VERSION, result: { state: "running" } };
        }
        case "close_profile": {
          const { profileId } = params;
          if (typeof profileId !== "string" || !UUID_PATTERN.test(profileId)) {
            return safeResponse(id, "invalid_profile_reference");
          }
          return { id, version: PROTOCOL_VERSION, result: await closeProfile(profileId) };
        }
        case "get_profile_status": {
          const { profileId } = params;
          if (typeof profileId !== "string" || !UUID_PATTERN.test(profileId)) {
            return safeResponse(id, "invalid_profile_reference");
          }
          return {
            id,
            version: PROTOCOL_VERSION,
            result: { state: sessions.has(profileId) ? "running" : "closed" },
          };
        }
        case "shutdown": {
          const closed = await closeAll();
          return closed
            ? { id, version: PROTOCOL_VERSION, result: { state: "closed" } }
            : safeResponse(id, "browser_operation_failed");
        }
        default:
          return safeResponse(id, "unknown_method");
      }
    } catch {
      log("browser_operation_failed");
      return safeResponse(id, request.method === "launch_profile" ? "browser_launch_failed" : "browser_operation_failed");
    }
  }

  return {
    handle,
    closeAll,
    contextForTest(profileId) {
      return sessions.get(profileId)?.context;
    },
  };
}

export async function startProtocol({
  input = process.stdin,
  output = process.stdout,
  profileRoot = process.env.SOCIAL_AGENT_BROWSER_ROOT,
  extensionRoot = process.env.SOCIAL_AGENT_EXTENSION_ROOT,
} = {}) {
  const worker = createBrowserWorker({ profileRoot, extensionRoot, headless: false, channel: "chrome" });
  const lines = createInterface({ input, crlfDelay: Infinity });
  let shuttingDown = false;

  for await (const line of lines) {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      output.write(`${JSON.stringify(safeResponse(null, "invalid_request"))}\n`);
      continue;
    }

    const response = await worker.handle(request);
    output.write(`${JSON.stringify(response)}\n`);
    if (request?.method === "shutdown" && response.result?.state === "closed") {
      shuttingDown = true;
      break;
    }
  }

  if (!shuttingDown) await worker.closeAll();
  lines.close();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startProtocol().catch(() => {
    process.stderr.write(`${JSON.stringify({ event: "browser_sidecar", code: "startup_failed" })}\n`);
    process.exitCode = 1;
  });
}
