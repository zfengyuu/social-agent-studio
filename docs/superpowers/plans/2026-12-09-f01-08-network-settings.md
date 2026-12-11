# F01-08 Network Settings Implementation Plan

**Goal:** Add workspace-scoped HTTP, HTTPS, and SOCKS5 proxy configurations, explicit connection checks, and safe per-profile assignment.

**Architecture:** Rust owns validated configuration, SQLite metadata, Keychain credentials, proxy health checks, and a loopback HTTP relay. The relay authenticates to the configured upstream proxy and requires a random per-launch Basic-auth pair from the trusted Node sidecar; saved upstream usernames/passwords never cross sidecar IPC. Profile assignments are stored separately with workspace-scoped foreign keys and may change only while the profile browser is closed. Browser runtime stores the current proxy configuration ID/revision and replaces a stale context after route edits.

**Tech Stack:** Tauri 2.13.0; Rust 1.95.0; SQLx 0.9.1 and SQLite; existing `keyring` 4.2.0 and `zeroize` 1.9.2; pinned `native-tls` 0.2.18 plus `tokio-native-tls` 0.3.1 for OS-verified asynchronous TLS to HTTPS proxies; pinned `base64` 0.23.1 for HTTP Basic proxy authentication; pinned Tokio 1.54.1, Hyper 1.13.1, hyper-util 0.1.21, and http-body-util 0.1.5 for the local HTTP proxy; test-only `rcgen` 0.14.12 and `tokio-rustls` 0.26.6 for ephemeral localhost TLS fixtures; Node 26.14.0; Playwright 1.65.0; React 19.3.1; Vitest 5.1.2. Development target: macOS 27.2 (26B123), arm64.

## Global Constraints

- Preserve `network_configs.secret_ref`; user-saved upstream credentials stay in macOS Keychain and never enter SQLite, logs, renderer responses, or sidecar IPC. Random local relay credentials are per-launch only and cross private Rust-to-sidecar IPC to configure Playwright.
- Support HTTP and HTTPS CONNECT proxies plus unauthenticated SOCKS5; reject unsupported schemes and malformed hosts/ports.
- Accept proxy credentials only for HTTPS upstreams with certificate and hostname verification. Reject credentials for plaintext HTTP or SOCKS5 because their standard authentication sends credentials without transport encryption.
- The local relay binds to IPv4 loopback, requires its random HTTP Basic credentials, closes pre-auth clients after 8 seconds, and caps active clients at 128. This is an application-level gate and does not provide OS process isolation.
- Do not add proxy rotation, browser fingerprint changes, user-agent spoofing, or restriction evasion.
- Connection tests are explicit user actions, use a fixed documented connectivity target, and return only safe status and elapsed time.
- A profile with a live lease cannot be assigned a different proxy.
- Tests use local TCP fixtures and fake Keychain storage; no real credentials or public proxy are used.

---

## File Map

- `src-tauri/migrations/10_create_network_configs.sql`: configuration and profile assignment tables.
- `src-tauri/migrations/12_create_network_secret_cleanup_queue.sql`: retryable cleanup references for Keychain items.
- `src-tauri/src/network_configs.rs`: selected-workspace CRUD, endpoint validation, Keychain reference coordination, revision-guarded test status, and assignment queries.
- `src-tauri/src/network_proxy.rs`: authenticated IPv4-loopback HTTP relay, HTTP/HTTPS CONNECT or unauthenticated SOCKS5 upstream relay.
- `src-tauri/src/secrets.rs`: trusted Rust-only opaque-reference secret methods reused by network configs.
- `src-tauri/src/browser.rs`: relay lifecycle, ephemeral local relay credentials, and active route identity/revision.
- `src-tauri/src/lib.rs`, `src-tauri/src/errors.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`: commands, safe errors, generated permissions, and launch wiring.
- `sidecar/worker.mjs`, `sidecar/worker.test.mjs`: pass the authenticated local HTTP proxy to Playwright and exercise proxy authentication in real Chromium.
- `src/features/network/NetworkSettingsPage.tsx`, `src/App.tsx`, `src/App.test.tsx`, `src/routes/registry.ts`: user interface and route.
- `src-tauri/src/database.rs`, `docs/DATABASE_SCHEMA.md`, `docs/DECISIONS.md`, `docs/phases/P01/F01-08.md`, `docs/ROADMAP.md`: migration, architecture decision, feature evidence, and generated status.

