# F00-07 Diagnostics and Error Shell Implementation Plan

> **Execution:** Authorized by the autonomous task-loop request. Tests precede implementation; the feature stays limited to local diagnostics and stable error reporting.

**Goal:** Keep the application open when the local database cannot initialize, show an actionable health view, use a structured safe error envelope for current app commands, and let the user copy a strictly redacted diagnostic report.

**Architecture:** A managed `DatabaseState` holds an optional live database and its local data directory. Startup records only availability; it drops underlying open errors without logging or returning their details. Commands use a stable serializable error envelope. A Diagnostics page can be loaded even when SQLite is unavailable and can retry initialization. It builds a report from an explicit allowlist: app version, OS, architecture, database status, schema version and journal mode. The report excludes database path, error text, workspace data and secrets. React render failures show a recovery shell with a link to Diagnostics; no remote crash reporting is added.

**Tech Stack:** Existing Rust 1.95.0, Tauri 2.13.0 / Tauri Build 2.8.0, SQLx 0.9.1, React 19.3.1, and browser clipboard API. No new dependency or database migration. Native verification target remains macOS 27.2 arm64.

## Scope and decisions

- F00-07 now directly depends on F00-03 (route shell), F00-04 (SQLite), and F00-06 (the explicit Tauri command/capability allowlist). All are DONE.
- Keep the existing Settings database-path display intact. The copied diagnostic report must omit that path and all user content.
- Return typed error objects with stable code, safe fixed message, and retryable flag for database, workspace and secret commands. Do not serialize underlying system errors or log command arguments, tokens, paths, workspace names or secret values.
- Keep crash/error reporting in memory and local UI only. Do not add a telemetry endpoint, remote crash service, or persistent error database.
- Clipboard writes happen only after the user's explicit Copy action. If browser clipboard access is unavailable, show the same allowlisted report in a read-only field so the user can copy it manually.
- Database-open failure is not an app-setup failure: mount the shell with database state unavailable, expose Diagnostics, and let Retry attempt to open the same app-data database again. All database-dependent commands return the same actionable database error while unavailable.
- User content is untrusted; diagnostic strings are generated from fixed enums and numeric/version/platform fields, never concatenated from web content or user data.

## Task 1: Write acceptance tests first

**Files:**
- Create `src-tauri/src/diagnostics.rs` tests and shared error tests.
- Modify `src-tauri/src/database.rs`, `src-tauri/src/workspace.rs`, `src-tauri/src/secrets.rs` tests as needed.
- Create `src/features/diagnostics/DiagnosticsPage.test.tsx`.
- Modify `src/App.test.tsx` and workspace/secret tests for structured errors.

- [x] Test unavailable database state, retry success/failure, actionable database error serialization, and report whitelist with no path/canary/user content.
- [x] Test database errors remain generic and workspace/secret errors serialize to stable codes/messages without source details.
- [x] Test Diagnostics loading, healthy, empty/unavailable, retry and clipboard states; assert report excludes path, workspace name, secret canary and raw error text.
- [x] Test the app render-error fallback exposes a route to Diagnostics and does not display the thrown error.
- [x] Run focused Rust and Vitest tests red before implementation (missing Rust state/error types and missing Diagnostics page); then make them pass.

## Task 2: Implement resilient database startup and structured command errors

**Files:**
- Create shared `src-tauri/src/errors.rs` and database health/state in `src-tauri/src/diagnostics.rs` or `database.rs`.
- Modify `src-tauri/src/lib.rs`, `database.rs`, `workspace.rs`, `secrets.rs`, `build.rs`, and `capabilities/default.json`.
- Add the diagnostics command to the current AppManifest allowlist and only the `main` capability.

- [x] Retain the app shell if app-data path resolution or database open/migration fails; store only available/unavailable state and no raw error detail.
- [x] Add a safe retry command for the same app-data SQLite path and an independent diagnostics command that works when the database is unavailable.
- [x] Use one serializable, fixed-message error envelope for all currently registered app commands.
- [x] Ensure sensitive command arguments and underlying errors are never logged or included in diagnostics.
- [x] Keep migrations and database path behavior unchanged.

## Task 3: Implement the health and diagnostic UI

**Files:**
- Create `src/features/diagnostics/DiagnosticsPage.tsx`.
- Modify `src/App.tsx`, `src/components/app-shell.tsx`, `src/routes/registry.ts`, `src/features/workspace/WorkspaceSettingsPage.tsx`, and secret/settings error handling.
- Modify `docs/DESIGN_SYSTEM.md` if the system navigation gains Diagnostics.

- [x] Add a navigable Diagnostics page with loading, database healthy, unavailable, retrying, copy success, and clipboard failure/manual-copy states.
- [x] Display and copy only the explicit report fields; do not include the local database path or raw error messages.
- [x] Add an app render-error boundary that hides exception detail and offers a route to Diagnostics.
- [x] Map stable error codes to safe UI text; unknown/rejected values use a generic message.
- [x] Run the frontend suite (36 passed across 8 files) and typecheck.

## Task 4: Documentation, verification and review

- [x] Update F00-07 contract, dependency frontmatter, ADR-016, master architecture and generated roadmap in this PR.
- [x] Run Rust formatting, 22 Rust tests, Clippy with warnings denied, 36 frontend tests, TypeScript typecheck, tracker validation (120 features), and `git diff --check`.
- [x] Build the macOS 27.2 arm64 `.app` (6.27 MiB), verify the generated 11-command release ACL is restricted to `main`, and confirm no migration or external reporting was added.
- [x] Review changed files and confirm the native controller still returns `cgWindowNotFound`; do not claim a screenshot.
- [x] Commit `1e457fb`, push branch `feature/F00-07-diagnostics-error-shell`, open stacked [PR #7](https://github.com/zfengyuu/social-agent-studio/pull/7) against F00-06, verify the remote head and self-review before starting another feature.

## Plan self-review

- Spec coverage: resilient startup, database retry and health, stable safe command errors, the redacted report allowlist, clipboard fallback and render-error recovery map to Tasks 1–4.
- Scope: no telemetry, persistent error store, migration, new dependency, external write, or diagnostic database path/content is introduced.
- Compatibility and platform: no new runtime dependency; native build target remains macOS 27.2 arm64.

## PR review closeout

- Verified PR #7 is open against `feature/F00-06-secret-storage`; its remote head matches `1e457fb4f21a8d4ff284170351e4e0e328d14def`. No submitted reviews or inline findings are present.
- CodeRabbit skipped automated review because the PR targets a non-default stacked branch. Manual review of the complete diff found no blocking findings; all local checks above passed.
- The PR remains unmerged as instructed by the stacked review flow. The next feature's declared dependencies are checked below before implementation.

## Roadmap scan

- `python3 scripts/track.py --check` validates all 120 features and the generated roadmap.
- F00-08 declares F00-03 and F00-05, both DONE, while its frontmatter remains BLOCKED and its blocker text says dependencies are not DONE. No separate blocking decision is documented. F00-08's declared route-only command-palette scope is unchanged; resolve the stale status and record that decision in its implementation PR before proceeding.

## Official references checked for this feature

- Tauri command error serialization and structured errors: https://v2.tauri.app/develop/calling-rust/
- Tauri managed state: https://v2.tauri.app/develop/state-management/
- W3C Clipboard API, including explicit write operation: https://www.w3.org/TR/clipboard-apis/
