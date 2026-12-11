# F02-07 Activity Logs Implementation Plan

> **For agentic workers:** Follow this plan test-first. Record every failed check and retest in `docs/phases/P02/F02-07.md`; keep local run data and browser artifacts out of Git.

**Goal:** Provide a workspace-scoped activity timeline, durable read-run detail, safe source links, and CSV export without persisting page content or credentials.

**Architecture:** Migration 18 adds append-only structured activity events generated transactionally from queue/run/step state changes and a compact audit table for accepted user queue actions. Rust commands expose filtered timeline rows and one run's durable timestamps, safe outcomes and step metadata; source links resolve from the stored job only when the user explicitly opens one. React renders `/activity`; formula-leading CSV cells are prefixed with an apostrophe before quoting, preserving leading whitespace, and a dedicated Rust command loads the source URL by workspace/job identifiers and validates it before opening it with the pinned Tauri opener plugin.

**Tech Stack:** Existing Rust 1.95.0, SQLx 0.9.1, SQLite, Tauri 2.13.0, React/Vitest, and Playwright 1.65.0. Add only the Tauri v2 Rust opener plugin, pinned to `2.7.3`; the renderer calls the app's URL-validating Rust command rather than a general-purpose opener binding.

## Global Constraints

- Native acceptance target remains macOS 27.2 arm64; other targets are not claimed.
- All timeline reads use the selected workspace and a bounded maximum of 250 rows.
- Persist only fixed event names/states, safe error codes, timestamps, durations, completeness and byte/character counts. Keep source URLs in the existing `jobs` records; timeline events contain only job references and run detail resolves a URL from that job.
- Do not persist page text, ARIA snapshots, screenshot bytes, cookies, tokens, secrets, or raw browser errors. F02-02 profile screenshots remain separate and are not represented as job-run evidence.
- Preserve `succeeded`/`completed`, `failed`, `interrupted`, and `unknown_result` as distinct outcomes; never label an unknown outcome successful.
- CSV export contains only the current filtered timeline fields and omits raw source URLs. For cells whose first non-space character is `=`, `+`, `-`, `@`, tab, CR, or LF, prefix an apostrophe before the original value (preserving its whitespace), then quote every field and escape quotes.
- Source links open only after an explicit user click, and Rust revalidates the persisted-read URL policy before asking the OS to open the URL.
- No queue execution, scheduling, browser automation, social writes, or account API calls are added to the Activity page.

## Contract Decision

ADR-037 defines `step_runs` metadata as the durable run evidence for F02-07. The UI shows each step's fixed name, state, started/finished timestamps, duration, completeness, bounded counts, and safe error code after restart. Page content and screenshots remain transient or in the separate F02-02 user-capture feature. `activity_logs` record live state transitions; their migration backfill labels only facts directly reconstructible from stored timestamps/current states (`batch_created`, run start/finish, step state, and a `migration_snapshot`), never invented historical pause/resume/cancel transitions. `audit_logs` records new accepted user actions (`batch_created`, `batch_paused`, `batch_resumed`, `batch_cancelled`) without payloads; it does not claim to be a complete record of historical or scheduled dispatch actions, which remain represented by run/activity events.

## Files and Responsibilities

- `src-tauri/migrations/18_create_activity_logs.sql`: workspace/profile-scoped activity and audit tables, transition triggers, and a safe backfill from existing queue/run/step rows.
- `src-tauri/src/database.rs`: latest schema version 18 and clean-install/v17-upgrade assertions.
- `src-tauri/src/activity.rs`: validated filters, workspace-scoped event listing, run detail, duration calculation, safe source opening, and regression tests.
- `src-tauri/src/job_queue.rs`: append user audit events in the same transactions as successful direct batch creation and pause/resume/cancel transitions.
- `src-tauri/src/lib.rs`, `src-tauri/src/errors.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`: activity commands, stable safe errors, command registration, and minimum window permissions.
- `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`: exact Rust Tauri opener plugin pin (`2.7.3`).
- `src/features/activity/ActivityPage.tsx`: workspace timeline, profile/outcome/event filters, run detail, validated source-link action, loading/empty/error/retry states, and CSV download.
- `src/features/activity/csv.ts`: CSV cell neutralization and serialization with dedicated tests.
- `src/features/activity/ActivityPage.test.tsx`, `csv.test.ts`: UI, filtering, error recovery, distinct outcomes, details and formula injection tests.
- `scripts/e2e-activity.mjs`, `package.json`: pinned Chromium browser E2E with local-only Vite, exact mocked IPC allowlist, filter/detail/source-click/CSV assertions, and no execution commands.
- `src/routes/registry.ts`, `src/routes/registry.test.ts`, `src/App.tsx`: implement the existing `/activity` route.
- `docs/DECISIONS.md`, `docs/DATABASE_SCHEMA.md`, `docs/MASTER_SCHEMA.md`, `docs/DESIGN_SYSTEM.md`, `docs/phases/P02/F02-07.md`, `docs/ROADMAP.md`, `docs/HANDOFF.md`: decision, schema, UI contract, evidence/failure log, and generated status.

## Work Breakdown

### Task 1: Scope and plan

