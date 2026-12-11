# F03-01 AI Provider Configuration Implementation Plan

> **For agentic workers:** Follow this plan test-first, record every failed check and retest in `docs/phases/P03/F03-01.md`, and keep API keys, browser profiles, databases and user data out of Git. This feature is being implemented inline under the owner's existing autonomous-work authorization.

**Goal:** Let a user select the built-in OpenAI model, store its API key in macOS Keychain, run an explicit bounded connection test, and inspect safe provider status and token usage.

**Architecture:** Reuse the existing workspace-scoped `secret_ref.ai_provider_api_key` slot. Add one seeded `gpt-5.4-mini` model, workspace-local provider configuration and usage metadata. A typed Rust adapter sends a fixed small probe only on a user-triggered command to a fixed HTTPS Responses endpoint; it has a 30-second total timeout, no redirects, no system/environment proxy, and a 256 KiB response cap. It never returns provider output, secret material, headers or raw provider error bodies to the renderer. `/integrations` presents the model, embeds the existing Keychain controls, warns before a potentially billable test, and shows safe failure/status and token-count history.

**Tech Stack:** Existing Tauri 2.13.0, Rust 1.95.0, SQLx 0.9.1, SQLite, React 19.3.1, TypeScript 7.0.2, Vitest 5.1.2, Vite 8.4.2; add exact `reqwest` 0.13.5 with only `json` and `native-tls-no-alpn` features. The selected native app target is macOS 27.2 arm64, where reqwest uses system TLS. Do not change other version pins.

## Global Constraints

- Native acceptance target remains macOS 27.2 arm64; other targets are not claimed.
- A model test is explicit user action only; no startup/background provider calls. Show the possible token charge before the call.
- Only the fixed HTTPS `https://api.openai.com/v1/responses` endpoint and the curated model catalog are allowed; no custom URL, redirect, system/environment proxy, tools, streaming, arbitrary prompt or user content.
- Reuse ADR-015's Keychain reference. The renderer receives only key status and a one-time password input; trusted Rust alone resolves the key. Never send it to the sidecar or persist it in SQLite.
- Store safe configuration, successful token counts and latency only. Do not persist prompt/output/raw errors/raw headers/provider error bodies.
- Validate the currently selected workspace on every provider command. The provider status returned over IPC is a fixed enum plus bounded numeric usage/latency only.
- Record every failed acceptance or verification command with observed result, root cause, remediation and retest in F03-01. Do not mark DONE while any required check is unresolved.

## File Map

- `src-tauri/migrations/20_create_ai_provider_configuration.sql`: curated model catalog, workspace provider selection, safe latest-test status and bounded usage records.
- `src-tauri/src/ai_provider.rs`: typed provider/model/config/status/usage contracts, validation, fixed OpenAI adapter and mock-server regression tests.
- `src-tauri/src/secrets.rs`: require expected selected workspace when trusted Rust resolves the provider key.
- `src-tauri/src/database.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/errors.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`: migration assertions, narrow provider commands, safe errors and main-window-only command permission.
- `src/features/integrations/IntegrationsPage.tsx` and tests; `src/App.tsx`, `src/routes/registry.ts` and route tests: configure model, reuse Keychain UI, test connection and display usage under `/integrations`.
- `scripts/e2e-integrations.mjs`, `package.json`: local Chromium E2E with strict localhost and mocked IPC allowlists; no provider key or network request is used.
- `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`: exact minimal HTTP dependency.
- `docs/DECISIONS.md`, `docs/MASTER_SCHEMA.md`, `docs/DATABASE_SCHEMA.md`, `docs/DESIGN_SYSTEM.md`, `docs/phases/P03/F03-01.md`, `docs/ROADMAP.md`, `docs/HANDOFF.md`: scope/security/storage/tracker/handoff evidence.

## Tasks

### Task 1: Resolve scope and pin the HTTP client

- [x] Confirm F00-05/F00-06 are DONE; resolve the stale BLOCKED state and record ADR-041.
- [x] Check official OpenAI Responses/auth/model docs and the exact reqwest version/features on 2026-12-12.
- [ ] Pin reqwest 0.13.5 with `default-features = false`, `json`, and `native-tls-no-alpn`; confirm no system-proxy feature is enabled.
- [ ] Run and record the generated roadmap tracker.

### Task 2: Add schema and typed provider storage

**Tests:** `src-tauri/src/ai_provider.rs` and `src-tauri/src/database.rs`.

- [ ] Write failing migration/config/usage tests first: migration 19→20, seed model, workspace-scoped selection, reject unsupported provider/model and stale workspace, usage ordering and bounded fields.
- [ ] Run focused tests and confirm expected failures due to missing migration/provider repository.
- [ ] Add migration 20 and minimal typed repository/commands for catalog, configuration and usage. Preserve ADR-015 secret slot.

### Task 3: Add the fixed OpenAI Responses adapter

**Tests:** Rust provider tests with an injected test-only local TCP endpoint.

- [ ] Write failing tests for fixed probe body/model/caps, bearer auth not returned, no redirects, bounded body, usage parsing, safe 401/403/429/5xx mapping, timeout and transport/malformed/oversized responses.
- [ ] Run focused tests red before implementation; record failures.
- [ ] Resolve the key for the expected selected workspace in Rust; use zeroizing buffers and sensitive Authorization header; disable redirects/proxies/retries; enforce 30-second timeout and 256 KiB body cap.
- [ ] Require successful HTTP status, completed response and usage counts before persisting success. Drop output without exposing or storing it. Persist safe error state without raw response data.

### Task 4: Implement settings UI and local E2E

**Tests:** Vitest route/page tests and Chromium `scripts/e2e-integrations.mjs`.

- [ ] Write failing UI/route tests first for no-workspace, missing key, model selection save, pre-test charge warning, explicit test action, safe failure/success/usage display, workspace change and absence of secret/output rendering.
- [ ] Implement `/integrations`, embed `SecretSettingsPanel`, and add only fixed provider commands.
- [ ] Add local Chromium E2E. Block external origins and restrict mocked Tauri IPC to selected workspace/config/model/key status/test/usage. Assert the key-entry value is cleared and neither key nor model output leaks into UI payloads or E2E artifacts.

### Task 5: Review and acceptance

- [ ] Run focused and full Rust/frontend tests, Clippy `-D warnings`, rustfmt, typecheck, production build, route/capability/tracker checks, local Chromium E2E, `git diff --check`, and unsigned macOS 27.2 arm64 app bundle.
- [ ] Review secret ownership, HTTP egress, workspace scoping, bounded response handling, model catalog and status transitions; fix review findings test-first.
- [ ] Update schema/design/feature/roadmap/handoff; mark DONE only after mock tests/E2E/build/reviews pass. Keep real ping visibly pending until the owner runs it from the app after saving a key; do not claim it passed.
