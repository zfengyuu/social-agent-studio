# F02-08 Workflow Recorder Implementation Plan

> **For agentic workers:** Follow this plan test-first, record every failed check and retest in `docs/phases/P02/F02-08.md`, and keep local databases, browser profiles, user data, screenshots, credentials and browser artifacts out of Git. This feature is being implemented inline under the owner's existing autonomous-work authorization.

**Goal:** Let a user record, review, persist and replay a small local test workflow without capturing credential values or enabling external actions.

**Architecture:** Keep W001–W057 templates and F02-03 drafts catalog-only. Add a separate workspace-scoped local recorder draft/version model, with immutable database-sealed versions and `workflow_steps` associated only with those recorder versions. Each version is open only inside its save transaction; the transaction seals it after inserting its ordered steps, and no later step can be appended or the seal reversed. The `/automation/recorder/:id` screen interacts only with an embedded fixture and supports three fixed operations: redact a safe text fill, choose a fixed sample option, and click a local sample button. Replay applies saved rows to the same local fixture; it never opens a profile or URL and never calls the job queue, approval claim, browser worker, platform API or external-write command.

**Tech Stack:** Existing Tauri 2.13.0, Rust 1.95.0, SQLx 0.9.1, SQLite, React 19.3.1, TypeScript 7.0.2, Vitest 5.1.2, Vite 8.4.2, and Playwright 1.65.0. No new dependencies or version changes.

## Global Constraints

- Native acceptance target remains macOS 27.2 arm64; other targets are not claimed.
- `workflow_recordings` and `workflow_recording_versions` are separate from the W001–W057 catalog/draft tables; no reference template becomes executable.
- `workflow_steps` is insertable only while its version is open; sealing at transaction end prevents append, edit, delete and unseal against saved `(recording_id, version)` pairs.
- Store only fixture ID `local_sample_v1`, step order, fixed action, fixed fixture target and a fixed option key where required; do not create a value/payload/selector/URL column.
- The only recorded actions are `fill_redacted` on `sample-title`, `select_option` on `sample-category` with option `draft` or `review`, and `click` on `save-local-sample`.
- Ignore password, one-time-code, email, file, hidden, autocomplete-sensitive and unregistered controls. Never persist typed values, labels sourced from the DOM, page text, selectors, screenshots, URL, cookies or credentials.
- Cap one recording at 50 steps; reject unknown actions, targets, options, empty recordings, stale versions, and cross-workspace reads/writes.
- Replay substitutes a fixed harmless value for `fill_redacted`, replays fixed option keys and clicks only the local fixture's local-save control.
- No browser navigation or automation, profile/worker access, queue execution, approval consumption, social write, or external API call is part of F02-08. Any future external write requires its own exact actor/target/action/payload approval scope and an independently reviewed executor.
- Record all failed acceptance/verification commands, observed output, cause, remediation and retest in the feature file; do not mark DONE until independent review and acceptance pass.

## File Map

