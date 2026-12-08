# F00-05 Workspace and Settings Implementation Plan

> **For agentic workers:** Inline execution is authorized by the user's autonomous task-loop request. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user create and select local workspaces, save each workspace's timezone and default content language, retain the selection across restarts, and display the local database path.

**Architecture:** Rust owns the `workspaces` and `settings` tables and receives all settings writes through narrow Tauri commands. A global `app_metadata.selected_workspace_id` pointer selects the current workspace; workspace detail reads and setting writes operate only on that selection. The React Settings route calls these commands and reads the database file path from F00-04 diagnostics.

**Tech Stack:** Existing Tauri 2.13.0 / SQLx 0.9.1 / React 19.3.1 stack; pin `chrono-tz` 0.10.4 for IANA timezone validation and `uuid` 1.29.3 with only v4 generation enabled. Use the existing React Testing Library, Vitest, SQLx, serde and Tauri invoke APIs; add no frontend package.

## Global Constraints

- `docs/phases/P00/F00-05.md`, `docs/DATABASE_SCHEMA.md` and ADR-014 set feature scope and storage decisions.
- Workspace data stays local in SQLite. No cloud login, social account, platform write, secret or workspace deletion is introduced.
- Workspace IDs are UUID text. Settings queries are always scoped to the selected workspace; list results expose only workspace IDs, names and selection state.
- Validate names (trimmed, 1–80 characters), content language (`en` or `vi`) and IANA timezone names in Rust before any write.
- New workspaces default to Vietnamese content and `Asia/Ho_Chi_Minh`, and creating one selects it. The application UI remains English; `content_language` is the default for future workspace content.
- Storage location is read-only and displays the database file path already returned by `get_database_info`.
- Preserve the macOS 27.2 arm64 development target, local-only UI, keyboard accessibility, semantic design tokens and the strict Tauri CSP.
- Keep browser profiles, databases, screenshots, credentials and user content out of Git.

---

### Task 1: Write backend and UI acceptance tests first

**Files:**
- Create: `src-tauri/src/workspace.rs` (tests only during the red step)
- Create: `src/features/workspace/WorkspaceSettingsPage.test.tsx`
- Modify: `src-tauri/src/lib.rs` to declare the test module when adding implementation.

**Expected service contract:**

```rust
pub(crate) struct WorkspaceSummary { pub id: String, pub name: String, pub is_selected: bool }
pub(crate) struct WorkspaceSettings { pub id: String, pub name: String, pub timezone: String, pub content_language: String }
pub(crate) async fn list_workspaces(database: &Database) -> Result<Vec<WorkspaceSummary>, WorkspaceError>;
pub(crate) async fn get_selected_workspace(database: &Database) -> Result<Option<WorkspaceSettings>, WorkspaceError>;
pub(crate) async fn create_workspace(database: &Database, name: &str, timezone: &str, content_language: &str) -> Result<WorkspaceSettings, WorkspaceError>;
pub(crate) async fn select_workspace(database: &Database, workspace_id: &str) -> Result<WorkspaceSettings, WorkspaceError>;
pub(crate) async fn update_selected_workspace_settings(database: &Database, timezone: &str, content_language: &str) -> Result<WorkspaceSettings, WorkspaceError>;
```

- [x] Test creating/selecting a workspace and retaining its ID, timezone and language after closing and reopening the database.
- [x] Test that updating selected workspace A leaves workspace B's settings unchanged, then selecting B returns B's settings.
- [x] Test an invalid IANA timezone, unsupported language and blank/overlong name are rejected before data is written.
- [x] Test the Settings route's empty state, create/select flow, saved settings, displayed database location and a validation error returned by the Rust boundary.
- [x] Run focused Rust and Vitest tests; record the expected red failures before implementing production code.

### Task 2: Add the schema and record resolved feature decisions

**Files:**
- Create: `src-tauri/migrations/3_create_workspaces.sql`
- Modify: `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/src/database.rs`, `.gitattributes`
- Modify: `docs/DECISIONS.md`, `docs/DATABASE_SCHEMA.md`, `docs/phases/P00/F00-05.md`, `docs/ROADMAP.md`, this plan.

