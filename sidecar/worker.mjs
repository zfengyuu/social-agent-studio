import { chmod, lstat, mkdir, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";

export const PROTOCOL_VERSION = 1;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const RELAY_CREDENTIAL_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const EXTENSION_HASH_PATTERN = /^[0-9a-f]{64}$/;
const SUPPORTED_READ_HOSTS = [
  "facebook.com", "fb.watch", "instagram.com", "tiktok.com", "youtube.com", "youtu.be",
  "threads.net", "x.com", "twitter.com", "reddit.com", "redd.it", "whatsapp.com",
  "linkedin.com", "wordpress.com",
];
const MAX_URL_LENGTH = 2_048;
const MAX_VISIBLE_TEXT = 80_000;
const MAX_ARIA_SNAPSHOT = 20_000;
const MAX_PAGE_TITLE = 512;
const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const MAX_SCREENSHOT_BYTES = 8 * 1024 * 1024;
const MAX_SCREENSHOT_WIDTH = 1_920;
const MAX_SCREENSHOT_HEIGHT = 1_080;
const DEFAULT_NAVIGATION_TIMEOUT_MS = 15_000;
const SENSITIVE_URL_PARAM = /(?:token|secret|password|credential|signature|auth|api[_-]?key|session|code|state)/i;

function safeResponse(id, errorCode) {
  return { id, version: PROTOCOL_VERSION, error: { code: errorCode } };
}

function validParams(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSupportedReadHost(hostname) {
  return SUPPORTED_READ_HOSTS.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
}

function supportedReadRoot(hostname) {
  return SUPPORTED_READ_HOSTS.find((domain) => hostname === domain || hostname.endsWith(`.${domain}`)) ?? null;
}

function sameReadPlatform(source, target) {
  return target
    && (source.protocol === "http:"
      ? target.protocol === "http:" && target.hostname === source.hostname
      : target.protocol === "https:"
        && supportedReadRoot(target.hostname) === supportedReadRoot(source.hostname));
}

function parseReadUrl(value, allowHttpHosts) {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_URL_LENGTH || value !== value.trim()) {
    return null;
  }
  const authority = value.match(/^https?:\/\/([^/?#]*)/i)?.[1];
  if (!authority || authority.includes("@") || /[\u0000-\u0020\u007f]/.test(value)) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password || url.protocol === "javascript:" || url.protocol === "file:") return null;
  if (url.protocol === "https:") {
    if (url.port && url.port !== "443") return null;
    return isSupportedReadHost(url.hostname.toLowerCase()) ? url : null;
  }
  if (url.protocol === "http:" && allowHttpHosts.has(url.hostname.toLowerCase()) && allowHttpHosts.size > 0) {
    return url;
  }
  return null;
}

function safeTitle(value) {
  return value.slice(0, MAX_PAGE_TITLE);
}

function redactReadUrl(value) {
  const url = new URL(value);
  for (const key of [...url.searchParams.keys()]) {
    if (SENSITIVE_URL_PARAM.test(key)) url.searchParams.delete(key);
  }
  url.hash = "";
  return url.href;
}

function completeness(warnings, hasContent = true) {
  if (!hasContent) return "empty";
  return warnings.length === 0 ? "complete" : "partial";
}

function validLoopbackProxyServer(value) {
  if (typeof value !== "string") return false;
  try {
    const server = new URL(value);
    const port = Number(server.port);
    return server.protocol === "http:"
      && server.hostname === "127.0.0.1"
      && Number.isInteger(port) && port >= 1 && port <= 65535
      && !server.username && !server.password
      && (server.pathname === "" || server.pathname === "/")
      && !server.search && !server.hash;
  } catch {
    return false;
  }
}

function validRelayCredential(value) {
  return typeof value === "string" && RELAY_CREDENTIAL_PATTERN.test(value);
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
  allowHttpHosts = [],
  navigationTimeoutMs = DEFAULT_NAVIGATION_TIMEOUT_MS,
  maxDocumentBytes = MAX_DOCUMENT_BYTES,
  maxScreenshotBytes = MAX_SCREENSHOT_BYTES,
  log = (code) => process.stderr.write(`${JSON.stringify({ event: "browser_sidecar", code })}\n`),
}) {
  const sessions = new Map();
  const navigationByPage = new WeakMap();
  const readGuards = new WeakMap();
  const allowedHttpHosts = new Set(allowHttpHosts.map((host) => host.toLowerCase()));

  async function installReadGuard(page) {
    const existing = readGuards.get(page);
    if (existing) return existing;

    const state = {
      allowedUrl: null,
      redirectTarget: null,
      mainFrameId: null,
      redirectCount: 0,
      unsupportedRedirect: false,
      redirectLimit: false,
      timedOut: false,
      navigationFailure: false,
      responseTooLarge: false,
      httpStatus: null,
    };
    readGuards.set(page, state);
    const session = await page.context().newCDPSession(page);
    await session.send("Page.enable");
    const tree = await session.send("Page.getFrameTree");
    state.mainFrameId = tree.frameTree.frame.id;
    session.on("Page.frameNavigated", ({ frame }) => {
      if (!frame.parentId) state.mainFrameId = frame.id;
    });

    const fail = async (requestId, errorReason = "BlockedByClient") => {
      await session.send("Fetch.failRequest", { requestId, errorReason }).catch(() => {});
    };
    const continueRequest = async (event) => {
      await session.send("Fetch.continueRequest", { requestId: event.requestId });
    };
    const handlePausedRequest = async (event) => {
      if (event.frameId !== state.mainFrameId || event.resourceType !== "Document") {
        if (event.responseStatusCode !== undefined || event.responseErrorReason) {
          await session.send("Fetch.continueResponse", { requestId: event.requestId }).catch(() => continueRequest(event));
        } else {
          await continueRequest(event);
        }
        return;
      }

      const isResponse = event.responseStatusCode !== undefined || event.responseErrorReason !== undefined;
      if (!isResponse) {
        const requestUrl = parseReadUrl(event.request.url, allowedHttpHosts);
        if (event.request.method !== "GET" || !requestUrl || state.allowedUrl !== requestUrl.href) {
          state.unsupportedRedirect = true;
          await fail(event.requestId);
          return;
        }

        state.allowedUrl = null;
        const headers = Object.entries(event.request.headers ?? {})
          .filter(([name]) => name.toLowerCase() !== "accept-encoding")
          .map(([name, value]) => ({ name, value }));
        headers.push({ name: "Accept-Encoding", value: "identity" });
        await session.send("Fetch.continueRequest", { requestId: event.requestId, headers });
        return;
      }

      if (event.responseErrorReason) {
        state.navigationFailure = true;
        await fail(event.requestId, event.responseErrorReason);
        return;
      }

      const requestUrl = parseReadUrl(event.request.url, allowedHttpHosts);
      const responseHeaders = event.responseHeaders ?? [];
      const location = responseHeaders.find(({ name }) => name.toLowerCase() === "location")?.value;
      if (event.responseStatusCode >= 300 && event.responseStatusCode < 400 && location) {
        const target = requestUrl
          ? parseReadUrl(new URL(location, requestUrl).href, allowedHttpHosts)
          : null;
        if (!requestUrl || !sameReadPlatform(requestUrl, target)) {
          state.unsupportedRedirect = true;
          await fail(event.requestId);
          return;
        }
        state.redirectCount += 1;
        if (state.redirectCount > 8) {
          state.redirectLimit = true;
          await fail(event.requestId);
          return;
        }
        state.redirectTarget = target.href;
        await fail(event.requestId);
        return;
      }

      const contentLengthHeader = responseHeaders.find(({ name }) => name.toLowerCase() === "content-length")?.value;
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > maxDocumentBytes) {
        state.responseTooLarge = true;
        await fail(event.requestId);
        return;
      }
      const contentEncoding = responseHeaders.find(({ name }) => name.toLowerCase() === "content-encoding")?.value;
      if (contentEncoding && contentEncoding.toLowerCase() !== "identity") {
        state.navigationFailure = true;
        await fail(event.requestId);
        return;
      }

      let stream;
      const chunks = [];
      let totalBytes = 0;
      try {
        ({ stream } = await session.send("Fetch.takeResponseBodyAsStream", { requestId: event.requestId }));
        let eof = false;
        while (!eof) {
          const chunk = await session.send("IO.read", { handle: stream, size: Math.min(64 * 1024, maxDocumentBytes - totalBytes + 1) });
          const bytes = chunk.base64Encoded ? Buffer.from(chunk.data, "base64") : Buffer.from(chunk.data, "utf8");
          totalBytes += bytes.length;
          if (totalBytes > maxDocumentBytes) {
            state.responseTooLarge = true;
            await fail(event.requestId);
            await session.send("IO.close", { handle: stream }).catch(() => {});
            return;
          }
          if (bytes.length > 0) chunks.push(bytes);
          eof = chunk.eof;
        }
        await session.send("IO.close", { handle: stream });
        const fulfillHeaders = responseHeaders.filter(({ name }) => !["content-length", "transfer-encoding"].includes(name.toLowerCase()));
        fulfillHeaders.push({ name: "Content-Length", value: String(totalBytes) });
        state.httpStatus = event.responseStatusCode;
        await session.send("Fetch.fulfillRequest", {
          requestId: event.requestId,
          responseCode: event.responseStatusCode,
          responseHeaders: fulfillHeaders,
          body: Buffer.concat(chunks).toString("base64"),
        });
      } catch {
        state.navigationFailure = true;
        if (stream) await session.send("IO.close", { handle: stream }).catch(() => {});
        await fail(event.requestId, "Failed");
      }
    };

    session.on("Fetch.requestPaused", (event) => {
      void handlePausedRequest(event).catch(async () => {
        state.navigationFailure = true;
        await fail(event.requestId, "Failed");
      });
    });
    await session.send("Fetch.enable", {
      patterns: [
        { urlPattern: "*", resourceType: "Document", requestStage: "Request" },
        { urlPattern: "*", resourceType: "Document", requestStage: "Response" },
      ],
    });
    return state;
  }

  async function pageFor(profileId) {
    const context = sessions.get(profileId)?.context;
    if (!context) return null;
    const pages = context.pages().filter((page) => !page.isClosed());
    const page = pages.at(-1) ?? await context.newPage();
    await installReadGuard(page);
    return page;
  }

  function pageMetadata(page) {
    const metadata = navigationByPage.get(page) ?? { httpStatus: null, warnings: [] };
    const guard = readGuards.get(page);
    const warnings = [...metadata.warnings];
    if (guard?.unsupportedRedirect && !warnings.includes("unsupported_redirect")) warnings.push("unsupported_redirect");
    if (guard?.responseTooLarge && !warnings.includes("response_too_large")) warnings.push("response_too_large");
    if (guard?.redirectLimit && !warnings.includes("redirect_limit")) warnings.push("redirect_limit");
    return { ...metadata, warnings };
  }

  async function pageDetails(page) {
    const currentUrl = page.url();
    const sourceUrl = parseReadUrl(currentUrl, allowedHttpHosts)?.href ?? "";
    const title = sourceUrl ? await page.title().catch(() => "") : "";
    return {
      sourceUrl: sourceUrl ? redactReadUrl(sourceUrl) : "",
      title: safeTitle(title),
      capturedAt: new Date().toISOString(),
    };
  }

  async function navigate(profileId, requestedUrl) {
    const parsed = parseReadUrl(requestedUrl, allowedHttpHosts);
    if (!parsed) return { error: { code: "invalid_url" } };
    let page = await pageFor(profileId);
    if (!page) return { error: { code: "profile_not_running" } };

    let guard = await installReadGuard(page);
    guard.allowedUrl = null;
    guard.redirectTarget = null;
    guard.redirectCount = 0;
    guard.unsupportedRedirect = false;
    guard.redirectLimit = false;
    guard.timedOut = false;
    guard.navigationFailure = false;
    guard.responseTooLarge = false;
    guard.httpStatus = null;
    const warnings = [];
    let currentUrl = parsed.href;
    let settled = false;
    const previousPages = [];
    while (!settled) {
      const approvedUrl = new URL(currentUrl);
      approvedUrl.hash = "";
      guard.allowedUrl = approvedUrl.href;
      guard.redirectTarget = null;
      try {
        await page.goto(currentUrl, { waitUntil: "domcontentloaded", timeout: navigationTimeoutMs });
        settled = true;
      } catch (error) {
        if (guard.redirectTarget && guard.redirectCount <= 8) {
          currentUrl = guard.redirectTarget;
          previousPages.push(page);
          const context = sessions.get(profileId)?.context;
          if (!context) {
            settled = true;
            guard.navigationFailure = true;
            continue;
          }
          page = await context.newPage();
          const redirectCount = guard.redirectCount;
          guard = await installReadGuard(page);
          guard.redirectCount = redirectCount;
          continue;
        }
        if (error?.name === "TimeoutError") guard.timedOut = true;
        else if (!guard.unsupportedRedirect && !guard.redirectLimit && !guard.responseTooLarge) guard.navigationFailure = true;
        settled = true;
      }
    }

    if (guard.unsupportedRedirect && !warnings.includes("unsupported_redirect")) warnings.push("unsupported_redirect");
    if (guard.responseTooLarge && !warnings.includes("response_too_large")) warnings.push("response_too_large");
    if (guard.redirectLimit && !warnings.includes("redirect_limit")) warnings.push("redirect_limit");
    if (guard.navigationFailure && !warnings.includes("navigation_failed")) warnings.push("navigation_failed");
    if (guard.timedOut && !warnings.includes("navigation_timeout")) warnings.push("navigation_timeout");
    const httpStatus = guard.httpStatus;
    if (httpStatus !== null && httpStatus >= 400) warnings.push("http_error_status");
    const details = await pageDetails(page);
    if (guard.unsupportedRedirect) details.title = "";
    await Promise.all(previousPages.map((previousPage) => previousPage.close().catch(() => {})));
    const result = {
      requestedUrl: redactReadUrl(parsed.href),
      ...details,
      httpStatus,
      completeness: completeness(warnings),
      warnings,
      contentTrust: "untrusted",
    };
    navigationByPage.set(page, { httpStatus, warnings });
    return { result };
  }

  async function read(profileId) {
    const page = await pageFor(profileId);
    if (!page) return { error: { code: "profile_not_running" } };
    if (!parseReadUrl(page.url(), allowedHttpHosts)) {
      const details = await pageDetails(page);
      return {
        result: {
          ...details,
          httpStatus: null,
          visibleText: "",
          completeness: "empty",
          warnings: ["unsupported_source"],
          contentTrust: "untrusted",
        },
      };
    }
    const metadata = pageMetadata(page);
    if (metadata.warnings.includes("unsupported_redirect")) {
      const details = await pageDetails(page);
      return {
        result: {
          ...details,
          title: "",
          httpStatus: metadata.httpStatus,
          visibleText: "",
          completeness: "empty",
          warnings: metadata.warnings,
          contentTrust: "untrusted",
        },
      };
    }
    const warnings = [...metadata.warnings];
    let visibleText = "";
    try {
      const body = page.locator("body");
      if (await body.count() === 0) warnings.push("body_missing");
      else visibleText = await body.innerText({ timeout: navigationTimeoutMs });
    } catch {
      warnings.push("body_unavailable");
    }
    if (visibleText.length > MAX_VISIBLE_TEXT) {
      visibleText = visibleText.slice(0, MAX_VISIBLE_TEXT);
      warnings.push("text_truncated");
    }
    const details = await pageDetails(page);
    return {
      result: {
        ...details,
        httpStatus: metadata.httpStatus,
        visibleText,
        completeness: completeness(warnings, visibleText.trim().length > 0),
        warnings: [...new Set(warnings)],
        contentTrust: "untrusted",
      },
    };
  }

  async function snapshot(profileId) {
    const page = await pageFor(profileId);
    if (!page) return { error: { code: "profile_not_running" } };
    if (!parseReadUrl(page.url(), allowedHttpHosts)) {
      const details = await pageDetails(page);
      return {
        result: {
          ...details,
          httpStatus: null,
          ariaSnapshot: "",
          completeness: "empty",
          warnings: ["unsupported_source"],
          contentTrust: "untrusted",
        },
      };
    }
    const metadata = pageMetadata(page);
    if (metadata.warnings.includes("unsupported_redirect")) {
      const details = await pageDetails(page);
      return {
        result: {
          ...details,
          title: "",
          httpStatus: metadata.httpStatus,
          ariaSnapshot: "",
          completeness: "empty",
          warnings: metadata.warnings,
          contentTrust: "untrusted",
        },
      };
    }
    const warnings = [...metadata.warnings];
    let ariaSnapshot = "";
    try {
      const body = page.locator("body");
      if (await body.count() === 0) warnings.push("body_missing");
      else ariaSnapshot = await body.ariaSnapshot({ depth: 12, timeout: navigationTimeoutMs });
    } catch {
      warnings.push("snapshot_unavailable");
    }
    if (ariaSnapshot.length > MAX_ARIA_SNAPSHOT) {
      ariaSnapshot = ariaSnapshot.slice(0, MAX_ARIA_SNAPSHOT);
      warnings.push("snapshot_truncated");
    }
    const details = await pageDetails(page);
    return {
      result: {
        ...details,
        httpStatus: metadata.httpStatus,
        ariaSnapshot,
        completeness: completeness(warnings, ariaSnapshot.trim().length > 0),
        warnings: [...new Set(warnings)],
        contentTrust: "untrusted",
      },
    };
  }

  async function capture(profileId) {
    const page = await pageFor(profileId);
    if (!page) return { error: { code: "profile_not_running" } };
    const currentUrl = parseReadUrl(page.url(), allowedHttpHosts);
    const metadata = pageMetadata(page);
    if (!currentUrl || metadata.warnings.includes("unsupported_redirect")) {
      return { error: { code: "unsupported_source" } };
    }
    const viewport = page.viewportSize();
    if (!viewport || viewport.width < 1 || viewport.height < 1
      || viewport.width > MAX_SCREENSHOT_WIDTH || viewport.height > MAX_SCREENSHOT_HEIGHT) {
      return { error: { code: "screenshot_viewport_unsupported" } };
    }

    let png;
    try {
      png = await page.screenshot({
        type: "png",
        fullPage: false,
        scale: "css",
        animations: "disabled",
        caret: "hide",
        timeout: navigationTimeoutMs,
      });
    } catch {
      return { error: { code: "screenshot_failed" } };
    }
    if (png.byteLength === 0 || png.byteLength > maxScreenshotBytes) {
      return { error: { code: "screenshot_too_large" } };
    }

    const warnings = [...metadata.warnings];
    try {
      if (await page.locator("body").count() === 0) warnings.push("body_missing");
    } catch {
      warnings.push("body_unavailable");
    }
    const details = await pageDetails(page);
    return {
      result: {
        ...details,
        mimeType: "image/png",
        pngBase64: png.toString("base64"),
        httpStatus: metadata.httpStatus,
        completeness: completeness(warnings),
        warnings: [...new Set(warnings)],
      },
    };
  }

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
        case "navigate": {
          if (Object.keys(params).some((key) => !["profileId", "url"].includes(key))) {
            return safeResponse(id, "invalid_request");
          }
          if (typeof params.profileId !== "string" || !UUID_PATTERN.test(params.profileId)) {
            return safeResponse(id, "invalid_profile_reference");
          }
          return { id, version: PROTOCOL_VERSION, ...(await navigate(params.profileId, params.url)) };
        }
        case "read":
        case "snapshot": {
          if (Object.keys(params).some((key) => key !== "profileId")) {
            return safeResponse(id, "invalid_request");
          }
          if (typeof params.profileId !== "string" || !UUID_PATTERN.test(params.profileId)) {
            return safeResponse(id, "invalid_profile_reference");
          }
          const result = request.method === "read"
            ? await read(params.profileId)
            : await snapshot(params.profileId);
          return { id, version: PROTOCOL_VERSION, ...result };
        }
        case "capture": {
          if (Object.keys(params).some((key) => key !== "profileId")) {
            return safeResponse(id, "invalid_request");
          }
          if (typeof params.profileId !== "string" || !UUID_PATTERN.test(params.profileId)) {
            return safeResponse(id, "invalid_profile_reference");
          }
          return { id, version: PROTOCOL_VERSION, ...(await capture(params.profileId)) };
        }
        case "launch_profile": {
          const { profileId, storageKey } = params;
          if (Object.keys(params).some((key) => !["profileId", "storageKey", "proxyServer", "proxyUsername", "proxyPassword", "extensionHashes"].includes(key))) {
            return safeResponse(id, "invalid_request");
          }
          if (typeof profileId !== "string" || !UUID_PATTERN.test(profileId)
            || typeof storageKey !== "string" || !UUID_PATTERN.test(storageKey)) {
            return safeResponse(id, "invalid_profile_reference");
          }
          if (params.proxyServer !== undefined && !validLoopbackProxyServer(params.proxyServer)) {
            return safeResponse(id, "invalid_proxy_server");
          }
          const hasRelayCredentials = params.proxyUsername !== undefined || params.proxyPassword !== undefined;
          if ((params.proxyServer !== undefined
            && (!validRelayCredential(params.proxyUsername) || !validRelayCredential(params.proxyPassword)))
            || (params.proxyServer === undefined && hasRelayCredentials)) {
            return safeResponse(id, "invalid_proxy_credentials");
          }
          const extensionHashes = params.extensionHashes ?? [];
          if (!Array.isArray(extensionHashes)
            || extensionHashes.some((hash) => typeof hash !== "string" || !EXTENSION_HASH_PATTERN.test(hash))
            || new Set(extensionHashes).size !== extensionHashes.length) {
            return safeResponse(id, "invalid_extension_reference");
          }
          const extensionAssignmentIdentity = [...extensionHashes].sort();
          let extensionDirectories;
          try {
            extensionDirectories = await managedExtensionDirectories(extensionRoot, extensionAssignmentIdentity);
          } catch {
            return safeResponse(id, "invalid_extension_path");
          }
          const existing = sessions.get(profileId);
          if (existing) {
            if (existing.storageKey !== storageKey) {
              return safeResponse(id, "profile_identity_conflict");
            }
            const sameExtensionAssignments = existing.extensionHashes?.length === extensionAssignmentIdentity.length
              && existing.extensionHashes.every((hash, index) => hash === extensionAssignmentIdentity[index]);
            if (sameExtensionAssignments) {
              return { id, version: PROTOCOL_VERSION, result: { state: "running" } };
            }
            try {
              await closeProfile(profileId);
            } catch {
              return safeResponse(id, "browser_operation_failed");
            }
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
              : {
                  ...(channel ? { channel } : {}),
                  args: ["--disable-extensions"],
                }),
            ...(params.proxyServer ? {
              proxy: {
                server: params.proxyServer,
                username: params.proxyUsername,
                password: params.proxyPassword,
              },
            } : {}),
          });
          const session = { storageKey, extensionHashes: extensionAssignmentIdentity, context };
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