- `src-tauri/migrations/19_create_workflow_recordings.sql`: workspace-scoped recorder drafts, immutable versions and ordered fixed steps.
- `src-tauri/src/workflow_registry.rs`: typed recorder contracts, fail-closed target/action validation, selected-workspace listing and transactional save-as-new-version.
- `src-tauri/src/database.rs`: v18-to-v19 upgrade and schema assertions.
- `src-tauri/src/errors.rs`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json`: stable errors, narrow persistence commands and allowlist; no execution command.
- `src/features/automation/WorkflowRecorderPage.tsx`: embedded fixture, recording controls, review, persistence and local-only replay.
- `src/features/automation/WorkflowRecorderPage.test.tsx`: recording/redaction/replay/loading/error/workspace-change UI tests.
- `src/features/automation/recorder.ts`, `recorder.test.ts`: fixed step types, reducer and redacted event extraction.
- `src/features/automation/AutomationPage.tsx`: create and list local recorder drafts separately from W001–W057 references.
- `src/routes/registry.ts`, `src/routes/registry.test.ts`, `src/App.tsx`: hidden `/automation/recorder/:id` route.
- `scripts/e2e-workflow-recorder.mjs`, `package.json`: local-only Chromium E2E with strict IPC allowlist.
- `docs/DECISIONS.md`, `docs/MASTER_SCHEMA.md`, `docs/DATABASE_SCHEMA.md`, `docs/DESIGN_SYSTEM.md`, `docs/phases/P02/F02-08.md`, `docs/ROADMAP.md`, `docs/HANDOFF.md`: decision, storage/security contract, feature evidence, generated status and next handoff.

## Tasks

### Task 1: Resolve scope and define the plan

- [x] Record ADR-038: recorder is limited to one bundled local fixture, values are never stored, replay never touches a real profile or external system, and recorder drafts are independent of catalog template drafts.
- [x] Verify SQLite's official [trigger](https://www.sqlite.org/lang_createtrigger.html), [foreign-key](https://www.sqlite.org/foreignkeys.html) and [transaction](https://www.sqlite.org/lang_transaction.html) references. SQLite row triggers and composite foreign keys support append-only ordered steps; all rows for a saved recording will be inserted in one transaction.
- [x] Confirm F02-03 and F02-05 are DONE and F02-07 is reviewed and on latest `main` (`d08fd9a`).

### Task 2: Persist immutable, redacted recorder versions

**Tests:** `src-tauri/src/workflow_registry.rs` tests and `src-tauri/src/database.rs` migration tests.

- [x] Add failing tests for a v18 upgrade creating all recorder tables, valid three-action recording, append/unseal/version-sequence guards, immutable version/step rows, empty/over-limit/unknown action/target/option rejection, stale expected version, and cross-workspace denial.
- [x] Run the focused tests and confirm failures are because migration 19 and recorder APIs do not exist.
- [x] Add migration 19 with workspace-owned `workflow_recordings`, one-way `sealed` state, monotonic version ordering, and `workflow_steps` keyed by `(recording_id,version,ordinal)`, FK to its version, fixed fixture/action/target/option checks, ordinal range 0–49, and insert-only-while-open plus update/delete rejection triggers.
- [x] Implement `create_workflow_recording`, `list_workflow_recordings`, `get_workflow_recording`, and `save_workflow_recording(database, workspace_id, recording_id, expected_version, steps)`; validate selected workspace in each command, compare expected version, insert ordered fixed metadata and seal the new version in one transaction, update only the draft's timestamp, and commit atomically.
- [x] Register only those CRUD/version commands; use stable errors for invalid recording, unknown draft, stale version and workspace change. Do not register any command that executes steps.
- [x] Run focused Rust/migration tests; add a feature failure-log row for any failed run before retry.

### Task 3: Build the local recorder and review UI

**Tests:** `src/features/automation/recorder.test.ts`, `WorkflowRecorderPage.test.tsx`.

- [x] Write failing reducer/event tests: registered safe text inputs produce only `fill_redacted`; password/OTP/email/file/hidden/autocomplete-sensitive/unregistered controls produce no step; select and click events map only to fixed keys; replay uses a fixed replacement value and reaches the local fixture result.
- [x] Run focused tests to confirm the helper/page is missing, then implement the minimal action union, event extractor and fixture reducer.
- [x] Write failing page tests for workspace-scoped recording draft create/list/load, recording start/stop, key-by-key coalescing, credential-field exclusion, ordered review with redacted text, version save, saved-step replay, empty/error/loading states, stale-version recovery without losing review, 50/51-step boundary, accessible focus/status, and explicit absence of external-write/browser/queue IPC.
- [x] Run focused tests to confirm the page/commands are missing, then implement the fixture form, instructions, recording controls, reviewed step list, save retry and replay controls.
- [x] Add a separate local recorder drafts section to Automation, preserving W001–W057 as catalog-only; add `/automation/recorder/:id` hidden route and test route resolution and selected-workspace changes.
- [x] Run focused UI, route and typecheck tests.

### Task 4: Verify the whole flow in Chromium

- [x] Add `npm run test:e2e:workflow-recorder` with a temporary local Vite server on a strict localhost port, block all non-local origins, and allow only selected-workspace and recorder CRUD/version mock IPC.
- [x] E2E type a safe title character by character, select category and click local save while typing a dummy password; assert the saved IPC payload contains the allowlisted three-step metadata and contains no entered values or password.
- [x] E2E save a new version, reload the route, inspect redacted steps, replay against the embedded fixture, and assert the fixture reaches its local-only completion state.
- [x] E2E assert no command name for navigation, browser/profile execution, queue start, approval claim, or external write is issued; record run evidence without screenshots or user-data artifacts.
- [x] Run E2E twice from a clean local fixture; record any failed attempt and retest in F02-08.

### Task 5: Acceptance, independent review and delivery

- [x] Run full Rust (195/195) and frontend (163/163) suites; sidecar is unchanged and not rerun. Clippy `-D warnings`, rustfmt, typecheck, production build, capability check, tracker, `git diff --check`, Chromium E2E and unsigned macOS 27.2 arm64 app build pass. Staged path and credential-signature scans pass with no matches.
- [x] Update contract/design/schema/feature docs and regenerate `docs/ROADMAP.md`; `python3 scripts/track.py --check` validates all 120 features and dependencies.
- [x] Obtain independent backend/schema and UI/E2E reviews, fix findings test-first, rerun the review regressions and required checks, and record every failed check in F02-08.
- [x] Mark F02-08 DONE after both reviews and all required acceptance checks passed; stage the explicit 27-file allowlist, commit as `cf217d5`, push the feature branch and fast-forward `main`. Verify `origin/main` and `origin/codex/F02-08-workflow-recorder` both resolve to `cf217d5` before closing P02.

## Review Gate

No workflow reference template becomes executable. The recorder creates separate local drafts for a single deterministic fixture only. SQLite's documented row-trigger, foreign-key and transaction semantics are linked in ADR-038; no external runtime library is added.
