# F02-06 Scheduler Implementation Plan

> **For agentic workers:** Use the repository's test-first loop. Record every failed acceptance check and retest in `docs/phases/P02/F02-06.md`. Keep scheduled work to the bounded F02-04 `profile_read` operation.

**Goal:** Let a user schedule one bounded profile-read batch at one local wall-clock time and see whether it completed, failed, was missed, or was cancelled.

**Architecture:** Migration 17 stores an immutable one-time schedule and one durable occurrence. The selected workspace's IANA timezone is snapshotted with the local time, resolved UTC instant and offset; DST gap and overlap times fail closed. A Rust timer dispatches only while the app is open and only for an active profile with the current running worker lease and no queued or running read. The due transaction creates one normal F02-04 batch with a stable `schedule:<occurrence UUID>` idempotency key and moves the occurrence directly to `running` atomically; the existing queue runner executes it once. Startup reconciliation gates all dispatch until it succeeds and retries on later timer ticks after transient database failures. It reconciles overdue occurrences to `missed`; an interrupted occurrence never auto-runs later.

**Tech Stack:** Existing Rust/SQLx/SQLite, `chrono` 0.4.45 and `chrono-tz` 0.10.4 (already locked transitively and directly pinned where used), Tokio 1.54.1, Tauri 2.13.0, React/Vitest. No new runtime dependency beyond the direct `chrono` declaration.

## Global Constraints

- Native build target remains macOS 27.2 arm64 for P02 acceptance; other targets are not claimed.
- A schedule can create only one bounded F02-04 `profile_read` batch (1–20 validated HTTPS URLs).
- Schedule due-time execution requires the app to be running and a current app-owned worker lease; it never launches a browser.
- Schedules never perform a social write, workflow-template action, or recurring run.
- Overdue work at startup, ambiguous/nonexistent DST input, unavailable worker, busy profile, and interrupted dispatch remain visible as `missed`; no automatic catch-up or retry.
- Keep browser profile data, secrets, cookies, page contents, screenshots, and databases out of Git; treat page content as untrusted.

## Files and Responsibilities

- `src-tauri/migrations/17_create_schedules.sql`: strict workspace/profile schedules and one occurrence per schedule.
- `src-tauri/src/schedules.rs`: IANA/DST resolver, schedule CRUD, due-time state transitions, restart reconciliation, periodic dispatcher, tests.
- `src-tauri/src/job_queue.rs`: shared transaction helper to create an idempotent `profile_read` batch inside the scheduler's occurrence transaction.
- `src-tauri/src/database.rs`: latest schema and v16 upgrade tests.
- `src-tauri/src/lib.rs`, `src-tauri/src/errors.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`: Tauri commands, safe errors, background dispatcher and main-window permissions.
- `src/features/schedules/SchedulerPanel.tsx` and its tests: schedule list, local-time preview, URL/profile form, cancel and state labels.
- `src/features/automation/AutomationPage.tsx`: expose the Scheduler panel alongside F02-03 catalog/drafts.
- `src/routes/registry.ts` and route/App tests: mark the combined Automation destination implemented.
- `docs/DECISIONS.md`, `docs/DATABASE_SCHEMA.md`, `docs/MASTER_SCHEMA.md`, `docs/DESIGN_SYSTEM.md`, `docs/HANDOFF.md`, `docs/phases/P02/F02-06.md`, `docs/ROADMAP.md`: scope, physical schema, UI ownership, evidence and tracker.

## Locked Scope

- One-time schedules only; recurrence is deferred.
- Snapshot the workspace timezone at creation. Accept an ISO local datetime with minute precision only when it maps to exactly one UTC instant; reject nonexistent and ambiguous local times.
- Schedule time must be at least 60 seconds and at most 90 days in the future.
- At the due tick, require active profile, a current running worker lease in `worker` mode, and no queued or running batch/job for that profile. If any check fails, mark `missed` with a safe reason and create no queue batch.
- Create one idempotent F02-04 `profile_read` batch using `schedule:<occurrence UUID>` as its idempotency key and execute it once. A timer duplicate cannot create another batch.
- On startup, mark any pending occurrence whose due instant has passed as `missed`. If an occurrence was already dispatched, reconcile it against its linked job batch; never auto-run a requeued batch after restart.
- Cancellation applies only while the occurrence is still scheduled.

## Work Breakdown

### Task 1: Temporal resolver and migration tests

- [x] Add Rust tests for a valid local time, a DST gap (`America/New_York`, `2026-03-08T02:30`), a DST overlap (`2026-11-01T01:30`), malformed IANA timezone, minute precision, and the 60-second/90-day bounds.
- [x] Add v17 clean-install and v16-upgrade tests; assert workspace/profile foreign keys, one occurrence per schedule, immutable scope and legal occurrence states.
- [x] Run `cargo test --locked --offline --manifest-path src-tauri/Cargo.toml schedules::tests -- --nocapture` and record the expected test-first failure.

### Task 2: Schedule persistence and deterministic dispatch

- [x] Implement the pure DST resolver using `chrono_tz::Tz::from_local_datetime`; accept only `LocalResult::Single` and persist local time, timezone snapshot, UTC instant and offset.
- [x] Add create/list/cancel services with selected-workspace checks, active-profile validation, the same URL validator as F02-04, and stable safe errors.
- [x] Refactor F02-04 batch insertion into a transaction-aware helper so schedule occurrence claim and deterministic `schedule:<occurrence UUID>` batch creation commit atomically.
- [x] Implement restart reconciliation and a periodic Tokio dispatcher. Retry failed startup reconciliation on later ticks and gate due dispatch until recovery succeeds. A running schedule tick must verify the profile's active worker lease and queue idleness; it must neither launch a browser nor submit an external write.
- [x] Add tests for idempotent duplicate ticks across pools, app-closed overdue reconciliation, missing worker, busy profile, cancellation race, dispatch completion/failure, and crash-reconciliation behavior.

### Task 3: Tauri boundary and UI

- [x] Add `preview_schedule_time`, `create_one_time_schedule`, `list_schedules`, and `cancel_schedule`; grant only those four window `main` permissions.
- [x] Add a schedule section to `/automation`: active-profile selector, batch name, 1–20 URLs, local date/time, timezone snapshot, resolved UTC preview, and future-schedule cancel controls.
- [x] Show `Scheduled`, `Running`, `Completed`, `Failed`, `Missed`, and `Cancelled` with a visible explanation that a missed schedule is not retried and a queued job after crash requires an explicit user run.
- [x] Test form validation, DST preview errors, selected-workspace scoping, schedule creation/cancel, list/empty/error states, and absence of any write/external execution command.
- [x] Run focused page tests and `npm run typecheck`.

### Task 4: Review and close

- [x] Run focused and full Rust/frontend tests, Clippy `-D warnings`, rustfmt, frontend build, capability/permission checks, secret-marker scan, tracker and diff checks.
- [x] Obtain independent backend/schema and UI review; resolve every finding and retest before `DONE`.
- [x] Record failed checks with command, observed result, cause, remediation and retest in `docs/phases/P02/F02-06.md`.
- [ ] Update roadmap and handoff, commit on `codex/F02-06-scheduler`, push the feature branch, and fast-forward to `main` before F02-07.

## Review Gate

Official `chrono-tz`/`chrono` IANA and local-time APIs, Tokio missed-tick behavior and SQLite transaction semantics were checked on 2026-12-11 and are linked from ADR-036. F02-04's `run_job_batch` remains the only executor; a timer tick is not permission to open a browser or to make a social write.
