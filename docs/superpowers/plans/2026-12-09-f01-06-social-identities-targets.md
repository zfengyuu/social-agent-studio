# F01-06 Social Identities and Targets Implementation Plan

> Executed inline with test-driven development; the feature spec frontmatter and roadmap remain canonical.

**Goal:** Let users associate one social account with multiple personal/Page identities, keep destination URLs separate, and filter profiles by their recorded account platform. Each identity-target link also has a reversible local user-confirmation state.

**Architecture:** Rust/SQLite own workspace scoping, identity/target relationships, URL validation and the local permission state. React extends the Profiles account panel and derives the deferred platform filter from `social_accounts`; no platform column is added to `profiles`. A local readiness guard requires a matching workspace/platform relationship, active profile, F01-05 verified account health and per-link user confirmation. That confirmation is not platform verified and does not approve a specific external action.

**Tech stack:** Existing Tauri 2.13.0, React 19.3.1, TypeScript 7.0.2, SQLx 0.9.1, bundled SQLite; pin the already locked `url` 2.5.9 crate as a direct dependency. No platform SDK or API is introduced.

## Scope decision

- Identities are `personal` or `page` records owned by a social account; one account may own multiple Pages.
- Targets are separate workspace records with a platform, target kind, and canonical HTTPS URL. URLs are parsed locally; never fetched. Credentials are rejected and query/fragment data is stripped before persistence.
- Start each `identity_targets` row with `permissions_json = '{}'` and `verified_at = NULL`. Explicit user confirmation stores state/source and a UTC timestamp; revoke clears both. Fail closed on malformed metadata. Future platform writes must use supported official APIs and separate action-specific approval; this feature performs no social action.
- Identity and target platform must match. All records and commands are selected-workspace scoped; mismatched actors, target links, and workspace IDs are rejected.
- F01-02's deferred platform filter is derived from social accounts on profiles and combines with existing search/folder/tag filters using AND. It is transient and does not add a profile schema field.

## Constraints

- Target OS remains macOS 27.2 arm64; other targets stay unverified.
- No platform login/API, page inspection, cookie/credential use, network fetch, automation, or external write.
- Tauri custom commands stay restricted to the main window. Stored target URLs are untrusted text.
- Feature tests cover identity multiplicity, relationship linking, workspace isolation, URL parsing/canonicalization, platform filtering, confirmation/revocation and action-readiness failures.
- Update feature spec, database schema, ADR, generated roadmap, and log every failed check with cause/fix/retest in the same PR.

## Implementation tasks

### 1. Database and Rust service

- [x] Write red tests for account-to-identity multiplicity, duplicate identities/targets, same-platform mapping, workspace isolation, malformed/credential-bearing URLs, archived profiles, unconfirmed links and unverified accounts.
- [x] Add migration 8 for `social_identities`, `social_targets`, and `identity_targets`; update schema version assertions.
- [x] Pin `url = "=2.5.9"` and validate HTTPS URLs without network access; normalize host/default port, discard query and fragment, and reject user-info credentials.
- [x] Implement workspace-scoped identity/target list/create/remove commands, per-link confirmation/revocation and the local readiness guard.
- [x] Register commands and capability permissions; add stable safe error envelopes and Rust tests.

### 2. React account and platform UX

- [x] Add failing tests for the platform filter, multiple Page identities per account, target URLs listed separately, removal, and safe errors.
- [x] Add identity and target management, confirmation/revocation controls and explicit “not platform verified” wording within each account panel.
- [x] Add a transient platform filter derived from account records; keep name/folder/all-tags/platform matching combined with AND.
- [x] Run focused and full ProfilesPage tests, frontend typecheck and production build.

### 3. Review and acceptance

- [x] Run Rust tests, Clippy, formatting, frontend tests/build, roadmap validation, diff check, and an arm64 macOS app build.
- [x] Inspect generated Tauri permissions, workspace file list and feature diff; record all failed checks and retests.
- [ ] Set F01-06 to REVIEW, regenerate roadmap, commit, push, and open a PR stacked on F01-05.
- [x] Manually review the stacked PR and record its state. PR #15 is open/mergeable; CodeRabbit skipped formal review because the base is non-default, and there are no submitted GitHub reviews. Manual diff review and acceptance checks found no blocker; no automated review or human approval is claimed. F01-06 is DONE, so continue with the next eligible feature.

## Self-review

- The model keeps login account, actor identity, and target URL distinct, supports multiple Pages per account, and blocks an identity from using an unrelated or cross-workspace target.
- The user said to continue after the recommended per-link confirmation option was presented. This is local user-declared state only; no social action or external write is added.
- Platform filtering uses the `social_accounts` relation introduced by F01-05 and preserves F01-02's no-platform-column rule.
