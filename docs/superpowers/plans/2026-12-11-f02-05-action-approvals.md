# F02-05 Action Approval Implementation Plan

> **For agentic workers:** Use the repository's test-first loop. Keep the action surface local-only; record every failed acceptance check and retest in `docs/phases/P02/F02-05.md`.

**Goal:** Persist explicit, exact-scope user approvals for the two currently planned social actions while keeping actual external writes unavailable.

**Architecture:** Migration 16 stores immutable typed approval requests. Rust binds each request to the selected workspace, verified actor, confirmed identity-target link, allowlisted action, payload schema version, canonical JSON and SHA-256. The user reviews and decides in `/approvals`. A trusted Rust-only one-use claim rechecks all scope and readiness gates and consumes the approval atomically. No Tauri claim command, API adapter or browser write action is added.

**Tech Stack:** Existing Rust/SQLx/SQLite, `sha2`, serde_json, Tauri commands/capability generation, React/Vitest. No new dependency.

## Locked Scope

- Allow only `publish_post` and `reply_comment`; reject other action identifiers.
- `publish_post` payload v1: object with required trimmed `text` (1–20,000 Unicode scalar values) and optional UUID `media_asset_id`; no other fields.
- `reply_comment` payload v1: object with required trimmed `text` (1–10,000 Unicode scalar values) and required trimmed `parent_comment_id` (1–160 characters); no other fields.
- Expiry is chosen from 900, 3,600 or 86,400 seconds and begins when the request is created. There is no renew or edit operation.
- Requests are workspace-scoped and require the current profile/account/identity-target link to be action-ready. Approval and claim repeat that check; claim also checks exact identity, target, action, payload version/hash, state and expiry.
- An approved request is consumed once in a Rust-internal function. There is no IPC command for consumption and no production social-write path.
- Editing means creating a new request. A rejected, consumed, expired or mismatched request cannot be reused.

## Work Breakdown

### Task 1: Tests first

- [x] Add migration tests for v16 clean install and v15 upgrade preservation, state/action/version/payload checks, exact payload immutability and identity-target cascade behavior.
- [x] Add service tests for valid and invalid action schemas, canonical payload hashing, rejected/consumed state after restart, pending/approve/reject transitions, and bounded expiry choices.
- [x] Add fail-closed claim tests for changed payload/version, wrong identity, target, action or workspace, expired approval, revoked local confirmation, expired account health and replay; prove only one concurrent claim succeeds.
- [x] Add command/capability tests for the four UI commands; assert no consume, publish, reply, send, browser-write or external API command is exposed.
- [x] Run the focused tests and record expected failures and retests in the feature document.

### Task 2: Migration and service

- [x] Add migration 16 `action_approvals` with UUID IDs, workspace/identity/target references, strict action/state/version/TTL checks, JSON-object payload (up to 96 KiB), lowercase SHA-256, immutable scope and legal state transitions, decision/consumption timestamps and query indexes.
- [x] Implement canonical typed payload validation and hashing. Bind the hash to workspace, identity, target, action and schema version.
- [x] Implement create/list/approve/reject and internal atomic one-time claim. Revalidate active profile, verified account and user-confirmed actor-target mapping at request, decision and claim time.
- [x] Use stable safe error envelopes and selected-workspace scoping. Never return claim capability to the renderer.
- [x] Rerun focused service/migration and concurrency tests; record and retest any failure.

### Task 3: Tauri and UI

- [x] Add only `create_action_approval`, `list_action_approvals`, `approve_action_approval`, `reject_action_approval` and their main-window permissions.
- [x] Add `/approvals` with actor/target selection, allowlisted action, typed payload editor, supported expiry choices, exact payload preview, approve/reject controls, loading/empty/error states and clear status labels.
- [x] State visibly that approval only records permission for the displayed exact scope and does not send, publish or reply.
- [x] Test create, validation, preview, expiry, approve/reject, reload, failure states and absence of any execution action.
- [x] Run focused frontend tests and TypeScript checks.

### Task 4: Review and close

- [ ] Run final full P02 Rust/frontend/sidecar checks and build the unsigned macOS arm64 app; exercise the native window at phase close.
- [x] Obtain independent F02-05 review; resolve and retest every finding before status DONE.
- [x] Record all failed checks with command, output, cause, fix and retest in the feature document.
- [x] Update the handoff with final main commit; commit and fast-forward to `main` before F02-06.

## Review Gate

Official SQLite JSON and transaction docs and Tauri command/permission docs were checked on 2026-12-11 and are linked in ADR-035. F01-06's local confirmation does not prove platform access or authorize a particular action. F02-05 approval remains a local one-time gate; future external-write features must supply platform-specific authorization, preflight, reconciliation and audit evidence.
