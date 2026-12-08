# F00-03 App Shell and Route Registry Implementation Plan

> **For agentic workers:** Inline execution is authorized by the user's autonomous task-loop request. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the grouped desktop app shell and a typed route registry so every planned feature route is reachable and unfinished routes clearly say they are not implemented.

**Architecture:** Keep route metadata in a typed registry with path-template matching, navigation groups and an explicit implementation flag. Use browser path routing in the Vite preview and hash paths (for example `/#/profiles`) for shell links so Tauri can always load its embedded `index.html`; map concrete `/profiles/:id` URLs to the profile detail route. Completed F00-02 design-system preview stays available as a separate implemented route. Future routes render truthful placeholders and contain no actions or fabricated data.

**Tech Stack:** Existing React 19.3.1, Vite 8.4.2, TypeScript 7.0.2, Tailwind CSS 4.3.5, Vitest 5.1.2, shadcn Base UI primitives; no new runtime dependency.

## Global Constraints

- `docs/phases/P00/F00-03.md` is the source of truth; F00-02 must remain DONE.
- Every route from `docs/DESIGN_SYSTEM.md` must resolve; the profile detail template matches one concrete path segment.
- Routes whose owning feature is incomplete stay navigable but show “Not implemented” and feature IDs.
- Do not add fake social actions, business records, metrics, network writes, database storage, or credentials.
- Use the F00-02 semantic tokens and accessible primitives; retain visible keyboard focus.
- Keep native app build target explicit: verify the macOS 27.2 arm64 host only; release installer OS remains open.

---

### Task 1: Define path behavior through tests first

**Files:**
- Create: `src/routes/registry.test.ts`
- Modify: `src/App.test.tsx`

**Interfaces:**
- `resolveRoute(pathname: string)` returns a route definition or `undefined`.
- `routePathFromLocation(location: { pathname: string; hash: string })` prefers a hash route beginning with `#/`, otherwise uses the pathname.
- `routeHref(pathname: string)` returns the shell-safe hash URL for a route.

- [x] Add route tests for all 21 planned entries, `/profiles/:id` matching a concrete ID, path normalization, hash direct navigation and unknown routes.
- [x] Update design-system tests to navigate to `#/design-system`; add failing shell assertions for grouped links and a not-implemented Dashboard.
- [x] Run the focused suites; App shell tests fail because the current app still shows the F00-02 preview, and registry tests fail because the route module is absent.

### Task 2: Implement the typed route registry

**Files:**
- Create: `src/routes/registry.ts`

**Interfaces:**
- `RouteDefinition` includes `path`, `label`, `group`, `featureIds`, `implemented` and `navigation`.
- `normalizeRoutePath` removes query/hash suffixes and trailing slashes while preserving `/`.
- `resolveRoute` matches literal path segments and `:param` segments.
- `routePathFromLocation` supports direct pathname entry and Tauri-safe hash paths.

- [x] Implement registry records from the route table and group labels in `docs/DESIGN_SYSTEM.md`; mark only `/design-system` implemented.
- [x] Run the registry tests and verify all planned routes resolve, profile detail matches concrete IDs, and unknown paths stay unmatched.

### Task 3: Build the app shell and honest route states

**Files:**
- Create: `src/components/app-shell.tsx`
- Create: `src/components/design-system-preview.tsx` by moving the existing F00-02 preview component.
- Modify: `src/App.tsx`, `src/App.test.tsx`

**Interfaces:**
- App shell renders the grouped sidebar, breadcrumb/top bar, theme toggle and active route content.
- Route navigation uses native hash links and updates on `hashchange`/browser history.
- Implemented route `/design-system` displays the F00-02 preview.
- All feature routes render their title, “Not implemented” status, and owning feature IDs; unknown paths render a “Page not found” state.
- The dynamic profile route is a template and displays no record or fabricated identifier.

- [x] Write App tests for Dashboard placeholder, grouped route navigation, hash navigation, feature IDs, unknown route, and design-system preview.
- [x] Run those tests and verify they fail because the app shell/route views are not implemented.
- [x] Add the route state listener and shell using existing F00-02 primitives; keep all feature placeholders free of action controls.
- [x] Run the App tests and full suite; verify page headings, links, route resolution and theme persistence.

### Task 4: Document and verify the feature

**Files:**
- Modify: `docs/phases/P00/F00-03.md`, `docs/DESIGN_SYSTEM.md`, `docs/DECISIONS.md`, `docs/ROADMAP.md`, this plan.

- [x] Document the Tauri-safe hash route contract and group structure; add a decision citing official Tauri frontend asset behavior.
- [x] Run `npm ci`, `npm test -- --reporter=dot`, `npm run typecheck`, `npm run build`, `npm audit --audit-level=moderate`, and `python3 scripts/track.py --check`.
- [x] Build the macOS app on macOS 27.2 arm64; inspect the route shell, direct pathname reload, sidebar hash navigation, and dark theme without staging screenshots.
- [x] Review changed files, lockfile, ignored state and staged secret patterns; regenerate roadmap and mark DONE only when acceptance passes.
- [x] Commit and push this feature branch, create a PR stacked on F00-02, then self-review the full diff before starting another feature.

## Plan self-review

- Spec coverage: grouped sidebar, breadcrumbs/top bar, typed registry, feature flags, responsive shell, all routes, direct navigation/reload and honest future-route placeholders map to Tasks 1–4.
- Placeholder scan: no unresolved dependency, API or verification placeholders; planned route entries are enumerated in `docs/DESIGN_SYSTEM.md`.
- Type consistency: registry resolver and href functions are defined before shell use; `:id` is matched by path segments and rendered as a route template without inventing profile data.
- Final PR review: GitHub PR #3 contains the same head SHA as the local reviewed commit; all 11 changed files were checked and the remote patch contains no credential-pattern matches. The automated review bot skipped this stacked PR because its base is not the default branch, so the local code review and verification results remain the review evidence.
