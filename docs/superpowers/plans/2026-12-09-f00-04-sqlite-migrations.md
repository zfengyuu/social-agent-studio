# F00-04 SQLite and Migrations Implementation Plan

> **For agentic workers:** Inline execution is authorized by the user's autonomous task-loop request. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Initialize a local SQLite database at first launch, apply embedded transactional migrations, preserve rows on upgrade/restart, and expose only safe database diagnostics to the app.

**Architecture:** Rust owns a SQLx `SqlitePool` limited to one connection and managed as Tauri application state. The database lives under Tauri's app-data directory. Connection options enable foreign keys, WAL, create-if-missing and a bounded busy timeout. SQLx embeds versioned migrations and `build.rs` watches their directory. The only first schema is a global, non-secret `app_metadata` table; workspace/profile/domain tables remain owned by their later features. A narrow read-only command reports database path, schema version and journal mode for the future diagnostics view.

**Tech Stack:** Existing Rust 1.95.0 / Tauri 2.13.0; SQLx 0.9.1 with only Tokio runtime, SQLite, migration and macro features; serde 1.0.229 for the read-only command result. No SQLx CLI, ORM, app-domain table or credential store is added.

## Global Constraints

- `docs/phases/P00/F00-04.md` and `docs/DATABASE_SCHEMA.md` define scope; F00-01 remains DONE.
- `app_metadata` is global metadata only: no passwords, cookies, tokens, workspace settings or future domain data.
- Domain IDs, workspace tables and their constraints stay with their owning feature; do not implement F00-05/F00-06 early.
- Every pooled connection enables foreign keys; the single connection pool serializes all app access and uses WAL.
- Migrations stay transactional. Failed migrations preserve earlier successful versions and roll back all changes from the failing version.
- Database status reveals path/schema version/journal mode only; errors sent to the renderer are generic and contain no stored values.
- Keep the native development target explicit: macOS 27.2 arm64 host; do not claim native-window visuals when the UI controller cannot observe a window.

---

### Task 1: Write database acceptance tests first

**Files:**
- Create: `src-tauri/src/database.rs`
- Modify: `src-tauri/src/lib.rs`

- [x] Test fresh initialization, schema version, foreign-key enforcement and WAL mode.
- [x] Test a version-1 database fixture upgrades to the current schema while preserving an existing metadata row.
- [x] Test a deliberately failing migration rolls back its DDL/data and does not mark that version applied.
- [x] Test a row survives closing and reopening the database.
- [x] Run the focused Rust tests and record the expected red result before implementation.

### Task 2: Pin and document the foundation decisions

**Files:**
- Modify: `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/build.rs`, `.gitattributes`
- Modify: `docs/DECISIONS.md`, `docs/DATABASE_SCHEMA.md`, `docs/phases/P00/F00-04.md`, `docs/ROADMAP.md`, this plan.

- [x] Pin SQLx 0.9.1 with `runtime-tokio`, `sqlite`, `migrate` and `macros`; pin serde 1.0.229 for the diagnostic command result.
- [x] Record the global metadata-only schema and why domain tables remain deferred to their feature owners.
- [x] Force LF endings for SQL migrations and configure Cargo to rebuild when the migration directory changes.
- [x] Confirm the pinned Rust 1.95.0 compiler exceeds SQLx 0.9.1's published Rust 1.94.0 minimum.

### Task 3: Implement the single-writer database service

**Files:**
- Create: `src-tauri/migrations/1_create_app_metadata.sql`, `src-tauri/migrations/2_add_metadata_created_at.sql`
- Modify: `src-tauri/src/database.rs`, `src-tauri/src/lib.rs`

- [x] Create/open the DB under Tauri app data, ensure the directory exists, apply WAL/foreign-key/busy-timeout options, and run embedded migrations.
- [x] Limit the SQLx pool to one connection and manage the database service at app startup.
- [x] Provide read-only diagnostics with the path, successful migration version and journal mode; return generic IPC errors without database values.
- [x] Keep migrations transactional; make the schema preserve JSON metadata and ISO-8601 UTC timestamps across the test upgrade.
- [x] Run focused Rust tests and fix any failing migration, storage or setup behavior.

### Task 4: Verify, review and hand off

- [x] Run `cargo fmt --check --manifest-path src-tauri/Cargo.toml`, `cargo test --locked --manifest-path src-tauri/Cargo.toml`, and `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`.
- [x] Build the `.app` bundle on macOS 27.2 arm64; verify app-data initialization and document native-window visibility limitations.
- [x] Run `python3 scripts/track.py --check`, review the full diff/lockfile, ignored local files and staged credential patterns, then regenerate roadmap and mark DONE with evidence.
- [x] Commit and push this feature branch, create a PR stacked on F00-03, and self-review the PR diff.

## Plan self-review

- Spec coverage: first-launch database, version/path diagnostics, SQLx single writer, foreign keys, WAL, UTC timestamps, failed-migration rollback, upgrade fixture and restart persistence map to Tasks 1–4.
- Placeholder scan: no credential handling, user-owned domain tables or unresolved access/dependency placeholder; future workspace schema remains with F00-05.
- Version check: SQLx 0.9.1 is documented for Rust 1.94.0, compatible with the pinned Rust 1.95.0 toolchain; official source references are recorded in ADR-013.

## PR review record

- PR [#4](https://github.com/zfengyuu/social-agent-studio/pull/4) targets `feature/F00-03-app-shell-route-registry`; the remote head matched local commit `7c0262c1a8254d2cbd3a6953689aab80bfca4142` at review time and GitHub reported `CLEAN` / mergeable.
- Manual self-review covered migration constraints and rollback, one-connection setup, read-only diagnostics, scope boundaries, lockfile, generated roadmap, ignored database sidecars and staged credential patterns; no findings remained.
- GitHub reported CodeRabbit checks as passed with the note that reviews are disabled for this non-default stacked base. The PR had no submitted reviews or inline review threads.