## Task 1: Resolve Eligibility and Validate Inputs

- [x] Confirm F01-03 and F00-06 are DONE on `develop`; change F01-08 from stale dependency-only BLOCKED to IN_PROGRESS and record the authenticated-proxy secret boundary in ADR-027.
- [x] Add unit tests before implementation for normalized HTTP/HTTPS/SOCKS5 hosts, port range 1–65535, rejection of user-info/path/query/fragment in endpoints, paired credential fields, control characters, and rejection of credentials on HTTP/SOCKS5.
- [x] Run the new tests first and confirm the intended RED result; implement the validator and rerun them successfully.

## Task 2: Add Network Configuration Storage

- [x] Add migration checks for a schema-9 upgrade, workspace assignment isolation, active-lease rejection, and fresh schema constraints.
- [x] Run migration tests before writing migration 10; confirm the current schema has no `network_configs` or assignment relation.
- [x] Add migration 10 with workspace-scoped `network_configs`, opaque nullable `secret_ref`, checked protocol/port/health fields, a monotonic revision, and a `profile_network_assignments` relation with composite workspace foreign keys.
- [x] Add migration 12 with a global cleanup queue that has no workspace/config foreign key; retain references when Keychain deletion is unavailable.
- [x] Implement selected-workspace create/list/update/delete and assign/unassign services. Return no secret reference or credentials from any response.
- [x] Add tests for trimmed names, endpoint normalization, duplicate names, workspace isolation, profile assignment/reassignment, active-lease rejection, deletion cleanup, and no raw credential text in database rows.

## Task 3: Extend the Trusted Secret Vault

- [x] Add fake-backend tests for opaque-reference storage, Rust-only resolution, ambiguous writes/deletes, and response secrecy.
- [x] Run the test first and observe the missing generic Keychain methods fail before implementation.
- [x] Implement UUID-validated opaque-reference write/read/delete methods using the existing Keychain backend and `Zeroizing` buffers; keep them unregistered as Tauri commands.
- [x] In the network service, store username/password as one zeroized Keychain value separated by a NUL byte; validate both fields before storage and rotate through a new reference so failed updates retain the prior working credential.

## Task 4: Implement and Test the Rust Loopback Relay

- [x] Write local-fixture tests for authenticated local HTTP CONNECT and normal HTTP requests, HTTPS CONNECT Basic authentication inside a verified TLS stream, unauthenticated SOCKS5 upstream negotiation, rejected/unauthenticated requests, the 128-client ceiling, rejected upstream CONNECT, relay shutdown, and absence of the canary secret from errors/log records.
- [x] Run these tests first and confirm they fail because no loopback relay exists.
- [x] Implement a loopback-only HTTP proxy requiring a random per-launch Basic-auth pair, bounded to 128 active clients and an 8-second pre-auth window. For HTTP/HTTPS upstream, use standard absolute-form forwarding for ordinary HTTP and CONNECT for HTTPS destinations; HTTPS proxy credentials are added only inside verified TLS. For SOCKS5 upstream, negotiate no-auth and use origin-form requests inside the tunnel. Strip local relay credentials before forwarding.
- [x] Implement the explicit connection check against `example.com:443`; report connected/failed and latency only, and persist the result for the selected workspace. Persist only if the saved config revision is unchanged during the test.
- [x] Verify fixture servers receive the expected authentication but application stdout/stderr and returned safe errors do not contain the credential canary.