- [x] Record ADR-037 with the local-only event policy, `step_runs` evidence definition, migration strategy, formula-safe export contract, and pinned opener links. Verify the official [Tauri opener guide](https://v2.tauri.app/plugin/opener/), its `open_url` Rust API, capability boundary, and the installed stable 2.7.3 package/crate metadata.
- [x] Record the eligible dependency resolution in `docs/phases/P02/F02-07.md`: F02-04 and F02-02 are DONE on `main` at `9cbd116`; F02-06 is DONE on `main` at `9cbd116`.

### Task 2: Migration and durable event evidence

- [x] Add `database::tests::fresh_database_creates_activity_log_schema` asserting schema version 18, both tables, allowed state checks, composite workspace/profile constraints, and transition triggers; run the focused test and confirm the expected pre-migration failure.
- [x] Add `database::tests::version_seventeen_upgrade_preserves_queue_and_backfills_activity` that migrates a v17 fixture containing a batch, job, completed run and steps; assert the rows survive and activity history contains only reconstructible facts, including a labeled current-state snapshot. Do not backfill pause/resume/cancel audit rows because v17 has no audit evidence for them.
- [x] Add transition tests showing batch/job/run/step state changes append one event each, timestamps are UTC, and cross-workspace rows fail the database constraint.
- [x] Implement migration 18 with fixed event/status columns, no free-form content columns, append-only update protection, backfill, and indexes for workspace/time/profile filters. Run the focused tests to green before moving on.

### Task 3: Rust query and audit boundary

- [x] Add `activity::tests::activity_filters_are_bounded_and_workspace_scoped` for selected workspace, optional profile, event kind, outcome, and the 250-row maximum. Confirm malformed UUID/status/filter input fails before querying.
- [x] Add `activity::tests::run_details_include_durable_steps_and_distinct_unknown_outcome` that closes/reopens the test database and checks run/step timestamps, duration, completeness, bounded counts, safe error code, and `unknown_result` preservation without content fields.
- [x] Add source-opening tests proving the command accepts workspace/job IDs, loads the URL from that selected-workspace job, and rejects credentials, fragments, sensitive query keys, cross-workspace jobs, and unsupported origins before opener invocation.
- [x] Add job queue tests asserting accepted user create/pause/resume/cancel actions create one payload-free audit row in their state transaction; idempotent duplicate creates do not create duplicate audit actions.
- [x] Implement `list_activity_events`, `get_activity_run_detail`, and `open_activity_source`; the last command accepts only workspace/job IDs, loads the stored URL, revalidates it, and then calls `tauri_plugin_opener::OpenerExt::open_url`. Do not grant the renderer generic opener access. Add only these activity commands to the `main` capability.
- [x] Run focused Rust tests, all Rust tests, Clippy `-D warnings`, and rustfmt; record every failure in F02-07 before fixes and retests.

### Task 4: Timeline, detail and safe CSV

- [x] Add route/page and CSV tests before implementation. RED tests require profile/outcome/event filters, empty/error/retry states, success/failure/interrupted/unknown badges, detail steps and timestamps, source opening through workspace/job IPC, and apostrophe-prefixed formula cells (`=`, `+`, `-`, `@`, tab, CR/LF after leading spaces).
- [x] Implement the Activity page to request only the selected workspace's bounded timeline. Ignore stale responses after workspace changes; expose the current event filter values in the UI and CSV export.
- [x] Implement the run detail view using only the detail command response; render no page content, ARIA snapshots, credentials, raw error, or screenshot claim.
- [x] Implement CSV serialization for the visible filtered rows, apostrophe-prefixing dangerous cells while preserving leading whitespace, then quoting every field. Test commas, quotes, tabs, CR/LF and Unicode.
- [x] Register `/activity` as implemented and add its navigation/page tests. Run focused Vitest, typecheck and full frontend tests.

### Task 5: Browser E2E and independent review

- [x] Add `npm run test:e2e:activity`; the harness binds to `127.0.0.1:1421 --strictPort`, blocks non-local origins, and mocks only workspace/profile/activity/detail/open-source commands.
- [x] Assert profile/event/outcome filter payloads, run detail states/timestamps/durations, source-link command payload, CSV download formula neutralization, and absence of queue execution/browser/social-write IPC.
- [x] Run the Chromium E2E and record its run evidence in F02-07. No screenshot was generated or native CUA claim made.
- [x] Request independent Rust/schema review and UI/E2E review. Resolve actionable findings and rerun their regression tests before `DONE`.

### Task 6: Acceptance and delivery

- [x] Run Rust/frontend suites (sidecar N/A: F02-07 does not change sidecar code), Clippy `-D warnings`, rustfmt, typecheck, frontend build, unsigned macOS 27.2 arm64 app build, capability checks, staged-diff credential-signature scan, `python3 scripts/track.py`, `git diff --check`, and E2E. Record exact outcomes and resolved failures in the feature document.
- [x] Update schema/design/master docs, roadmap, handoff and plan; mark F02-07 `DONE` only after all acceptance and independent reviews pass.
- [x] Commit `b17f7aa`, push `codex/F02-07-activity-logs`, fast-forward GitHub `main`, verify both refs equal `b17f7aa`, and start F02-08 from the latest `main`.

## Review Gate

The official Tauri opener guide documents `OpenerExt::open_url`, default-app URL opening, and capability restrictions: [Tauri v2 Opener](https://v2.tauri.app/plugin/opener/). The stable Rust crate is pinned to 2.7.3; crate metadata reports Rust 1.90 minimum, below the project's Rust 1.95.0 pin.
