# F01-04 implementation plan: profile lease and takeover

## Goal

Make each live browser profile session exclusive across app instances and show who owns it. Let the owning app pause worker control, switch to manual control, resume worker control, and stop. Recover abandoned database state after a process exits.

## Decisions

- Follow ADR-023. Ownership is a random local app-instance UUID, rendered only as “This app” or “Another app instance”. Do not store OS usernames, filesystem paths, browser contents, or credentials.
- Store one lease and one browser-session row per profile, both workspace/profile scoped and with cascading profile cleanup.
- The lease service is authoritative for whether a future worker may send input. Only the lease owner in `worker` mode may pass the guard. `paused` and `manual` modes block worker input.
- Renew active leases every 5 seconds; expire after 20 seconds without a heartbeat. Reconcile all expired rows at startup; profile open/status only clean the selected workspace's profile.
- Reject a second app instance while an unexpired lease exists. Manual takeover is the current owner switching from worker to human control; it does not steal another live app instance's Chrome profile directory.
- No new runtime dependency. Native verification target remains macOS 27.2 arm64.

## TDD and implementation sequence

1. Add Rust service tests for concurrent claim rejection, pause/manual worker-input denial, resume, stop, workspace isolation, and expired-owner recovery. Run them first and record expected failures.
2. Add a migration for `profile_leases` and `browser_sessions`, with uniqueness, foreign-key, state and timestamp constraints; make migration version tests derive the final version instead of hard-coding the previous value where appropriate.
3. Implement transactional claim, mode-transition, ownership assertion, heartbeat, stop, status and reconciliation functions. Keep owner identity and profile storage keys inside Rust.
4. Integrate launch/close/status Tauri commands and a managed app-instance identity. Heartbeat active leases in the app runtime. Register only the required commands in the main-window capability manifest.
5. Show busy owner and control mode in Profiles. Add Pause, Take over, Resume and Stop controls with safe error states and tests.
6. Run targeted tests, then all frontend/Rust suites, typecheck/build, formatting, clippy, roadmap and staged-diff checks. Inspect the macOS arm64 app bundle and changed files for secrets or private browser data.
7. Review the complete branch diff, record failures and retests in this feature doc, update schema/decision/roadmap evidence, commit and push. Review the stacked PR before advancing.

## Acceptance evidence

- Two app-instance identities cannot both claim one active profile.
- Lease owner and browser-session owner/state are reconciled on stop, timeout, and database restart.
- A paused/manual/foreign lease blocks worker input; the active owner can resume only its own lease.
- Renderer status includes a safe owner label, never the owner UUID or storage key.
- No social login, social write, or external account operation is performed.
