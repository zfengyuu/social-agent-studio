# F01-07 Profile Detail and Incident Center Implementation Plan

> Inline execution is authorized by the user's autonomous task loop. Feature frontmatter and this plan govern implementation; do not start code until the scope decision and dependency update are recorded.

**Goal:** Add a workspace-scoped profile detail screen with tags, local notes, observed browser-session history, social-account health and timestamped login incidents that can only be resolved after a fresh manual health check.

**Architecture:** Rust and SQLite own profile details, append-only health-check/session observations, incident transitions, and selected-workspace checks. React renders the profile route and reuses existing social-account controls. An incident is created only when a user records an account as `expired`; it is not inferred from a platform page. Resolution requires a later `verified` health-check sequence and a separate explicit resolve action.

**Tech Stack:** Existing Tauri 2.13.0, React 19.3.1, TypeScript 7.0.2, SQLx 0.9.1, bundled SQLite. No dependency additions or platform API calls.

## Global Constraints

- Keep native build target OS explicit: macOS 27.2 arm64; other targets remain unverified.
- Keep commands selected-workspace scoped and restricted to the main window.
- Do not inspect page contents, cookies, tokens or credentials; do not add social actions or infer platform login state.
- A user-recorded `verified` health state is not platform verification; incident resolution requires a newer persisted health-check sequence.
- Keep profile notes and history in local SQLite; keep secrets, browser profiles, cookies, screenshots and databases out of Git.
- Use existing Design System components and the observed Loha inventory as research context, not as a functionality guarantee or branding source.
- Test first, observe the expected failure, implement the smallest change, then retest. Log every failed check with its cause, fix and retest in F01-07.md.

## Scope Decision

- A login-failure incident is a user-reported event created when the user explicitly sets an account's health to `expired`. Show its recorded time and label it as user-reported; do not claim automatic platform detection.
- Resolving an incident requires an active profile, an account still in the selected workspace, a later persisted health-check sequence with status `verified`, and an explicit resolve command. A later `expired` or `needs_human` check blocks resolution.
- Record browser-session history only for persisted local `browser_sessions` transitions (`launching`, `running`, `closed`, `expired`). Do not store app-instance owner IDs or browser content.
- Store optional profile notes in SQLite, trimmed and limited to 2,000 Unicode characters. Reuse F01-02's folder/tag relationships rather than duplicating them.
- Archived profiles are read-only. Their current status and existing incidents/history remain visible.

## File Map

- `src-tauri/migrations/9_create_profile_details_and_history.sql`: profile notes, health-check sequence, incidents and browser-session event history.
- `src-tauri/src/profile_details.rs`: selected-workspace profile detail, note update, incident list/resolve and session-history reads.
- `src-tauri/src/social_accounts.rs`: append a health-check record and open a deduplicated login-failure incident when the user records `expired`.
- `src-tauri/src/profile_leases.rs`: append observed browser-session state events on launch, running, stop and expiry transitions.
- `src-tauri/src/database.rs`: migration version and schema assertions.
- `src-tauri/src/errors.rs`: safe stable errors for notes, fresh-check requirement and incident resolution.
- `src-tauri/src/lib.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`: Tauri commands and main-window-only permissions.
- `src/features/profiles/ProfileDetailsPage.tsx`: detail view, notes, tags, live session state/history and incidents.
- `src/features/profiles/ProfilesPage.tsx`: entry links to details.
- `src/App.tsx`, `src/routes/registry.ts`: functional `/profiles/:id` route.
- existing Rust module tests, `src/App.test.tsx`, and `ProfilesPage.test.tsx`: acceptance and regressions.
- `docs/phases/P01/F01-07.md`, `docs/DATABASE_SCHEMA.md`, `docs/DECISIONS.md`, `docs/ROADMAP.md`: canonical status, schema, decision and generated tracker.

## Task 1: Resolve the Dependency-Only Blocker

- [x] Verify F01-06 is DONE and its only dependency is satisfied.
- [x] Record ADR-026 with the user-reported incident source, fresh-check rule, local session history and notes scope.
- [x] Change F01-07 from BLOCKED to IN_PROGRESS and replace its generic next action with the resolved dependency state.
- [x] Save this implementation plan before touching feature code.

## Task 2: Add Persisted History and Profile Notes

