# F00-09 Foundation Release Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use the existing authorized inline execution loop. Keep the target and verification evidence explicit; do not publish a release.

**Goal:** Build and smoke-test the first macOS arm64 app and DMG, verify a clean workspace survives an app restart, and document the supported verification target.

**Architecture:** Reuse the exact npm/Rust lockfiles and existing Tauri build hooks. Build an unsigned local `.app` and `.dmg` on the verified macOS 27.2 arm64 host. Run a separate smoke configuration with a unique app identifier and temporary data directory so the user's existing app data remains untouched; create a canary workspace, restart, and verify it is still selected.

**Tech Stack:** Node 26.14.0/npm 11.21.3, Rust 1.95.0, Tauri 2.13.0, SQLx 0.9.1, SQLite migrations 1–3, macOS 27.2 arm64, Tauri CLI `--config` overlay and `.app`/DMG bundlers.

## Global Constraints

- F00-06, F00-07 and F00-08 are DONE and remain unmerged in the stacked PR flow.
- The user said “continue task” after macOS arm64 was offered as the recommended target; scope this foundation gate to the only verified host: macOS 27.2 arm64. Do not claim support for other macOS versions, Intel/universal builds, Windows or Linux.
- Build an unsigned local validation artifact only. Do not publish it; public macOS distribution requires signing and notarization.
- Keep the existing user app data untouched; isolate the smoke app data under a unique temporary directory and remove only that temporary data after verification.
- Keep lockfiles and all existing pinned dependency versions; do not add packages.
- Do not stage databases, app bundles, DMGs, screenshots, tokens, cookies or test user content.
- Record exact commands, source commit, artifact digest and verified platform in the release note before marking DONE.

---

## File map

- Modify `docs/DECISIONS.md` and `docs/MASTER_SCHEMA.md` to close the release-target decision and record local unsigned validation scope.
- Modify `docs/phases/P00/F00-09.md` with the target, acceptance, and evidence.
- Modify `README.md` with pinned setup and macOS arm64 build instructions.
- Create `docs/releases/0.1.0-foundation.md` as the local foundation release note.
- Create this execution plan and regenerate `docs/ROADMAP.md` from feature frontmatter.
- Use existing `package-lock.json`, `src-tauri/Cargo.lock`, Tauri config and workspace restart tests; no app runtime code or dependency change is planned.

## Task 1: Resolve release target and unblock F00-09

- [x] Confirm F00-06/F00-07/F00-08 are DONE and record macOS 27.2 arm64 as the single F00-09 foundation target in ADR-018.
- [x] Update ADR-009, `docs/MASTER_SCHEMA.md`, F00-09 scope and README; do not imply a public release or cross-platform support.
- [x] Set F00-09 to IN_PROGRESS and regenerate/check the roadmap with `python3 scripts/track.py` and `python3 scripts/track.py --check` (120 features).

## Task 2: Build the reproducible local installer

- [x] Confirm the host is macOS 27.2 arm64 with Node 26.14.0/npm 11.21.3 and Rust 1.95.0; confirm both lockfiles are present.
- [x] Run `npm ci`, `npm test -- --reporter=dot`, `npm run typecheck`, `cargo fmt --check --manifest-path src-tauri/Cargo.toml`, `cargo test --locked --manifest-path src-tauri/Cargo.toml`, `cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`, and `python3 scripts/track.py --check`.
- [x] Build the `.app` and arm64 `.dmg`, verify their bundle/image details, and inspect the app executable with `file`. The normal DMG wrapper stalled in Finder's cosmetic AppleScript; rerunning the generated script with `--skip-jenkins` produced a valid DMG without custom Finder layout.
- [x] Keep the unsigned installer local; record its SHA-256 digest and explicit non-distribution status.

## Task 3: Fresh install and restart smoke check

- [x] Mount the generated DMG read-only, copy its `.app` to a temporary install directory with `ditto`, inspect its app identifier and arm64 executable, then detach the DMG.
- [x] Generate a temporary Tauri config overlay with a unique smoke identifier and `app.appDirectoriesOverride.data` pointing to a unique temporary directory. Build a smoke `.app` from the same source using that overlay; do not touch `~/Library/Application Support/com.zfengyuu.social-agent-studio`.
- [x] Open the smoke app with the native controller, go to Settings and create one canary workspace.
- [x] Quit the exact smoke app, relaunch it, and verify the canary remains selected. Query the isolated SQLite database to confirm it contains the workspace and selected-workspace metadata.
- [x] Remove only the temporary smoke app-data directory and test copies after recording results; keep all build artifacts ignored.

## Task 4: Evidence, review and PR

- [x] Write exact platform, checks, build artifact name/size/digest, persistence result and source commit in the release note and F00-09 evidence.
- [x] Run tracker and diff checks, review staged files and ensure no DB/artifact/test data is tracked; mark F00-09 DONE only if installer and restart acceptance pass.
- [x] Commit and push the feature branch; open [stacked PR #9](https://github.com/zfengyuu/social-agent-studio/pull/9) against F00-08; verify remote head `29c0d6a9fd6dfb1dbfd36480d46a92123a7f580b`; manually review the docs-only diff and leave the PR unmerged. GitHub reports no configured checks for this branch.

## Plan self-review

- Spec coverage: locked dependencies, native app/DMG, clean app-data startup, workspace persistence after restart, setup/support documentation and release notes map to Tasks 1–4.
- Isolation: the current production bundle ID already has an app-data directory; smoke verification uses a different identifier and temporary `appDirectoriesOverride.data` path.
- Scope: local unsigned validation only. No public upload, signing credentials, notarization, Windows/Linux target, social account or external write.

## Official references checked

- Tauri DMG build command and installer behavior: https://v2.tauri.app/distribute/dmg/
- Tauri local bundle build and signing notes: https://v2.tauri.app/distribute/
- Tauri CLI build options: https://v2.tauri.app/reference/cli/
- Tauri configuration overlays and app-data directory override: https://v2.tauri.app/develop/configuration-files/ and https://v2.tauri.app/reference/config/
