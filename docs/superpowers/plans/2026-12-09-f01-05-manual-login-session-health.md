# F01-05 Manual Login and Session Health Implementation Plan

> This plan is executed inline in the current task using test-driven development.

**Goal:** Let a user record social accounts on a local browser profile, confirm session health after manual sign-in, and prevent future actions while an account needs human review or is expired.

**Architecture:** Rust remains authoritative for selected-workspace checks, account validation, persistence and the action-readiness guard. SQLite stores only the user-entered platform/account reference and manual health timestamps. React reuses F01-03's profile browser controls and clearly labels health as user-confirmed; it does not inspect platform pages.

**Tech Stack:** Existing Tauri 2.13.0, React 19.3.1, TypeScript 7.0.2, SQLx 0.9.1 and bundled SQLite; no new dependency.

## Global Constraints

- Target macOS 27.2 arm64 explicitly; other targets remain unverified.
- Never store or export passwords, raw cookies, 2FA seeds, browser content or screenshots.
- Sign-in and platform verification challenges are completed manually by the user in the existing profile browser.
- “Verified” means user-confirmed after manual sign-in, not platform-certified identity or automated page inspection.
- Only the selected workspace may list or mutate its profiles' account records.
- An action is ready only when the matching account health is `verified`; `expired` and `needs_human` are denied.
- Do not implement platform filtering, identity/target mapping, social actions, or automation; those remain in later features.
- Update feature evidence, ADR, logical schema and generated roadmap in the same PR; record every failed command/test with cause, fix and retest.

---

### Task 1: Account health service and migration

**Files:**
- Create: `src-tauri/migrations/7_create_social_accounts.sql`
- Create: `src-tauri/src/social_accounts.rs`
- Modify: `src-tauri/src/lib.rs`, `src-tauri/src/errors.rs`, `src-tauri/src/database.rs`, `src-tauri/src/diagnostics.rs`, `src-tauri/src/secrets.rs`
- Test: Rust unit tests in `src-tauri/src/social_accounts.rs` and migration assertions in `src-tauri/src/database.rs`

**Interfaces:**
- `list_social_accounts(database) -> Result<Vec<SocialAccount>, SocialAccountError>` returns records in the selected workspace only.
- `create_social_account(database, profile_id, platform, external_id) -> Result<SocialAccount, SocialAccountError>` creates a `needs_human` record for an active selected-workspace profile.
- `set_social_account_health(database, account_id, health) -> Result<SocialAccount, SocialAccountError>` records the user-confirmed state and UTC check time. Setting `verified` sets `verified_at`; `expired` and `needs_human` clear it.
- `remove_social_account(database, account_id) -> Result<(), SocialAccountError>` removes only the selected-workspace account record.
- `assert_action_ready(database, profile_id, account_id) -> Result<(), SocialAccountError>` allows only an account attached to that selected-workspace profile with `verified` health.
- `SocialAccountHealth` serializes as `needs_human`, `verified`, or `expired`. `SocialAccount` exposes `id`, `profile_id`, `platform`, `external_id`, `health`, `verified_at`, and `checked_at`; it contains no credential or cookie field.

- [x] **Step 1: Write behavior tests first.** Cover new-account default health, two distinct account records on one profile, verified timestamp update, expired/needs-human readiness denial, duplicate detection, malformed references, archived-profile rejection and workspace isolation.
- [x] **Step 2: Run focused tests and confirm expected failures.**

```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml social_accounts::tests -- --nocapture
```

Expected: compile/test failure because `social_accounts` and migration 7 do not exist.

- [x] **Step 3: Add migration and minimal service.** Create `social_accounts(id, profile_id, platform, external_id, health, verified_at, checked_at, created_at, updated_at)` with profile cascade, case-insensitive uniqueness on `(profile_id, platform, external_id)`, status and timestamp checks. Normalize platform slugs to lowercase; trim account references and reject empty, over-160-character or control-character values.
- [x] **Step 4: Re-run focused tests and migration tests.**

```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml social_accounts::tests -- --nocapture
cargo test --locked --manifest-path src-tauri/Cargo.toml fresh_database_creates_social_accounts_table -- --nocapture
```

Expected: new-account default, manual health transitions, action guard, duplicates and workspace boundary pass.