- [x] Write migration tests for `profiles.notes`, `social_account_health_checks`, `profile_incidents` and `profile_session_history`; run the focused Rust tests and confirm they fail because schema version 9 and these structures are absent.
- [x] Add migration 9. `social_account_health_checks.id` and `profile_session_history.id` are SQLite ordered event sequences; all domain IDs remain UUID text. Add UTC timestamp checks and status checks. Profile incidents store only fixed type/status, profile/account references, opening check sequence, and opened/resolved timestamps.
- [x] Update migration-version and fresh-schema tests. Run the focused migration test and version-one upgrade tests.

## Task 3: Profile Details, Notes, and Incidents

- [x] Add red service tests for selected-workspace profile detail and tag/folder joins; note trimming, 2,000-character limit, archived-profile write rejection and foreign-workspace not-found behavior.
- [x] Add red incident tests: setting `expired` records a user-confirmed health-check timestamp and creates one open incident; repeated expired checks do not duplicate an open incident; stale/expired checks cannot resolve; a newer verified health-check sequence allows one explicit resolution; a second resolution is rejected safely.
- [x] Implement `get_profile_detail(database, profile_id)`, `update_profile_notes(database, profile_id, notes)`, `list_profile_incidents(database, profile_id)`, and `resolve_profile_incident(database, incident_id)` in `profile_details.rs` with UUID validation and selected-workspace transactions.
- [x] Update `set_social_account_health` to append a health-check row in the same transaction and create an incident only for a user-selected `Expired` state. Keep `verified` status user-declared and never inspect a platform page.
- [x] Run the focused Rust service tests. Error envelopes use fixed safe app error codes; full suite remains part of final acceptance.

## Task 4: Record Browser Session History

- [x] Add red `ProfileLeaseManager` tests for launch, running, stop and expired-session history, including absence of owner IDs.
- [x] Add a transaction helper that records fixed event names and timestamps without storing browser paths, owner labels or page content.
- [x] Record `launching` after claim, `running` only after the sidecar confirms it, `closed` before owned stop, and `expired` before expired lease cleanup. Preserve prior event rows when the current session row is deleted.
- [x] Run the focused profile-lease history test; full Rust suite remains part of final acceptance.

## Task 5: Build the Profile Detail Route

- [x] Add React route tests for direct `/profiles/:id` loading, workspace-scoped data, notes and tag display, active/archived read-only behavior and current session status/history.
- [x] Add incident tests for user-reported timestamps, no fake resolved state, disabled resolution before a fresh verified check, and explicit resolution after the backend allows it; Rust service tests cover safe stale/archived/cross-workspace failures.
- [x] Implement `ProfileDetailsPage` with `get_profile_detail`, `update_profile_notes`, `get_profile_browser_status`, `list_profile_session_history`, `list_profile_incidents` and `resolve_profile_incident`; call browser status before reading history so expiry reconciliation is reflected.
- [x] Wire the detail route in `App.tsx`; add an accessible Details link to each profile card/list row. Keep archived details readable but write controls disabled.
- [x] Run focused `App.test.tsx` and `ProfilesPage.test.tsx` route/link checks; the full frontend suite and TypeScript/build checks remain in final verification.

## Task 6: Register and Review the Feature

- [x] Register each command in `lib.rs` and `build.rs`; add only the matching permissions to `default.json`, scoped to `main`.
- [x] Run full Rust/frontend tests, `npm run build`, `cargo check --offline`, Clippy with `-D warnings`, `cargo fmt --all -- --check`, `python3 scripts/track.py --check`, and `git diff --check`.
- [x] Build the local app on macOS 27.2 arm64 and inspect the executable architecture and generated capability. No screenshot or live social check is claimed.
- [x] Review the full diff; update schema, ADR, feature evidence and generated roadmap in this change.
- [x] Commit as `dfebb87`, push and open stacked PR [#16](https://github.com/zfengyuu/social-agent-studio/pull/16); record CodeRabbit `pass` with review skipped for the non-default base, zero GitHub reviews, and the completed manual diff review. Keep the next feature behind the PR review gate.

## Self-Review

- Every F01-07 objective is covered: overview, folder/tags, notes, health, session history and incidents.
- Login failure uses a user-confirmed expired status, not a platform observation. Resolution checks a monotonically later verified event plus an explicit action, preventing same-millisecond timestamp ambiguity.
- History tables store fixed state labels and UTC event times only; account health source, browser ownership, paths, cookies and user content are not inferred or exported.
- No new dependency or social write is introduced. The UI uses the existing local Design System.
