# F01-02 Profile Organization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Add workspace-scoped folders and tags for profiles, combine folder/tag/name filters, and persist the grid/list choice.

**Architecture:** SQLite migrations and Rust services remain authoritative for folder, tag and profile assignments. Tauri exposes typed organization commands; React renders the folder tree, tag filters, profile assignments and local view preference. The UI loads only selected-workspace records and combines filters locally.

**Tech Stack:** Tauri v2, Rust 1.95.0, SQLx 0.9.1 with bundled SQLite, React 19.3.1, TypeScript 7.0.2, Vitest 5.1.2, Tailwind CSS v4.

## Global Constraints

- Native build target is macOS 27.2 arm64 only; do not claim other targets.
- Keep all folder, tag and profile assignment operations scoped to the selected workspace.
- Do not add a platform field or platform filter to profiles; F01-06 owns social-account platform data.
- Folder/tag names are trimmed, 1–80 Unicode characters, reject control characters and use SQLite `NOCASE` uniqueness within a workspace.
- A profile may have zero or one folder and any number of workspace tags; tag filters require every selected tag.
- Selecting a folder includes profiles in that folder and nested folders. Name search, selected folder and selected tags combine with AND.
- Removing a folder unfiles its profiles and promotes child folders to the removed folder's parent. It never deletes profiles. Removing a tag removes only its assignment rows.
- Persist only the grid/list preference in localStorage; do not store workspace data there.
- Generated databases, runtime data, browser profiles, screenshots and secrets stay out of Git.

---

## File map

- `src-tauri/migrations/5_create_profile_organization.sql`: workspace folders, tags, profile assignment, indexes and foreign keys.
- `src-tauri/src/database.rs`: fresh schema version and migration-4 upgrade preservation tests.
- `src-tauri/src/organization.rs`: selected-workspace folder/tag CRUD and safe validation errors.
- `src-tauri/src/profiles.rs`: profile organization summaries, assignment transactions and workspace-scoped queries.
- `src-tauri/src/errors.rs`, `src/lib/app-errors.ts`: stable, path-free renderer errors.
- `src-tauri/src/lib.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`: typed Tauri commands and generated permissions.
- `src/features/profiles/ProfilesPage.tsx`: combined filters, persistent view selection, folder/tag assignment and management controls.
- `src/features/profiles/ProfilesPage.test.tsx`: filter combinations, folder tree, assignments and persisted view behavior.
- `src-tauri/src/organization.rs` and `src-tauri/src/profiles.rs` unit tests: migration-backed workspace isolation, validation and removal semantics.
- `docs/MASTER_SCHEMA.md`, `docs/DATABASE_SCHEMA.md`, `docs/DECISIONS.md`, `docs/phases/P01/F01-02.md`, `docs/ROADMAP.md`: canonical schema, decisions, evidence and generated status.

## Tasks

### Task 1: Lock the schema and preserve existing profile data

**Files:**
- Modify: `src-tauri/src/database.rs`
- Create: `src-tauri/migrations/5_create_profile_organization.sql`
- Modify: `docs/DECISIONS.md`, `docs/DATABASE_SCHEMA.md`, `docs/MASTER_SCHEMA.md`

**Interfaces:** Migration 5 adds nullable `profiles.folder_id`, `folders(id, workspace_id, parent_id, name, created_at, updated_at)`, `tags(id, workspace_id, name, created_at, updated_at)`, and `profile_tags(profile_id, tag_id, created_at)`. Foreign keys retain profiles on folder removal and cascade only assignment rows when a profile/tag is removed.

- [x] Add a migration-backed test that starts at version 4 with a workspace/profile, opens with the latest migrator, expects schema version 5, and verifies the existing profile/storage key remains unchanged while the organization schema exists.
- [x] Run `cargo test --locked --manifest-path src-tauri/Cargo.toml version_four_upgrade_preserves_profiles_and_adds_organization_schema -- --nocapture`; confirm the new expectation fails against the current migration set.
- [x] Add migration 5 with UUID-shaped primary keys, 1–80-character name checks, a workspace+`NOCASE`-name unique index per folder/tag table, `profiles.folder_id REFERENCES folders(id) ON DELETE SET NULL`, a folder-parent FK, and a composite primary key plus cascading FKs for `profile_tags`.
- [x] Update fresh database tests to expect schema version 5; update ADR-022 and both logical schema documents with the exact ownership and removal rules above.
- [x] Rerun the focused migration test and the complete `cargo test --locked --manifest-path src-tauri/Cargo.toml` suite.

### Task 2: Implement workspace-scoped folder and tag services

**Files:**
- Create: `src-tauri/src/organization.rs`
- Modify: `src-tauri/src/lib.rs`, `src-tauri/src/errors.rs`
- Test: `src-tauri/src/organization.rs`, `src-tauri/src/errors.rs`

**Interfaces:** `FolderSummary { id, parent_id, name }`, `TagSummary { id, name }`; service functions `list_folders`, `create_folder(name, parent_id)`, `rename_folder(folder_id, name)`, `remove_folder(folder_id)`, and matching list/create/rename/remove functions for tags. Functions take `&Database` and use the selected workspace from metadata.

- [x] Write migration-backed tests for nested folder creation/list order, case-insensitive duplicate rejection, invalid names/IDs, foreign-workspace parent/record rejection, child promotion and profile retention on folder removal, tag-assignment cascade on tag removal, and cross-workspace isolation.
- [x] Run the focused organization tests and confirm failures occur because the service module/functions are absent.
- [x] Implement `organization.rs` with one transaction per operation. `remove_folder` moves direct children to the deleted folder's parent, sets assigned profiles' `folder_id` to NULL, then deletes only the folder row. `remove_tag` deletes the selected-workspace tag and lets the join FK remove its assignments.
- [x] Map organization errors to stable codes and messages that expose no SQL/path details.
- [x] Rerun the focused tests, then all Rust tests and `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`.

