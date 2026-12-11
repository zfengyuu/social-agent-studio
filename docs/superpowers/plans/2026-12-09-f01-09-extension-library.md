# F01-09 Extension Library Implementation Plan

**Goal:** Add a local library of trusted, unpacked Manifest V3 Chromium extensions, let the user inspect permissions and explicitly approve a content hash, assign approved extensions to profiles, and load those assignments only when launching the affected profile.

**Owner decision:** Keep installed Chrome Stable for profiles with no assigned extensions. Profiles with approved extension assignments use the Playwright Chromium build bundled for the pinned Playwright version. This supersedes the no-bundled-browser rule only for extension-enabled profiles. The supported verification target remains macOS 27.2 arm64. F01-09 also consumes F01-08's browser and proxy relay APIs; under ADR-029, implementation is stacked on F01-08 while PR #17 review is open, and F01-09 remains BLOCKED until that dependency gate closes.

**Architecture:** Rust owns native folder selection, manifest validation, safe copying into a private app-data extension store, deterministic SHA-256 identity, workspace-scoped SQLite state, approval, assignment and lease guards. The renderer receives metadata and permission declarations only; it never receives source or managed paths. The sidecar receives only assigned extension hashes and derives directories below a Rust-selected extension root. It validates those hashes and paths, launches Chrome Stable when the list is empty, and uses the bundled Chromium persistent context with fixed extension flags when non-empty. The existing proxy relay parameter and behavior from F01-08 remain intact for either browser engine. Only Manifest V3 unpacked extensions are supported; no store install, updates, automatic approval, platform write or extension-controlled authorization is included.

## Implementation sequence

1. Record the browser decision in ADR-028, record the stacked dependency/review gate in ADR-029, declare F01-03 and F01-08 dependencies, and keep F01-09 BLOCKED until PR #17's owner review is accepted.
2. Pin and configure the Rust native dialog dependency. Implement a Rust-owned folder picker that does not return the selected path to the renderer.
3. Add failing Rust tests for manifest parsing/validation, deterministic hash identity, symlink and traversal rejection, file/count/size bounds, workspace scoping, approval binding, profile lease guards, archived profiles, assigned-extension removal and migration upgrade behavior.
4. Implement migration 11, extension metadata/permission models, safe import and deletion under an app-data-owned content-addressed root, explicit approval, list/remove operations, and replace-all profile assignment. Recheck managed content integrity before each launch.
5. Add failing sidecar tests for strict IPC shape, invalid hash rejection, managed-root containment, symlink rejection, empty-assignment Chrome Stable selection, extension-assignment Chromium selection, fixed allowlist/load flags and cleanup after failed launch.
6. Implement the runtime installer: install only the Playwright-pinned Chromium into `runtime-generated`, verify the executable and marker, bundle it as a Tauri resource, and set `PLAYWRIGHT_BROWSERS_PATH` to that packaged resource for the sidecar. Preserve Chrome Stable for profiles with no extension assignments.
7. Add an isolated real-Chromium fixture smoke test that loads one local MV3 extension without network or social access. Keep its files, browser data and artifacts under ignored test/runtime directories.
8. Add the Extensions route UI: import, inspect declared API/host permissions and content-script matches, explicitly approve, assign/unassign for active profiles, and remove only when no affected profile is leased. Render extension strings as text and never show local paths.
9. Run targeted tests first, then full Rust/frontend/sidecar suites, typecheck, formatting, Clippy, production build, roadmap generation/check, and a macOS arm64 app-only bundle. Inspect the built resource tree and bundle size; no social sign-in/write test is in scope.
10. Independently review the complete diff, fix all findings, record each failed acceptance/verification command with observed result/root cause/remediation/retest in F01-09, update schema/feature/decision/roadmap docs, commit and push this stacked feature branch, and open draft PR #18 against F01-08. Keep F01-09 BLOCKED until F01-08's owner review is accepted; then retarget PR #18 to `develop`, rerun integrated checks, and resume F01-09's own acceptance/review gates before marking DONE.

## Scope and safety invariants

- Treat the selected extension directory and every file/manifest field as untrusted input.
- Accept only a directory containing a valid Manifest V3 `manifest.json`; reject symlinks, non-regular entries, path escapes, malformed manifests and configured resource limits.
- Copy bytes into a private app-data-owned content-addressed directory. Store no source path. Recompute the content hash before launch; changed content requires a new import and explicit approval.
- Show API permissions, host permissions, optional permissions, content-script match patterns and externally-connectable declarations before approval. Approval belongs to the exact immutable content hash and workspace.
- Never load an unapproved extension. A profile's extension assignments and an extension's removal/import state cannot change while the affected profile has an active lease.
- Sidecar IPC accepts only canonical extension hashes; it never accepts arbitrary paths or browser flags from the renderer.
- Extension code can interact with browser sessions and site data according to its granted permissions. Explain this in the approval UI and require the user's explicit approval.
- Browser automation remains limited to the current macOS 27.2 arm64 target. Do not claim other operating-system or architecture verification.

## Verification record

Acceptance evidence is maintained in `docs/phases/P01/F01-09.md`. Latest stacked results after the F01-08 Keychain fix: Rust 118/118; frontend 86/86; sidecar 11/11; migration 10-to-12 proxy-preservation coverage; ambiguous Keychain-write recovery; assignment-cascade and changed-content approval coverage; native isolated MV3 smoke with migrations 1–12; packaged Node/Playwright-core protocol smoke; Clippy, formatting, Vite build and roadmap checks pass. The unsigned macOS arm64 `.app` is 783.13 MiB, including 623 MiB of browser resources. The independent diff review found and resolved the missing F01-08 dependency declaration and the ambiguous Keychain-write cleanup gap. Draft PR #18 is stacked on F01-08; F01-09 stays BLOCKED until PR #17's owner review gate closes. After acceptance, retarget #18 to `develop` and rerun integrated verification before its own review gate.
