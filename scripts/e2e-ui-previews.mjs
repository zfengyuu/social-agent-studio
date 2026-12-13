import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
process.env.PLAYWRIGHT_BROWSERS_PATH = resolve(projectRoot, "src-tauri/runtime-generated/browsers");
const { chromium } = await import("playwright");
const previewPort = Number.parseInt(process.env.SOCIAL_AGENT_E2E_PORT ?? "1428", 10);
assert.ok(Number.isInteger(previewPort) && previewPort > 0 && previewPort < 65536, "SOCIAL_AGENT_E2E_PORT must be a valid TCP port.");
const baseUrl = `http://127.0.0.1:${previewPort}`;
const vite = spawn(process.execPath, [
  resolve(projectRoot, "node_modules/vite/bin/vite.js"),
  "preview",
  "--host", "127.0.0.1",
  "--port", String(previewPort),
  "--strictPort",
  "--bypass-lock",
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

const appRoutes = [
  { slug: "", heading: { en: "Workspace overview", vi: "Tổng quan không gian làm việc" } },
  { slug: "profiles", heading: { en: "Accounts", vi: "Tài khoản" } },
  { slug: "profiles/ui-check", heading: { en: "Profile details", vi: "Chi tiết hồ sơ" } },
  { slug: "automation", heading: { en: "Automation catalog", vi: "Danh mục tự động hóa" } },
  { slug: "automation/recorder/ui-check", heading: { en: "Local workflow recorder", vi: "Trình ghi quy trình cục bộ" } },
  { slug: "jobs", heading: { en: "Job queue", vi: "Hàng đợi tác vụ" } },
  { slug: "activity", heading: { en: "Activity", vi: "Hoạt động" } },
  { slug: "inbox", heading: { en: "Inbox & customer care", vi: "Hộp thư & chăm sóc khách hàng" }, previewOnly: true },
  { slug: "approvals", heading: { en: "Action approvals", vi: "Phê duyệt hành động" } },
  { slug: "content", heading: { en: "Content studio", vi: "Studio nội dung" }, previewOnly: true },
  { slug: "posts", heading: { en: "Publishing calendar", vi: "Lịch xuất bản" }, previewOnly: true },
  { slug: "targets", heading: { en: "Facebook targets", vi: "Đối tượng Facebook" } },
  { slug: "analysis", heading: { en: "Analysis & insights", vi: "Phân tích & thông tin chuyên sâu" }, previewOnly: true },
  { slug: "agent", heading: { en: "Agent workspace", vi: "Không gian làm việc của Agent" }, previewOnly: true },
  { slug: "office", heading: { en: "Agent office", vi: "Văn phòng Agent" }, previewOnly: true },
  { slug: "brain", heading: { en: "Company brain", vi: "Bộ não doanh nghiệp" }, previewOnly: true },
  { slug: "products", heading: { en: "Product knowledge", vi: "Kiến thức sản phẩm" }, previewOnly: true },
  { slug: "skills", heading: { en: "Skills library", vi: "Thư viện kỹ năng" }, previewOnly: true },
  { slug: "ads", heading: { en: "Ads studio", vi: "Studio quảng cáo" }, previewOnly: true },
  { slug: "network", heading: { en: "Network settings", vi: "Cài đặt mạng" } },
  { slug: "extensions", heading: { en: "Extension library", vi: "Thư viện tiện ích mở rộng" } },
  { slug: "integrations", heading: { en: "Integrations", vi: "Tích hợp" } },
  { slug: "settings", heading: { en: "Workspace settings", vi: "Cài đặt không gian làm việc" } },
  { slug: "diagnostics", heading: { en: "Diagnostics", vi: "Chẩn đoán" } },
  { slug: "design-system", heading: { en: "Design system foundation", vi: "Nền tảng hệ thống thiết kế" } },
];
const previewRoutes = appRoutes.filter((route) => route.previewOnly);
const localeCopy = {
  en: {
    switchTo: "Switch language to English", switchBack: "Switch language to Vietnamese",
    toggleNavigation: "Toggle navigation", mobileNavigation: "Main navigation", mobileNavigationDescription: "Browse application pages.",
    searchButton: "Open route search", searchTitle: "Search routes", searchPlaceholder: "Search by name, group, route or feature ID", searchQuery: "Accounts",
    previewStatus: "Preview status", routeUnavailable: "Route unavailable", globalError: "This page ran into a problem.",
    inboxNeedsHuman: "Needs human", inboxSendUnavailable: "Send reply unavailable",
    saveDraft: "Save draft", list: "List", noPosts: "No publication records loaded", schedulePost: "Schedule post",
    sevenDays: "7 days", memoryTab: "Memory & history", approveMemory: "Approve memory",
    productsSearch: "Search products", productsNoMatches: "No preview examples match this search.",
    skillsSearch: "Search example skills", skillsNoMatches: "No example skills found",
    primaryText: "Primary text", creativePreview: "Creative preview", activateCampaign: "Activate campaign",
    openDialog: "Open dialog", dialogTitle: "Dialog preview", openSheet: "Open detail sheet", sheetTitle: "Detail sheet preview", close: "Close",
    themeDark: "Switch to dark theme", themeLight: "Switch to light theme",
  },
  vi: {
    switchTo: "Chuyển ngôn ngữ sang Tiếng Anh", switchBack: "Switch language to Vietnamese",
    toggleNavigation: "Bật/tắt điều hướng", mobileNavigation: "Điều hướng chính", mobileNavigationDescription: "Duyệt các trang trong ứng dụng.",
    searchButton: "Mở tìm kiếm trang", searchTitle: "Tìm kiếm trang", searchPlaceholder: "Tìm theo tên, nhóm, đường dẫn hoặc mã tính năng", searchQuery: "Tài khoản",
    previewStatus: "Tình trạng bản xem trước", routeUnavailable: "Trang chưa khả dụng", globalError: "Đã xảy ra sự cố khi mở trang này.",
    inboxNeedsHuman: "Cần nhân viên", inboxSendUnavailable: "Gửi câu trả lời chưa khả dụng",
    saveDraft: "Lưu bản nháp", list: "Danh sách", noPosts: "Chưa tải bản ghi bài đăng nào", schedulePost: "Lên lịch bài đăng",
    sevenDays: "7 ngày", memoryTab: "Bộ nhớ và lịch sử", approveMemory: "Phê duyệt bộ nhớ",
    productsSearch: "Tìm sản phẩm", productsNoMatches: "Không có ví dụ xem trước nào khớp nội dung tìm kiếm.",
    skillsSearch: "Tìm kỹ năng ví dụ", skillsNoMatches: "Không tìm thấy kỹ năng ví dụ",
    primaryText: "Văn bản chính", creativePreview: "Xem trước nội dung quảng cáo", activateCampaign: "Kích hoạt chiến dịch",
    openDialog: "Mở hộp thoại", dialogTitle: "Xem trước hộp thoại", openSheet: "Mở bảng chi tiết", sheetTitle: "Xem trước bảng chi tiết", close: "Đóng",
    themeDark: "Chuyển sang giao diện tối", themeLight: "Chuyển sang giao diện sáng",
  },
};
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

  await page.goto(`${baseUrl}/#/`);
  await page.waitForFunction(() => document.documentElement.lang === "vi");
  assert.equal(await page.evaluate(() => localStorage.getItem("social-agent-studio-ui-locale")), null,
    "A fresh browser profile should not require a saved locale to start in Vietnamese.");

  async function selectLocale(locale) {
    const current = await page.locator("html").getAttribute("lang");
    if (current !== locale) {
      const switchName = locale === "en" ? localeCopy.vi.switchTo : localeCopy.en.switchBack;
      await page.getByRole("button", { name: switchName }).click();
      await page.waitForFunction((expected) => document.documentElement.lang === expected, locale);
      await page.waitForFunction((expected) => localStorage.getItem("social-agent-studio-ui-locale") === expected, locale);
      assert.equal(await page.locator("html").getAttribute("lang"), locale, `document.lang must match ${locale}`);
      assert.equal(await page.evaluate(() => localStorage.getItem("social-agent-studio-theme")), "light",
        "Changing UI locale must not alter the theme preference.");
    }
  }

  async function checkRouteSearch(locale) {
    const copy = localeCopy[locale];
    await openRoute("", appRoutes[0].heading[locale]);
    await page.getByRole("button", { name: copy.searchButton }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: copy.searchTitle }).waitFor();
    await dialog.getByRole("textbox", { name: copy.searchTitle }).fill(copy.searchQuery);
    const result = dialog.getByRole("link", { name: new RegExp(copy.searchQuery, "i") });
    await result.click();
    await page.getByRole("heading", { level: 1, name: appRoutes[1].heading[locale] }).waitFor();
  }

  async function checkDialogAndFocus(locale) {
    const copy = localeCopy[locale];
    const route = appRoutes.find((item) => item.slug === "design-system");
    await openRoute(route.slug, route.heading[locale]);
    const trigger = page.getByRole("button", { name: copy.openDialog });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: copy.dialogTitle }).waitFor();
    await dialog.getByRole("button", { name: copy.close }).click();
    await dialog.waitFor({ state: "hidden" });
    await trigger.waitFor({ state: "visible" });
    assert.equal(await trigger.evaluate((element) => element === document.activeElement), true,
      "Closing a dialog must return focus to its trigger.");

    await page.getByRole("button", { name: copy.openSheet }).click();
    const sheet = page.getByRole("dialog", { name: copy.sheetTitle });
    await sheet.getByRole("button", { name: copy.close }).click();
    await sheet.waitFor({ state: "hidden" });
  }

  async function checkMobileNavigation(locale) {
    const copy = localeCopy[locale];
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: copy.toggleNavigation }).click();
    const sidebar = page.getByRole("dialog", { name: copy.mobileNavigation });
    await sidebar.waitFor();
    await sidebar.getByRole("navigation", { name: copy.mobileNavigation }).waitFor();
    assert.equal(await sidebar.locator('[data-slot="sheet-description"]').textContent(), copy.mobileNavigationDescription,
      `The mobile navigation accessible description must be localized in ${locale}.`);
    await page.keyboard.press("Escape");
    await sidebar.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1440, height: 1000 });
  }

  async function checkPreviewInteractions(locale) {
    const copy = localeCopy[locale];
    const heading = (slug) => appRoutes.find((item) => item.slug === slug).heading[locale];

    await openRoute("inbox", heading("inbox"));
    await page.getByRole("tab", { name: copy.inboxNeedsHuman }).click();
    assert.equal(await page.getByRole("tab", { name: copy.inboxNeedsHuman }).getAttribute("aria-selected"), "true");
    assert.equal(await page.getByRole("button", { name: copy.inboxSendUnavailable }).isDisabled(), true);

    await openRoute("content", heading("content"));
    await page.getByRole("button", { name: "Instagram" }).click();
    assert.equal(await page.getByRole("button", { name: "Instagram" }).getAttribute("aria-pressed"), "true");
    assert.equal(await page.getByRole("button", { name: new RegExp(copy.saveDraft) }).isDisabled(), true);

    await openRoute("posts", heading("posts"));
    await page.getByRole("button", { name: copy.list }).click();
    await page.getByText(copy.noPosts).waitFor();
    assert.equal(await page.getByRole("button", { name: copy.schedulePost }).isDisabled(), true);

    await openRoute("analysis", heading("analysis"));
    await page.getByRole("button", { name: copy.sevenDays }).click();
    assert.equal(await page.getByRole("button", { name: copy.sevenDays }).getAttribute("aria-pressed"), "true");

    await openRoute("brain", heading("brain"));
    await page.getByRole("tab", { name: copy.memoryTab }).click();
    assert.equal(await page.getByRole("button", { name: copy.approveMemory }).isDisabled(), true);

    await openRoute("products", heading("products"));
    await page.getByRole("searchbox", { name: copy.productsSearch }).fill("no-match");
    await page.getByText(copy.productsNoMatches).waitFor();

    await openRoute("skills", heading("skills"));
    await page.getByRole("searchbox", { name: copy.skillsSearch }).fill("unmatched skill");
    await page.getByText(copy.skillsNoMatches).waitFor();
    assert.equal(await page.getByRole("button", { name: /enable selected skill|bật kỹ năng đã chọn/i }).isDisabled(), true);

    await openRoute("ads", heading("ads"));
    await page.getByLabel(copy.primaryText).fill("Preview copy only");
    await page.getByRole("region", { name: copy.creativePreview }).getByText("Preview copy only").waitFor();
    assert.equal(await page.getByRole("button", { name: new RegExp(copy.activateCampaign, "i") }).first().isDisabled(), true);
  }

  for (const locale of ["vi", "en"]) {
    await selectLocale(locale);
    await page.waitForFunction((expected) => document.documentElement.lang === expected, locale);
    for (const route of appRoutes) {
      const renderMs = await openRoute(route.slug, route.heading[locale]);
      assert.equal(await page.getByText(localeCopy[locale].routeUnavailable).count(), 0,
        `${route.slug || "/"} must not show the route-unavailable state in ${locale}`);
      assert.equal(await page.getByText(localeCopy[locale].globalError).count(), 0,
        `${route.slug || "/"} must not show the app error boundary in ${locale}`);
      if (route.previewOnly) {
        await page.getByRole("complementary", { name: localeCopy[locale].previewStatus }).waitFor();
        renderTimes.push([`${locale}:${route.slug}`, renderMs]);
      }
    }
    await checkRouteSearch(locale);
    await checkDialogAndFocus(locale);
    await checkMobileNavigation(locale);
    await checkPreviewInteractions(locale);

    const ads = appRoutes.find((route) => route.slug === "ads");
    await openRoute(ads.slug, ads.heading[locale]);
    await page.screenshot({ path: `/tmp/social-agent-studio-${locale}-light-desktop.png`, fullPage: true });
    await page.getByRole("button", { name: localeCopy[locale].themeDark }).click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    await page.screenshot({ path: `/tmp/social-agent-studio-${locale}-dark-desktop.png`, fullPage: true });
    await page.getByRole("button", { name: localeCopy[locale].themeLight }).click();
    await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `/tmp/social-agent-studio-${locale}-light-mobile.png`, fullPage: true });
    const width = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth }));
    assert.ok(width.document <= width.viewport + 2, `No horizontal overflow on the ${locale} narrow Ads screen: ${JSON.stringify(width)}`);
    await page.setViewportSize({ width: 1440, height: 1000 });
  }

  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  assert.equal(await page.evaluate(() => localStorage.getItem("social-agent-studio-ui-locale")), "en",
    "The English UI locale should persist after a page restart.");
  await selectLocale("vi");
  await page.reload();
  await page.waitForFunction(() => document.documentElement.lang === "vi");
  assert.equal(await page.evaluate(() => localStorage.getItem("social-agent-studio-ui-locale")), "vi",
    "The Vietnamese UI locale should persist after a page restart.");

  assert.deepEqual(pageErrors, [], `Browser errors: ${pageErrors.join(" | ")}`);
  assert.deepEqual(externalRequests, [], `Unexpected external requests: ${externalRequests.join(", ")}`);
  console.log(`UI preview E2E passed: ${previewRoutes.length} routes in Vietnamese and English; local interactions and disabled-write checks passed.`);
  console.log(`All-route UI smoke passed: ${appRoutes.length} navigation and detail routes resolved in both locales without route or app error states.`);
  console.log(`Route render latency (ms): ${renderTimes.map(([slug, ms]) => `${slug}=${ms}`).join(", ")}`);
  console.log("Locale persistence, translated route search, dialog focus return, and light/dark/narrow screenshots passed.");
  console.log("External requests: 0; browser errors: 0.");
  console.log("Screenshots: /tmp/social-agent-studio-{vi,en}-{light,dark}-desktop.png and *-light-mobile.png.");
} finally {
  if (browser) await browser.close();
  vite.kill("SIGTERM");
}