### Task 3: Add profile organization assignments and enriched records

**Files:**
- Modify: `src-tauri/src/profiles.rs`
- Test: `src-tauri/src/profiles.rs`

**Interfaces:** Add serialized `ProfileOrganization { profile_id, folder_id: Option<String>, tag_ids: Vec<String> }`. Add `list_profile_organizations(database)` for all profiles in the selected workspace and `update_profile_organization(database, profile_id, folder_id, tag_ids)` for one active profile. Name edits remain in the existing profile service; organization assignment is committed atomically in its own transaction.

- [x] Add tests that assign a same-workspace folder and multiple tags, observe those values after list/reopen, reject archived or foreign-workspace assignment targets, deduplicate repeated tag IDs, reject malformed IDs, and confirm name edits/archive retain assignments.
- [x] Run the focused tests and observe the expected compile or assertion failures before changing production service code.
- [x] Implement canonical UUID validation and workspace ownership checks inside the existing profile transaction; deduplicate tag IDs before replacing join rows; return the updated assignment state.
- [x] Rerun profile tests, all Rust tests, Clippy and formatting.

### Task 4: Expose typed Tauri organization commands

**Files:**
- Modify: `src-tauri/src/lib.rs`, `src-tauri/src/build.rs`, `src-tauri/capabilities/default.json`, `src-tauri/src/errors.rs`, `src/lib/app-errors.ts`
- Test: `src-tauri/src/errors.rs`

**Interfaces:** Renderer commands are `list_folders`, `create_folder(name,parentId)`, `rename_folder(folderId,name)`, `remove_folder(folderId)`, the analogous four `tag` commands, `list_profile_organizations`, and `update_profile_organization(profileId,folderId,tagIds)`. No command accepts a workspace ID.

- [x] Add safe error-envelope tests for invalid folder/tag names, missing scoped records and duplicate names.
- [x] Register the commands and allow only those generated command permissions; add matching safe frontend error copy.
- [x] Run `cargo test --locked --manifest-path src-tauri/Cargo.toml` and `npm run typecheck`.

### Task 5: Build folder tree, tag filters, assignment controls and persistent view

**Files:**
- Modify: `src/features/profiles/ProfilesPage.tsx`, `src/features/profiles/ProfilesPage.test.tsx`
- Modify: `src/lib/app-errors.test.ts` when adding new safe messages.

**Interfaces:** Load profiles, folders, tags and profile organization summaries for the selected workspace; keep only IDs in IPC arguments. Render folders recursively in creation order, with select/create-child/rename/remove actions; render multi-select tag checkboxes and assignment checkboxes in a separate profile organization dialog. Store only `grid` or `list` under `social-agent-studio-profiles-view`.

- [x] Add UI tests first for nested-folder inclusion, all-selected-tags intersection, combined text+folder+tags, unfiled/empty states, profile assignment payloads containing only allowed IDs, folder-removal profile retention, tag removal behavior, safe errors and view preference after remount.
- [x] Run `npm test -- src/features/profiles/ProfilesPage.test.tsx --reporter=dot` and confirm the new cases fail for missing controls/behavior.
- [x] Implement the controls with existing Button, Input, Dialog, Badge and Empty components; disable conflicting controls while mutations are pending; refresh from Rust responses after mutations.
- [x] Persist the view selection only; do not persist query, folder, tag or profile values in localStorage.
- [x] Rerun the focused frontend tests, `npm test -- --reporter=dot`, `npm run typecheck` and `npm run build`.

### Task 6: Verify, review and close F01-02

**Files:**
- Modify: `docs/phases/P01/F01-02.md`, `docs/ROADMAP.md`, `docs/DECISIONS.md`, schema docs and this plan.

- [x] Verify migration 4-to-5 preserves rows and foreign keys; verify fresh database, selected-workspace folder/tag isolation, folder/tag/name filter AND behavior, nested folders, profile retention, archived records, safe errors and persisted grid/list view.
- [x] Run frontend/Rust tests, Clippy, format, production frontend build, macOS 27.2 arm64 Tauri app bundle, `python3 scripts/track.py --check`, and `git diff --check`.
- [x] Inspect the app bundle and Git diff for generated databases, profile data, cookies, screenshots or secrets; add each failed check with command, observed result, cause, fix and retest to F01-02's verification log.
- [x] Review the stacked PR diff at head `4650e0f05669f668f6b1a28abf4b002b048e8eb4`, regenerate the roadmap, mark F01-02 DONE after acceptance, commit and push the branch, and leave PR #12 open/unmerged. CodeRabbit explicitly skipped automated review for the non-default base branch; the manual diff review found no blocking issues and is recorded in the feature verification log.

## Acceptance checklist

- Folder tree and tag filter data are workspace scoped; platform filter stays deferred to F01-06.
- Text, selected folder (including descendants), and every selected tag combine with AND.
- Profiles may have no folder, a nested folder, and multiple tags; assignment updates are atomic.
- Removing folders/tags never deletes profile rows; folder children are promoted and profiles are unfiled.
- Grid/list preference survives a page remount; profile/workspace content is not stored in localStorage.
- Migration upgrade preserves F01-01 data; error envelopes omit database details.
- Native target evidence stays limited to macOS 27.2 arm64.
