# F02-02 Evidence and Screenshot Viewer Plan

> **For agentic workers:** Follow the user's autonomous implementation loop and test-first development. Record every failed check with command, observed result, root cause, remediation and retest in `docs/phases/P02/F02-02.md`. Do not change P01 review statuses.

**Goal:** Let a user explicitly capture, review and delete bounded browser evidence that survives restart.

**Architecture:** Add a fixed sidecar `capture` RPC using Playwright's current-page viewport screenshot. Rust validates the active profile/read lease, validates PNG bytes, creates a generated managed file under app data, stores relative-path metadata and SHA-256 in SQLite, and serves previews only after verifying the hash. Profile details renders the evidence viewer. The evidence belongs to the profile; F02-04 may later add a nullable job-run reference. No external writes or file paths cross into the renderer.

**Limits:** Only an F02-01-supported HTTPS source; 1920x1080 CSS viewport; 8 MiB PNG; 25 unexpired items per profile; 30-day expiry; generated UUID files in a non-symlink app-owned directory (0700, image files 0600 on macOS). Capture is a direct user action. Before every capture, explain that the screenshot can contain personal/user content and is stored locally without automatic PII redaction. An unlink retry queue reconciles failed deletions.

**Tech:** Existing Rust 1.95/Tauri 2.13, Node 26.14/Playwright 1.65, SQLx 0.9.1, SHA-256 crate and Base64; pin `png` 0.18.1 for bounded structural decode of untrusted screenshot bytes.

## Work Breakdown

1. Add a clean-database migration 13 and Rust database tests for metadata constraints, composite workspace/profile ownership, selected-workspace isolation, expiry, quota and cleanup-queue behavior.
2. Add sidecar screenshot RPC with real Chromium fixture tests for allowed/unsupported source, screenshot MIME/size/dimensions, no path exposure and malformed request rejection.
3. Add Rust PNG validation, private managed storage, SHA-256, safe list/get/delete services and fixed Tauri commands/capabilities.
4. Add the profile evidence panel with a privacy warning before every capture, persistent list/preview, unavailable state, delete action and focused UI tests.
5. Run all Rust/frontend/sidecar checks, tracker, capability checks and unsigned macOS arm64 bundle; run a read-only review and resolve findings before acceptance.
6. Update the feature evidence, this plan, decisions, database schema, roadmap and handoff; stage only intended F02-02 files.

## Test Matrix

| Boundary | Test |
|---|---|
| Sidecar | Real local Chromium captures a PNG only from the allowed current page; blocks unsupported current source and malformed profile/method inputs |
| Bounds | Reject viewport dimensions above 1920x1080 and PNG bytes above 8 MiB; no unbounded/whole-page capture |
| File safety | Rust rejects invalid PNG signature/dimensions/oversize, symlinked root/file, unsafe stored paths, hash mismatch and missing image without exposing paths; owner-only permissions are enforced on macOS |
| Persistence | Capture metadata and bytes survive database reopen; preview data URI is returned only for selected workspace/profile and matching SHA-256 |
| Expiry/quota | Expired entries are inaccessible and pruned; the 26th unexpired capture for a profile is rejected |
| Isolation | Cross-workspace profile IDs cannot list, capture, preview or delete another workspace's artifacts |
| Delete | User deletion removes the managed file and DB row; injected unlink failure leaves metadata hidden and filename queued, then a retry removes file and queue entry; profile/workspace cascades also enqueue filenames |
| UI | Per-capture privacy warning is explicit; loading/empty/missing/corrupt/error states, preview and delete are accessible and tested |
| Tracker | Migration 13 and every permission/command are registered; roadmap follows feature frontmatter; user-copy files and screenshots stay untracked |

## Official references checked 2026-12-11

- Playwright [`Page.screenshot`](https://playwright.dev/docs/api/class-page#page-screenshot) returns a buffer and supports animation/caret controls; [`Page.viewportSize`](https://playwright.dev/docs/api/class-page#page-viewport-size) exposes the CSS viewport for bounds checks.
- Tauri 2.13.0 [`PathResolver`](https://docs.rs/tauri/2.13.0/tauri/path/struct.PathResolver.html) exposes app-owned data paths.
- [`sha2` 0.11.3](https://docs.rs/sha2/0.11.3/sha2/) supports SHA-256 hashing.
- [`png` 0.18.1](https://docs.rs/png/0.18.1/png/) provides a decoder with explicit resource limits for validating screenshot bytes.

## Execution / Review

- [x] Test-first implementation and all failed-check retests recorded in the feature spec.
- [x] Full verification and native target evidence attached.
- [x] Independent read-only review complete; no actionable findings remain.
- [x] Roadmap regenerated; feature marked DONE after all acceptance criteria passed.
- [ ] Intended F02-02 changes committed on `codex/F02-02-evidence-viewer`; sync to `main` only after acceptance/review and the user's established main-sync instruction.
