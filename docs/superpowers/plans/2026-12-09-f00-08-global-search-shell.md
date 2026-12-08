# F00-08 Global Search Shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use the existing authorized inline execution loop. Implement each checkbox task in order and keep acceptance tests before production changes.

**Goal:** Add a local keyboard palette that searches registered routes and opens only implemented destinations.

**Architecture:** Reuse the route registry and the existing Base UI dialog, input, button, badge and route-link patterns. A small React component owns open/query state, handles Ctrl/Cmd+K and Escape, filters route metadata in memory, labels planned routes, and navigates to implemented static routes. No database, network, data provider or dependency is introduced.

**Tech Stack:** React 19.3.1, TypeScript 7.0.2, Tauri 2.13.0, Base UI dialog, Vitest 5.1.2 and Testing Library 16.3.3; Node 26.14.0/npm 11.21.3 and Rust 1.95.0 remain pinned. Native verification target remains macOS 27.2 arm64.

## Global Constraints

- Per-feature frontmatter is the source of truth; F00-08 scope stays route-only and does not add FTS or data providers.
- F00-03 and F00-05 must be DONE before implementation; ADR-017 records why the stale BLOCKED state is resolved.
- Do not add dependencies or unpinned versions.
- Keep secrets, tokens, cookies, user content, screenshots and databases out of Git.
- Use only local route metadata; do not make social, network or external writes.
- Keep native build target OS explicit and claim a build or visual inspection only when its command/output provides evidence.
- F00-08 acceptance: keyboard open/search/select/Escape, with disabled routes labeled honestly.

---

## File map

- Modify `docs/DECISIONS.md`, `docs/phases/P00/F00-08.md`, and generated `docs/ROADMAP.md` to resolve the stale status without changing the feature scope.
- Create `docs/superpowers/plans/2026-12-09-f00-08-global-search-shell.md` to track this execution.
- Create `src/components/global-search-palette.tsx` for shortcut state, registry filtering, results and navigation.
- Create `src/components/app-shell.test.tsx` to exercise the integrated keyboard and route behavior before the component is implemented.
- Modify `src/components/app-shell.tsx` to render the palette in the application header.
- `src/routes/registry.ts` remains the route source of truth; no routes or data providers are added.

## Task 1: Resolve the stale blocked status

- [x] Confirm F00-03 and F00-05 are DONE and F00-08 has no other documented dependency.
- [x] Record ADR-017: keep the existing route-only contract and change F00-08 to TODO because its declared prerequisites are complete; leave FTS/data search for a later feature.
- [x] Update F00-08 frontmatter and regenerate the roadmap with `python3 scripts/track.py`.
- [x] Verify `python3 scripts/track.py --check` reports all feature dependencies and statuses consistent.

## Task 2: Write and run integration tests first

**Files:**
- Create `src/components/app-shell.test.tsx`.
- Exercise `src/components/app-shell.tsx` with the real route registry and the existing test DOM setup.

- [x] Assert Ctrl/Cmd+K opens the named dialog, Escape closes it, and the explicit header button opens it.
- [x] Assert typing filters route labels/feature IDs and shows a no-results state for an unmatched query.
- [x] Assert Settings is enabled and navigates to `#/settings` after Enter; assert a planned route is visibly labeled `Not implemented` and disabled.
- [x] Run `npm test -- src/components/app-shell.test.tsx --reporter=dot` before implementation; all four tests failed because the palette was not rendered. The first harness attempt also exposed and fixed missing test providers before the clean RED run.

## Task 3: Implement the route palette

**Files:**
- Create `src/components/global-search-palette.tsx`.
- Modify `src/components/app-shell.tsx`.

- [x] Add the visible header trigger and global Ctrl/Cmd+K listener; prevent browser defaults only for that shortcut and remove the listener on unmount.
- [x] Use the existing Dialog and Input primitives; keep focus in the search field, let the dialog handle Escape, and clear query state when dismissed.
- [x] Filter only `routeRegistry` entries where `navigation` is true, matching label, group, path and feature IDs without case sensitivity.
- [x] Render unimplemented routes as disabled results with the text `Not implemented`; render implemented routes as hash links using `routeHref`.
- [x] Enter selects the first implemented match; no match or only disabled matches leave the dialog open and do not navigate.
- [x] Re-run the focused tests and confirm the open, search, selection, disabled-label and Escape cases pass (4 tests).

## Task 4: Verify, close out and publish

- [x] Run all frontend tests (40 across 9 files), `npm run typecheck`, `npm run build`, `python3 scripts/track.py --check` (120 features), and `git diff --check`.
- [x] Build the native macOS 27.2 arm64 `.app` bundle (6.27 MiB).
- [x] Review the complete diff; no dependencies, data providers, IPC commands, external writes, secrets or user data were added. Mark F00-08 DONE with the evidence above.
- [x] Commit `d5c6c3a`, push `feature/F00-08-global-search-shell`, open stacked [PR #8](https://github.com/zfengyuu/social-agent-studio/pull/8) against F00-07, verify the remote head and manually review before starting another feature.

## Plan self-review

- Spec coverage: keyboard open/search/select/Escape, truthful disabled-route labels and route-only search are assigned to Tasks 2–3.
- Scope: existing routes only; no FTS, user content, database, data provider, telemetry, network request or new package.
- Compatibility: all packages are existing pinned dependencies; native app build target remains macOS 27.2 arm64.

## Next roadmap gate

- F00-09 dependencies are DONE, but its release target OS remains explicitly open in ADR-009 and `docs/MASTER_SCHEMA.md`. Record the actual blocker in its feature spec and do not choose the release target without the user's scope decision.

## PR review closeout

- Verified PR #8 is open against `feature/F00-07-diagnostics-error-shell`; its remote head matches `d5c6c3a7bf7faafc15cfe4bb76709b6453d5d086`. No submitted reviews or inline findings are present.
- CodeRabbit skipped automated review because the PR targets a non-default stacked branch. Manual review of the full diff found no blocking findings; all local checks above passed.
- The PR remains unmerged as instructed by the stacked review flow. F00-09 remains BLOCKED until the release target OS is selected.

## Official references checked

- Base UI Dialog accessibility and focus behavior: https://base-ui.com/react/components/dialog
- Base UI CSP notes for inline style elements and client-side style attributes: https://base-ui.com/react/utils/csp-provider