- [x] Pin `chrono-tz = 0.10.4` and `uuid = 1.29.3` with only `v4`; verify their MSRVs against Rust 1.95.0 and record official documentation in ADR-014.
- [x] Add `workspaces` with UUID, trimmed-name, timezone and UTC timestamp constraints; add `settings` with a composite `(workspace_id, key)` primary key, cascading foreign key, JSON validation and UTC timestamps.
- [x] Add a crate-visible database pool accessor for the workspace service without exposing the pool to IPC.
- [x] Record the selected-workspace pointer, supported content-language semantics/defaults, timezone validation and read-only database-path decision in ADR-014 and the schema docs.
- [x] Mark F00-05 IN_PROGRESS and regenerate the roadmap from feature frontmatter.

### Task 3: Implement and verify Rust workspace storage

**Files:**
- Modify: `src-tauri/src/workspace.rs`, `src-tauri/src/database.rs`, `src-tauri/src/lib.rs`

- [x] Implement safe validation, v4 UUID generation, workspace listing, selected-workspace lookup, transactional creation/selection and selected-workspace setting updates.
- [x] Keep the selected-workspace pointer in global `app_metadata`; keep the `content_language` JSON setting and timezone inside the workspace's own rows.
- [x] Expose list/current/create/select/update commands with camelCase IPC arguments and generic database-error messages; do not expose SQL errors or other workspace values.
- [x] Run the focused Rust tests until selection/restart, workspace scoping and rejected-input cases pass.

### Task 4: Implement the real Settings route

**Files:**
- Create: `src/features/workspace/WorkspaceSettingsPage.tsx`, `src/features/workspace/WorkspaceSettingsPage.test.tsx`
- Modify: `src/App.tsx`, `src/routes/registry.ts`, `src/App.test.tsx`

- [x] Replace the `/settings` placeholder with a labeled page containing workspace creation/selection, selected workspace name, language and timezone fields, database file path, loading/error/saving states and keyboard-accessible controls.
- [x] Default the create form to `New workspace`, `vi` and `Asia/Ho_Chi_Minh`; after creation show it as selected.
- [x] Refresh selected details when the user selects another workspace and save preference changes through the selected-only Rust command.
- [x] Show validation errors without claiming a save, and never include local stored values in a database error.
- [x] Run component and complete frontend suites; inspect the Settings renderer in the local browser preview. Native-window inspection was attempted, but the desktop controller returned `cgWindowNotFound`.

### Task 5: Review, verify and hand off

- [x] Run `cargo fmt --check --manifest-path src-tauri/Cargo.toml`, `cargo test --locked --manifest-path src-tauri/Cargo.toml` (8 tests), `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`, `npm test -- --reporter=dot` (23 tests), `npm run typecheck`, and `python3 scripts/track.py --check`.
- [x] Build the `.app` on macOS 27.2 arm64 (6.14 MiB), verify startup and schema version 3, and report that native-window visual inspection is unavailable through the local controller.
- [x] Review schema migration, full diff, lockfile, selected-workspace scoping, ignored local artifacts and staged credential patterns; update feature evidence and mark DONE after acceptance.
- [x] Commit, push, create PR #5 stacked on F00-04, verify the remote head and self-review before starting another feature.

## Review record

- Reviewed PR #5 at head `8ea2ce52f6d353b5e771ea7311a01dd69477379a`; the GitHub diff matches the locally verified commit, the PR merge state is `CLEAN`, and there are no review comments or actionable findings from the manual schema, Rust IPC/storage, UI state, test, tracker, and staged-file review.
- GitHub CodeRabbit check passed with “Review skipped: reviews are disabled for this base branch.” No automated or human GitHub review was submitted; this review record is the manual review for the stacked feature branch. PR #5 remains open and unmerged.

## Plan self-review

- Spec coverage: local create/select, restart persistence, timezone rejection, setting values, selected-workspace scoping and read-only storage path are covered by Tasks 1–5.
- Scope check: no cloud login, workspace deletion, profile/domain data, credentials, social action or UI translation is added.
- Compatibility check: both new Rust dependencies have published MSRVs below pinned Rust 1.95.0 and exact implementation versions will be recorded in ADR-014.