## Task 5: Integrate Browser Launch and Proxy Lifecycle

- [x] Add sidecar tests asserting `launch_profile` accepts only the loopback `proxyServer`, requires the ephemeral local relay username/password pair, forwards them to Playwright without exposing saved upstream credentials, and completes an authenticated request in real Chromium against a local proxy fixture.
- [x] Add Rust BrowserRuntime tests for relay retention, launch failure cleanup, close/status cleanup, and loopback binding; sidecar tests cover no-proxy and proxy launch payload validation.
- [x] Run the tests before editing `worker.mjs` and `browser.rs`.
- [x] Resolve the profile's snapshotted workspace assignment and Keychain secret in trusted Rust before launch, claim the profile lease first, start/retain the loopback relay, and pass its URL and ephemeral auth pair only to the trusted sidecar/Playwright. Stop the relay after the browser context closes or app shutdown.
- [x] Compare active browser route ID/revision on relaunch; stop and replace the old session/relay when a proxy edit occurred after lease expiry.
- [x] Wire assignment lookup into `launch_profile_browser`; do not allow network changes while an active profile lease exists.

## Task 6: Add Tauri Commands and Network Settings UI

- [x] Validate create/update request shapes with strict `input` structs; map service failures to stable safe errors and register only the network commands in the main-window capability.
- [x] Implement `/network` with create/edit/delete, HTTP/SOCKS5 settings, optional credential input, per-config test status/latency, and active-profile assignment. Clear credential fields after save; responses show only whether credentials are saved.
- [x] Add frontend tests for empty workspace, listed proxy, credential clearing, failed connection test and active-session assignment rejection.
- [x] Wire route `implemented: true` and grant only the matching custom permissions to `main`.

## Task 7: Final Acceptance and Review

- [x] Run Rust tests, frontend tests, sidecar tests, typecheck/build, Clippy with `-D warnings`, formatting, tracker check, diff whitespace check, and a macOS arm64 app build with the documented unsigned-build flag.
- [x] Review the complete diff for credentials in SQLite/logs/IPC, the same-host relay trust boundary, cross-workspace assignments, and active-session mutations; record every failed check and its retest in `F01-08.md`.
- [x] Update `DATABASE_SCHEMA.md`, ADR-027, the feature evidence, and generated roadmap in this feature branch.
- [x] Commit and push `feature/F01-08-network-settings`; open PR #17 against `develop`.
- [ ] Complete the independent review of the 2026-12-12 security and commit-reconciliation follow-up before beginning the next feature.
- [ ] Wait for owner review before merge or beginning another feature.

## Review Finding Follow-up

- [x] Reproduced a failure where credential rotation committed to SQLite but returned `SecretUnavailable` after Keychain deletion failed.
- [x] Queue cleanup references transactionally for rotation, HTTPS downgrade/clear and configuration deletion; queue a newly written reference after a failed create rollback.
- [x] Retry queued items after mutations and on settings load; return committed mutation state and expose pending cleanup in the UI.
- [x] Retest Rust network-config scenarios (13/13), the Network Settings UI (6/6), and the full Rust/frontend/sidecar/build checks; independent follow-up review found no remaining actionable issue.
- [x] On 2026-12-12, reproduce and fix HTTP forward-proxy interop (ordinary requests now use absolute-form over HTTP/HTTPS proxy connections) and ensure cleanup reconciliation checks current `network_configs.secret_ref` references before deleting Keychain values.
- [x] On ambiguous commit visibility-query errors, enqueue the candidate opaque reference and reconcile only after checking current config references; add coverage for an unavailable visibility result while the reference remains active.
- [x] Hold SQLite's writer lock across each cleanup reference check and resulting queue/Keychain action; verify a second app-instance database mutation cannot erase a requeued cleanup intent.
- [ ] Complete the fresh independent review of these 2026-12-12 fixes before beginning the next feature.
