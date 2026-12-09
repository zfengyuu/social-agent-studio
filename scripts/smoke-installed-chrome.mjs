import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { chromium } from "playwright";

const root = await mkdtemp(join(tmpdir(), "sas-system-chrome-smoke-"));
const server = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end("<!doctype html><title>Chrome profile smoke test</title><main>Local browser fixture</main>");
});

let context;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}/`;
  const launch = () => chromium.launchPersistentContext(root, {
    channel: "chrome",
    headless: true,
    acceptDownloads: false,
  });

  context = await launch();
  const page = context.pages()[0];
  await page.goto(origin);
  await page.evaluate(() => localStorage.setItem("profile-marker", "system-chrome"));
  await context.close();

  context = await launch();
  await context.pages()[0].goto(origin);
  assert.equal(await context.pages()[0].evaluate(() => localStorage.getItem("profile-marker")), "system-chrome");
  await context.close();
  context = undefined;
  process.stdout.write("Installed Chrome app-owned persistent-profile smoke passed.\n");
} finally {
  await context?.close().catch(() => {});
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await rm(root, { recursive: true, force: true });
}
