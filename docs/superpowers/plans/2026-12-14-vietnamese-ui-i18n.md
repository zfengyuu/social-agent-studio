# Vietnamese UI i18n Implementation Plan

> **For agentic workers:** Execute inline task-by-task with review at each task boundary. Steps use checkbox syntax; do not begin the next task until the current task's checks pass and its feature evidence is updated.

**Goal:** Add a complete Vietnamese/English interface with an accessible language switcher, local persistence, safe localized errors, and locale-aware formatting across every registered app route.

**Architecture:** Use `i18next` with `react-i18next`, statically bundled English and Vietnamese namespaces, and no language-detection plugin or remote translation loading. Persist a validated app-wide UI locale separately from the selected workspace's `content_language`; default a fresh install to Vietnamese and fall back to English for missing resources. Translate route metadata and all user-facing UI, while leaving user-authored content, platform-provided text, identifiers, and backend error codes unchanged.

**Tech Stack:** React 19, TypeScript 7, i18next 27.2.2, react-i18next 18.0.3, Vitest, Testing Library, Playwright, Tauri v2. Versions were checked against the [official i18next/react-i18next release guidance](https://www.i18next.com/blog/i18next-27-react-i18next-18) and [React integration guide](https://react.i18next.com/getting-started) on 2026-12-14; recheck compatibility and pin exact versions in both package manifests at implementation time.

## Global Constraints

- The UI locales in this feature are exactly `vi` and `en`; a fresh install defaults to `vi`, and English remains selectable.
- The interface locale is a device-wide UI preference stored under `social-agent-studio-ui-locale`; it is independent of workspace `settings.content_language` and never writes a workspace setting.
- Keep resources bundled locally. Do not add a detector, CDN, translation API, telemetry, cookies, or network requests for locale changes.
- Configure `supportedLngs: ["vi", "en"]` and `fallbackLng: "en"` explicitly; i18next 27 changed its fallback default. Reject invalid stored locale values and use `vi` on first launch.
- Preserve stable route paths, feature IDs, workspace scoping, approval gates, disabled preview actions, and safe fixed error messages. Never render raw backend/provider error text.
- Translate controls, descriptions, loading/empty/error/success states, accessible names, dialog labels, placeholders, toasts, and route/search metadata. Do not translate names or messages entered by the user, platform names, IDs, URLs, code, or untrusted external content.
- Use `Intl` with `vi-VN` or `en-US` for app-owned dates, numbers, and currency; form duration copy from translated unit keys plus locale-formatted numbers. Preserve explicit workspace time-zone behavior where a screen already has it.
- Keep the Tauri CSP constraints: no inline scripts/styles and no runtime external resource loads. The verified native build target remains macOS 27.2 arm64; do not claim another OS target without evidence.
- Per-feature frontmatter is the status source of truth. Record every failed check in `docs/phases/P00/F00-10.md` with command/check, observed result, cause, fix, and retest. Do not mark F00-10 DONE until its full acceptance gate passes.
- Commit only intended project files; leave the workspace's unrelated `* 2` copies and untracked drafts untouched.

---

## File Map

### New

- `docs/phases/P00/F00-10.md` — tracked feature specification, dependencies, acceptance, status, and evidence.
- `src/i18n/index.ts` — configured i18next instance and locale preference helpers.
- `src/i18n/resources.ts` — statically bundled resource namespaces and resource type export.
- `src/i18n/locales/en.ts` and `src/i18n/locales/vi.ts` — parallel locale dictionaries.
- `src/i18n/locale.ts` — `UiLocale`, locale validation, `vi-VN`/`en-US` mapping, and storage key.
- `src/i18n/locale.test.ts` and `src/i18n/resources.test.ts` — persistence, fallback, and translation-key parity tests.
- `src/components/language-switcher.tsx` and `src/components/language-switcher.test.tsx` — accessible two-language control in the app header.
- `src/components/design-system-preview.test.tsx` — focused translated foundation-preview assertions.
- `src/features/profiles/ProfileDetailsPage.test.tsx` — focused translated profile-detail route assertions.
- `src/lib/locale-format.ts` and `src/lib/locale-format.test.ts` — app-owned date, date-time, number, duration, and currency formatting helpers.
- `src/test/i18n-test-utils.tsx` — deterministic test wrapper/helpers that can select either UI locale.

### Modify

- `package.json`, `package-lock.json` — exact i18next dependency pins.
- `src/main.tsx`, `src/App.tsx`, `src/test/setup.ts` — initialize local resources before rendering, provide i18next, and set deterministic test locale.
- `src/routes/registry.ts`, `src/routes/registry.test.ts`, `src/components/app-shell.tsx`, `src/components/global-search-palette.tsx`, `src/components/app-shell.test.tsx`, `src/App.test.tsx` — stable translation keys for route labels/groups and localized navigation/search/shell.
- `src/lib/app-errors.ts`, `src/lib/app-errors.test.ts`, `src/components/app-error-boundary.tsx` — map stable safe error codes/fallback cases to localized keys.
- `src/features/workspace/WorkspaceSettingsPage.tsx` and its test — localize page copy while retaining the distinct workspace default-content-language setting.
- `src/features/diagnostics/DiagnosticsPage.tsx`, `src/features/secrets/SecretSettingsPanel.tsx`, `src/features/integrations/IntegrationsPage.tsx`, `src/features/network/NetworkSettingsPage.tsx`, `src/features/extensions/ExtensionsPage.tsx` and their tests — localize system/settings flows.
- `src/features/profiles/ProfilesPage.tsx`, `src/features/profiles/ProfileDetailsPage.tsx`, `src/features/profiles/ProfileEvidencePanel.tsx`, `src/features/profiles/ProfileSocialIdentities.tsx`, `src/features/profiles/ProfileSocialAccounts.tsx`, `src/features/targets/TargetsPage.tsx`, `src/features/targets/FacebookReaderPanel.tsx`, `src/features/approvals/ActionApprovalsPage.tsx` and their tests — localize profile, target, and approval flows.
- `src/features/dashboard/DashboardPage.tsx`, `src/features/automation/AutomationPage.tsx`, `src/features/automation/WorkflowRecorderPage.tsx`, `src/features/schedules/SchedulerPanel.tsx`, `src/features/jobs/JobQueuePage.tsx`, `src/features/activity/ActivityPage.tsx` and their tests — localize workspace overview and operational flows.
- `src/features/preview/PreviewNotice.tsx`, `src/features/preview/social/PreviewChrome.tsx`, `src/features/preview/intelligence/PreviewPrimitives.tsx`, all route pages under `src/features/preview/social/` and `src/features/preview/intelligence/`, and `src/features/preview/ads/AdsPage.tsx`, plus `src/components/design-system-preview.tsx` and existing preview tests — localize all ten UI-only preview screens without changing their feature status or safeguards.
- `docs/phases/P00/F00-05.md` — clarify that its existing `contentLanguage` field controls generated/workspace content, not app UI language; keep its DONE status and acceptance evidence intact.
- `docs/MASTER_SCHEMA.md`, `docs/DESIGN_SYSTEM.md`, `docs/DECISIONS.md`, and generated `docs/ROADMAP.md` — record the app-locale/content-language boundary, accessible locale control, and F00-10 tracker entry. `docs/DATABASE_SCHEMA.md` remains unchanged because this plan adds no database field or migration.

## Reference Contracts

The locale preference must accept only the two supported codes and must tolerate local-storage access failures:

```ts
export type UiLocale = "vi" | "en";

export const UI_LOCALE_STORAGE_KEY = "social-agent-studio-ui-locale";

export function readUiLocale(storage?: Storage): UiLocale {
  try {
    const saved = (storage ?? window.localStorage).getItem(UI_LOCALE_STORAGE_KEY);
    return saved === "en" ? "en" : "vi";
  } catch {
    return "vi";
  }
}

export function localeForIntl(locale: UiLocale): "vi-VN" | "en-US" {
  return locale === "vi" ? "vi-VN" : "en-US";
}
```

The resource files share a statically imported namespace shape; Vietnamese is checked against the English key tree:

```ts
export const enResources = {
  common: { cancel: "Cancel", save: "Save" },
  navigation: { routes: { dashboard: "Dashboard" } },
  errors: { operationFailed: "The requested operation could not be completed." },
} as const;

export const viResources = {
  common: { cancel: "Hủy", save: "Lưu" },
  navigation: { routes: { dashboard: "Tổng quan" } },
  errors: { operationFailed: "Không thể hoàn tất thao tác." },
} satisfies typeof enResources;
```

Initialize once from local resources, configure fallback explicitly, and render translations with React text nodes:

```ts
await i18n.use(initReactI18next).init({
  resources,
  lng: readUiLocale(),
  supportedLngs: ["vi", "en"],
  fallbackLng: "en",
  defaultNS: "common",
  ns: ["common", "navigation", "workspace", "profiles", "operations", "social", "intelligence", "growth", "system", "errors"],
  returnEmptyString: false,
  interpolation: { escapeValue: false },
});
```

Screen components obtain translated copy with the namespace they own; stable backend codes resolve to safe resource keys, never provider text:

```tsx
const { t } = useTranslation("workspace");
return <h1>{t("settings.title")}</h1>;
```

```ts
const SAFE_ERROR_KEYS = {
  database_unavailable: "databaseUnavailable",
  invalid_timezone: "invalidTimezone",
} as const;

export function appErrorKey(error: unknown, fallbackKey = "errors.operationFailed") {
  const code = typeof error === "object" && error !== null && "code" in error
    ? error.code
    : undefined;
  return typeof code === "string" && Object.hasOwn(SAFE_ERROR_KEYS, code)
    ? `errors.${SAFE_ERROR_KEYS[code as keyof typeof SAFE_ERROR_KEYS]}`
    : fallbackKey;
}
```

App-owned formatting takes the chosen locale and only applies a time zone when the owning feature already supplies one:

```ts
export function formatDateTime(value: string, locale: UiLocale, timeZone?: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(localeForIntl(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}
```

## Task 1: Track localization scope and record the locale boundary

**Files:** Create `docs/phases/P00/F00-10.md`; modify `docs/phases/P00/F00-05.md`, `docs/MASTER_SCHEMA.md`, `docs/DESIGN_SYSTEM.md`, and `docs/DECISIONS.md`; generate `docs/ROADMAP.md` with `python3 scripts/track.py`.

**Interfaces:** F00-10 depends on DONE features F00-02 (design primitives), F00-03 (route shell), and F00-05 (workspace preference context). The new spec starts `TODO`; it must not reopen or change F00-09.

- [x] **Step 1: Write the failing tracker check.** Add F00-10 frontmatter with `phase: P00`, `status: TODO`, `depends_on: [F00-02, F00-03, F00-05]`, and `updated: 2026-12-14`; add objective, safeguards, acceptance, and evidence sections.
- [x] **Step 2: Run the tracker and observe the expected stale roadmap.** Run `python3 scripts/track.py --check`. Expected: the command reports that `docs/ROADMAP.md` is stale because F00-10 is newly registered.
- [x] **Step 3: Record ADR-052 and scope.** State that app-wide UI locale is separate from workspace content language; fresh installs select Vietnamese; explicit `en`/`vi` selection is local-only; missing `vi` strings fall back to English; no database migration or external request is introduced. Record that ADR-052 supersedes ADR-014's historical “current interface remains English” assumption while preserving ADR-014's meaning for `settings.content_language`; update `MASTER_SCHEMA.md` and `DESIGN_SYSTEM.md` to reflect the new interface behavior. Clarify in F00-05 that its language preference is for content.
- [x] **Step 4: Regenerate and verify the roadmap.** Run `python3 scripts/track.py`, then `python3 scripts/track.py --check`. Expected: all feature dependencies resolve and the generated F00-10 row is `TODO`.
- [x] **Step 5: Commit the scope record.** Commit the feature spec, F00-05 clarification, decision, master schema, design system, and generated roadmap together as `docs(f00-10): define Vietnamese UI localization`.

## Task 2: Add the local i18n runtime, locale preference, and header switcher

**Files:** Create `src/i18n/{index.ts,resources.ts,locale.ts,locales/en.ts,locales/vi.ts,locale.test.ts,resources.test.ts}`, `src/components/{language-switcher.tsx,language-switcher.test.tsx}`, and `src/test/i18n-test-utils.tsx`; modify `package.json`, `package-lock.json`, `src/main.tsx`, `src/App.tsx`, `src/components/app-shell.tsx`, and `src/test/setup.ts`.

**Interfaces:** Export `type UiLocale = "vi" | "en"`, `readUiLocale(storage?: Storage): UiLocale`, `localeForIntl(locale: UiLocale): "vi-VN" | "en-US"`, and one initialized local i18next instance. Expose a switcher that calls `i18n.changeLanguage(nextLocale)` and persists only supported locales.

- [x] **Step 1: Pin verified packages.** Recheck official installation/compatibility docs, then run `npm install --save-exact i18next@27.2.2 react-i18next@18.0.3` using the pinned Node 26/npm 11 toolchain. Verify exact versions appear in package manifests and lockfile.
- [x] **Step 2: Write failing locale tests.** Assert absent storage returns `vi`; saved `en` and `vi` are read; invalid values and blocked storage return `vi`; language switch updates `document.documentElement.lang` and persists the new supported locale; no cookie or detector key is read/written.
- [x] **Step 3: Write failing dictionary tests.** Assert `Object.keys(enResources)` and `Object.keys(viResources)` match recursively, no leaf value is empty, interpolation placeholders and plural forms match per key, and every namespace exports the same key tree. Assert configured locales are only `vi` and `en` and fallback is explicitly `en`.
- [x] **Step 4: Implement and initialize i18next.** Bundle namespaces `common`, `navigation`, `workspace`, `profiles`, `operations`, `social`, `intelligence`, `growth`, `system`, and `errors`; configure `supportedLngs`, `fallbackLng`, and the validated locale. Initialize before React mounts and provide the instance to React. Do not use an HTTP backend or language detector.
- [x] **Step 5: Add the accessible header switcher.** Show `VI` or `EN` beside the theme control; give it a localized accessible name and title naming the language it will switch to. On selection, update text immediately, update `<html lang>`, and persist the setting without a page reload.
- [x] **Step 6: Verify the runtime.** Run `npm test -- --reporter=dot src/i18n src/components/language-switcher.test.tsx`, then `npm run typecheck`. Expected: locale tests pass; existing theme persistence and CSP behavior remain unchanged.
- [x] **Step 7: Commit the i18n foundation.** Commit only runtime, resources, switcher, tests, and lockfile changes as `feat(i18n): add local Vietnamese and English locale runtime`.

## Task 3: Localize app shell, route/search metadata, safe errors, and formatting

**Files:** Modify `src/routes/registry.ts`, `src/routes/registry.test.ts`, `src/components/app-shell.tsx`, `src/components/global-search-palette.tsx`, `src/components/app-shell.test.tsx`, `src/App.tsx`, `src/App.test.tsx`, `src/components/app-error-boundary.tsx`, `src/lib/app-errors.ts`, and `src/lib/app-errors.test.ts`; create `src/lib/locale-format.ts` and `src/lib/locale-format.test.ts`.

**Interfaces:** Replace displayed route `label`/`group` prose with stable `labelKey`/`groupKey` identifiers that resolve through the `navigation` namespace; use those same stable `groupKey` values for sidebar grouping. Keep `path`, feature IDs, navigation and preview flags unchanged. Add `appErrorKey(error, fallbackKey = "errors.operationFailed")`, which maps stable backend codes to safe translation keys; retain `appErrorMessage` temporarily so screen groups compile while their call sites migrate in Tasks 4–6. Format helpers take a `UiLocale` and an optional existing workspace time zone.

- [x] **Step 1: Write failing shell tests.** In English and Vietnamese, assert the dashboard link, active breadcrumb, collapsible group names, route-search button/dialog/placeholder, empty-result message, preview badge, and accessible locale-switcher names are translated. Search by translated route label, stable path, and feature ID; all must still work.
- [x] **Step 2: Write failing error tests.** For every key in `SAFE_ERROR_MESSAGES`, assert its backend code maps to an existing `errors.*` key. Assert unknown objects, malformed codes, and payloads containing private paths/provider text return only the fixed localized fallback; never return an error's `message` field.
- [x] **Step 3: Write failing format tests.** Assert the same fixed timestamp and numeric values format as Vietnamese under `vi-VN` and English under `en-US`; assert an explicitly supplied time zone is honored and invalid timestamps return a safe placeholder.
- [x] **Step 4: Implement stable route keys and translated shell.** Keep route identity and test routes stable; use `t(route.labelKey)` and translated `groupKey` labels in the sidebar, breadcrumbs, and route search. Keep App's error-boundary `resetKey` tied to `route.path`, so changing language does not reset route error state. Include translated accessible labels, descriptions, shortcut hints, search results, no-results text, and preview markers.
- [x] **Step 5: Implement safe error keys and formatting helpers.** Map the complete fixed error-code table to localized resources. Keep the existing `appErrorMessage` helper until every screen migrates; add locale-aware format helpers. Migrate each existing date/number call site as its owning screens are localized in Tasks 4–6, preserving existing time-zone behavior for scheduler and workspace-specific dates.
- [x] **Step 6: Verify shell and error behavior.** Run the focused shell, route, safe-error, format, App and error-boundary test suites, then `npm run typecheck`. English shell/error tests and paired Vietnamese assertions pass.
- [x] **Step 7: Commit the common UI layer.** Commit shell, registry, errors, formatters, resources, and tests as `feat(i18n): localize shell routes and safe errors`.

## Task 4: Localize workspace, settings, and system screens

**Files:** Modify `src/features/workspace/WorkspaceSettingsPage.tsx`, `src/features/diagnostics/DiagnosticsPage.tsx`, `src/features/secrets/SecretSettingsPanel.tsx`, `src/features/integrations/IntegrationsPage.tsx`, `src/features/network/NetworkSettingsPage.tsx`, `src/features/extensions/ExtensionsPage.tsx`, and their corresponding existing `.test.tsx` files.

**Interfaces:** Screens use namespaces `workspace`, `system`, and `errors`; the global locale comes from the i18next instance. `WorkspaceSettingsPage` continues to read/write `contentLanguage` only through the existing Tauri commands and labels it as “Default content language” in each UI language.

- [x] **Step 1: Add paired-locale settings tests.** Assert the workspace heading, create/select/save labels, database path label, content-language label, and saved/error feedback in both locales. Assert switching UI locale never calls a settings-write command and does not change the selected workspace's `contentLanguage` value.
- [x] **Step 2: Add paired-locale system tests.** Assert safe diagnostics labels, key saved/missing states, provider test warnings, network form labels, extension warnings, empty/loading/error/retry states, and accessible form names in Vietnamese and English.
- [x] **Step 3: Replace visible literals with translation keys.** Translate both success and error states; migrate each touched error call site to `appErrorKey` with a specific `errors.*` key that preserves its existing contextual fallback copy. Keep provider keys, paths, proxy hosts, file names, and untrusted extension metadata as user data. Preserve fixed provider errors and all existing authorization/disclosure gates.
- [x] **Step 4: Verify this screen group.** `npm test -- --reporter=dot src/features/workspace/WorkspaceSettingsPage.test.tsx src/features/diagnostics/DiagnosticsPage.test.tsx src/features/secrets/SecretSettingsPanel.test.tsx src/features/integrations/IntegrationsPage.test.tsx src/features/network/NetworkSettingsPage.test.tsx src/features/extensions/ExtensionsPage.test.tsx src/i18n/resources.test.ts`: 7 files and 49 tests passed; `npm run typecheck`, tracker and whitespace checks passed.
- [x] **Step 5: Commit the system screens.** Commit screen translations and resource additions as `feat(i18n): localize workspace and system settings`.

## Task 5: Localize profile, Facebook target, and approval screens

**Files:** Modify `src/features/profiles/ProfilesPage.tsx`, `src/features/profiles/ProfileDetailsPage.tsx`, `src/features/profiles/ProfileEvidencePanel.tsx`, `src/features/profiles/ProfileSocialIdentities.tsx`, `src/features/profiles/ProfileSocialAccounts.tsx`, `src/features/targets/TargetsPage.tsx`, `src/features/targets/FacebookReaderPanel.tsx`, and `src/features/approvals/ActionApprovalsPage.tsx`; update existing profile/target/approval tests and create `src/features/profiles/ProfileDetailsPage.test.tsx` for the concrete `/profiles/:id` route.

**Interfaces:** Screens use namespaces `profiles`, `social`, and `errors`. Existing database fields, platform IDs, Facebook content, user-entered names/notes, approval payloads, and target URLs remain data values and are not rewritten through translation.

- [x] **Step 1: Add Vietnamese/English profile tests.** Assert profile CRUD controls, grid/list labels, organization filters, account identity labels, detail tabs, empty/error states, and safe errors translate while profile names and tags render unchanged.
- [x] **Step 2: Add Vietnamese/English social-gate tests.** Assert target registration/readiness labels, manual-attestation language, group membership choices, transient Page-reader disclosures, approval actor/target/action labels, and disabled/blocked states translate. Assert platform values, untrusted Facebook post/comment text, IDs, URLs, and exact approval payloads remain byte-for-byte unchanged.
- [x] **Step 3: Implement locale resources and screen translations.** Translate every static label, helper, confirmation prompt, toast, validation message, aria-label, and loading/empty/error state; migrate touched error call sites to `appErrorKey` with `errors.*` keys that preserve the existing contextual fallback copy. Do not change command names, authorization checks, persistence, read limits, or external requests.
- [x] **Step 4: Verify profile/social screens.** `npm test -- --reporter=dot src/features/profiles src/features/targets src/features/approvals src/i18n/resources.test.ts`: 7 files and 61 tests passed after addressing review findings; `npm run typecheck`, `python3 scripts/track.py --check` (122 features), and `git diff --check` passed. Independent re-review found no remaining blockers.
- [x] **Step 5: Commit the profile/social screens.** Commit changes as `feat(i18n): localize profiles targets and approvals`.

## Task 6: Localize dashboard, automation, scheduling, jobs, and activity

**Files:** Modify `src/features/dashboard/DashboardPage.tsx`, `src/features/automation/AutomationPage.tsx`, `src/features/automation/WorkflowRecorderPage.tsx`, `src/features/schedules/SchedulerPanel.tsx`, `src/features/jobs/JobQueuePage.tsx`, `src/features/activity/ActivityPage.tsx`, and their corresponding `.test.tsx` files.

**Interfaces:** Screens use namespaces `workspace`, `operations`, and `errors`; all times/numbers use locale helpers while schedule instants preserve the selected workspace IANA time zone.

- [x] **Step 1: Add operational locale tests.** Assert dashboard sections, catalog filters, recorder steps, job queue controls, schedule states, activity filters/run states, CSV controls, and user-facing empty/loading/error/result labels in both locales.
- [x] **Step 2: Assert domain values remain stable.** Verify schedule UTC/local instants, run IDs, workflow names from source catalog, URLs, CSV headers where the export contract is English, and untrusted page text are not corrupted or translated. Translate only UI labels around these values.
- [x] **Step 3: Implement translations and formatters.** Replace static strings and browser-default date formatting in these screens; migrate touched error call sites to `appErrorKey` with `errors.*` keys that preserve the existing contextual fallback copy; retain all queue, scheduler, approval, no-auto-launch, and no-social-write safeguards.
- [x] **Step 4: Verify operations.** `npm test -- --reporter=dot src/features/dashboard src/features/activity src/features/automation src/features/schedules src/features/jobs src/i18n/resources.test.ts`: 10 files and 86 tests passed; `npm run typecheck`, tracker and diff checks passed. Independent review and pluralization re-review found no remaining concerns.
- [x] **Step 5: Commit the operational screens.** Commit as `feat(i18n): localize workspace and operations screens`.

## Task 7: Localize all UI-only previews and the design-system screen

**Files:** Modify `src/features/preview/PreviewNotice.tsx`, `src/features/preview/social/PreviewChrome.tsx`, `src/features/preview/intelligence/PreviewPrimitives.tsx`, `src/features/preview/social/{AnalysisPage.tsx,ContentPage.tsx,InboxPage.tsx,PostsPage.tsx}`, `src/features/preview/intelligence/{AgentPage.tsx,BrainPage.tsx,OfficePage.tsx,ProductsPage.tsx,SkillsPage.tsx}`, `src/features/preview/ads/AdsPage.tsx`, `src/components/design-system-preview.tsx`, and existing preview tests; create `src/components/design-system-preview.test.tsx` for the foundation preview screen.

**Interfaces:** Preview screens use namespaces `social`, `intelligence`, `growth`, and `common`; route `previewOnly`, safety disclosure, disabled action controls, and feature status remain unchanged.

- [ ] **Step 1: Add preview assertions for each of the ten routes.** For `/inbox`, `/content`, `/posts`, `/analysis`, `/agent`, `/office`, `/brain`, `/products`, `/skills`, and `/ads`, render with `vi` and `en` and assert the page heading, persistent preview disclosure, representative empty state, and disabled external-action labels.
- [ ] **Step 2: Translate all static preview copy.** Localize labels, metrics-unavailable copy, dialogs, form controls, aria text, design-system primitive labels, and preview disclosures. Keep temporary user input unchanged; do not add fake sample metrics or enable any preview-only social/ads actions.
- [ ] **Step 3: Verify previews.** Run `npm test -- --reporter=dot src/features/preview src/components/design-system-preview.test.tsx`, then `npm run typecheck`.
- [ ] **Step 4: Commit the preview screens.** Commit changes as `feat(i18n): localize preview tabs in Vietnamese and English`.

## Task 8: Complete F00-10 acceptance and update project status

**Files:** Update `docs/phases/P00/F00-10.md`, `docs/MASTER_SCHEMA.md`, `docs/DESIGN_SYSTEM.md`, `docs/DECISIONS.md`, and generated `docs/ROADMAP.md`; update `scripts/e2e-ui-previews.mjs` and its test expectations if route assertions are English-only.

**Interfaces:** The full app must have one global, persisted `UiLocale`; the route tree and feature ownership are unchanged. F00-10 transitions from `TODO` to `DONE` only after its required acceptance checks pass.

- [ ] **Step 1: Run the full test and build suite.** Run `npm test -- --reporter=dot`, `npm run typecheck`, and `npm run build`. Record exact totals/results in F00-10.
- [ ] **Step 2: Run two-locale browser checks.** Extend the Playwright UI preview smoke to select Vietnamese, visit every one of the 25 navigation/detail routes, open the route search and representative dialogs, verify `document.documentElement.lang`, then switch to English and repeat. Assert route-specific translated headings, no route/app error states, preview action disablement, and no network requests to external hosts.
- [ ] **Step 3: Check localization coverage.** Run the recursive dictionary parity/empty-key tests. Review all source screens in the file map for hard-coded user-facing English, check no untranslated literal is visible in Vietnamese, and verify raw external/user content remains unchanged. Record a zero-missing-key result for both locale resources.
- [ ] **Step 4: Review preference and compatibility behavior.** Verify fresh install defaults to `vi`; saved `en`/`vi` restores after restart; invalid storage safely falls back; switching workspaces does not change the app locale; saving workspace content language does not change the app locale; theme persistence remains independent; no SQL migration is added; no external requests occur on startup or language change.
- [ ] **Step 5: Review UI and native scope.** Use browser screenshots in both locales at the current viewport and one narrow/mobile viewport; inspect text clipping, longer Vietnamese labels, focus, contrast, and accessible names. If running the native build, record only the macOS 27.2 arm64 result; do not claim native visual inspection if no window is available.
- [ ] **Step 6: Record all results and regenerate roadmap.** Remove the deprecated `appErrorMessage` once no call sites remain. Update F00-10 evidence, `updated` date, and status only after all acceptance criteria pass; run `python3 scripts/track.py`, `python3 scripts/track.py --check`, and `git diff --check`. Preserve any failed checks, their cause, remediation, and retest in F00-10.
- [ ] **Step 7: Commit the final acceptance record.** Commit docs, E2E, and roadmap as `docs(f00-10): record Vietnamese localization acceptance`.

## Acceptance Checklist

- [ ] First launch shows Vietnamese; choosing English or Vietnamese changes the entire UI without reload and persists across app restart.
- [ ] The selected UI locale is independent from theme, selected workspace, and workspace default content language; no database migration exists.
- [ ] Every registered route, including hidden detail/recorder routes and all ten UI previews, has translated static UI in both languages.
- [ ] Route names/groups, breadcrumbs, route search, accessible names, validation, toasts, empty/loading/error states, dialogs, and previews are translated.
- [ ] All fixed safe backend error codes have Vietnamese and English messages; raw errors/provider messages never render.
- [ ] App-owned dates, times, numbers, durations, and currency use the chosen locale while domain time-zone and export contracts remain intact.
- [ ] English and Vietnamese resource keys match exactly with no empty strings or missing-key output.
- [ ] All frontend tests, typecheck, production build, tracker, and two-locale route E2E pass; browser logs have no errors and no external requests occur during locale initialization/switching.
- [ ] UI screenshot review confirms no clipped Vietnamese text at supported tested viewports and no loss of keyboard access, contrast, or safety disclosures.

## Self-review

- **Spec coverage:** locale selection/persistence, navigation, route search, all functional pages and UI-only previews, safe errors, internationalized formats, accessibility, tests, documentation, feature status and roadmap are covered by Tasks 1–8.
- **Workspace setting boundary:** ADR-014's `content_language` continues to mean generated/content preference. App UI locale uses a separate app-wide localStorage key and does not touch SQLite.
- **Missing strings:** English/Vietnamese resource parity plus review and two-locale route E2E prevent blank or unnoticed English fallbacks. The fallback exists for runtime resilience, not as a substitute for translating keys.
- **Security:** only `vi` and `en` are accepted, no browser language detector or remote resource loader is installed, and error values remain allowlisted.
- **Scope:** localization changes presentation only; feature implementation statuses and external action behavior stay controlled by each feature spec.