- [x] **Step 5: Wire safe Tauri commands.** Register list/create/health/remove commands in `lib.rs`, `build.rs` and the main-window capability; add stable safe error envelopes and update schema-version expectations to 7. Do not expose database paths, raw errors or profile storage keys.
- [x] **Step 6: Run Rust suite, Clippy and formatting.**

```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
```

Expected: all tests pass, Clippy emits no warnings, and formatting is clean.

### Task 2: Manual verification UI

**Files:**
- Create: `src/features/profiles/ProfileSocialAccounts.tsx`
- Modify: `src/features/profiles/ProfilesPage.tsx`, `src/features/profiles/ProfilesPage.test.tsx`, `src/lib/app-errors.ts`
- Test: real rendered component behavior in `src/features/profiles/ProfilesPage.test.tsx`

**Interfaces:**
- `ProfileSocialAccounts` receives the active profile ID/name, the current account records for that profile, and an `onChange` refresh callback.
- UI invokes `create_social_account`, `set_social_account_health`, and `remove_social_account` using profile/account IDs and normalized health values only.
- The profile browser's existing launch/status controls remain the only way to open the local browser used for manual sign-in.

- [x] **Step 1: Add failing component tests.** Assert that users can add two accounts, new accounts show “Needs human”, explicit manual confirmation shows “Verified manually”, expired status is visible and actionable only after a confirm dialog, and archived profiles cannot add or verify accounts.
- [x] **Step 2: Run the focused test and confirm the missing UI behavior fails.**

```bash
npm test -- --reporter=dot src/features/profiles/ProfilesPage.test.tsx
```

Expected: the account panel tests fail because the component and controls are absent.

- [x] **Step 3: Implement the minimal account panel.** Use labeled platform/account reference fields, render escaped user-entered values as text, show a note that sign-in and challenges happen manually in the profile browser, and require an explicit confirmation before marking the selected account verified. Do not read page content or browser cookies.
- [x] **Step 4: Re-run focused frontend tests.**

```bash
npm test -- --reporter=dot src/features/profiles/ProfilesPage.test.tsx
```

Expected: account creation and health controls render the actual account states and all focused tests pass.

- [x] **Step 5: Run full frontend tests, typecheck and production build.**

```bash
npm test -- --reporter=dot
npm run typecheck
npm run build
```

Expected: all frontend suites, typecheck and production build pass.

### Task 3: Documentation and acceptance review

**Files:**
- Modify: `docs/phases/P01/F01-05.md`, `docs/DATABASE_SCHEMA.md`, `docs/DECISIONS.md`, generated `docs/ROADMAP.md`
- Keep: `docs/superpowers/plans/2026-12-09-f01-05-manual-login-session-health.md`

- [x] **Step 1: Run full verification and inspect changed files.**

```bash
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
npm test -- --reporter=dot
npm run typecheck
npm run build
python3 scripts/track.py --check
git diff --check
```

- [x] **Step 2: Record actual outputs, all failed checks with cause/fix/retest, and the absence of social login/API/browser inspection evidence.** See the feature verification log for the failure and retest record.
- [x] **Step 3: Set feature status to `REVIEW`, regenerate the roadmap, review the full diff, commit and push the feature branch.** Implementation commit `1fa14bc` was pushed and PR #14 created against the F01-04 branch; docs/status follow-up `c2fd345` was also pushed.
- [x] **Step 4: Manually review the stacked PR, record review/check status and then mark `DONE` only if acceptance still passes. Do not start another feature before this review.** Reviewed implementation diff at `1fa14bc`; later docs-only commits record completion and F01-06 readiness. GitHub shows CodeRabbit `pass` with review skipped for this base branch and no requested human review. PR #14 is mergeable; F01-05 is DONE and F01-06 is eligible.

## Self-review

- Spec coverage: manual browser login is an existing F01-03 action; account records and health states are persisted and shown; expired/unverified states fail the local action-readiness guard; no credentials or cookies are imported/exported; tests cover two accounts and workspace/identity boundaries.
- Scope boundary: F01-06 owns platform filtering and richer social identities/targets; no automated login, platform page inspection or social operation is included.
- Compatibility: the plan introduces only migration 7 and existing Rust/React/Tauri APIs; no dependency is added.
