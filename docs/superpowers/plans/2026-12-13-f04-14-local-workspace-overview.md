# F04-14 Local Workspace Overview Implementation Plan

> **For agentic workers:** Implement inline from this plan, one task at a time; review the completed task before starting another feature. Each task uses TDD where it changes behavior.

**Goal:** Replace the Dashboard placeholder with a clear local overview that shows the selected workspace, actual active profile count, recent persisted activity, and navigation to working areas.

**Architecture:** A focused React page reads only existing selected-workspace, profile-list, and activity-list Tauri commands. It adds no service, migration, or external capability; the route registry points Dashboard to F04-14 while F04-12 remains deferred analytics.

**Tech Stack:** Tauri v2, React 19, TypeScript, Tailwind CSS v4, Vitest, Testing Library.

## Global Constraints

- Keep the native target explicit: macOS 27.2 arm64 is the verified P00 host; this UI change makes no new OS-support claim.
- Reuse pinned dependencies; do not add packages.
- Keep workspace data local and bound to the selected workspace.
- Never fabricate profile, activity, provider, platform, or analytics state.
- Do not perform external writes, social reads, AI calls, scheduling, or browser actions from dashboard rendering or navigation.
- Keep F04-12 blocked until F04-09 is DONE; update the generated roadmap from feature frontmatter.

---

### Task 1: Specify dashboard behavior with failing tests

**Files:**
- Create: `src/features/dashboard/DashboardPage.test.tsx`
- Test: invoke call scope, status/error rendering, accessible links, activity field allowlist.

**Interfaces:**
- Consumes: existing Tauri commands `get_selected_workspace`, `list_profiles`, and `list_activity_events`.
- Produces: assertions that the workspace query uses `archived: false`, the event query uses selected `workspaceId` and `limit: 5`, and the UI exposes no sample counts.

- [x] Add tests for the loaded view, no workspace, empty local data, error, and quick links.
- [x] Run `npm test -- --run src/features/dashboard/DashboardPage.test.tsx --reporter=dot`; confirm the expected missing-module failure before implementation.

### Task 2: Implement the overview and connect the route

**Files:**
- Create: `src/features/dashboard/DashboardPage.tsx`
- Modify: `src/App.tsx`
- Modify: `src/routes/registry.ts`
- Modify: `src/App.test.tsx`

**Interfaces:**
- Consumes: `WorkspaceSummary`, `ProfileSummary`, and the redacted activity event response shapes already used by existing pages.
- Produces: a route-linked, read-only page with bounded calls, explicit loading/empty/unavailable states, profile/Activity navigation and no external operation.

- [x] Render labels and values only after their backing query succeeds; do not show batch names, page content, URLs, screenshots, or credentials.
- [x] Verify the new focused tests go green, then verify the Dashboard route integration (32/32 focused tests).

### Task 3: Record scope and verify delivery

**Files:**
- Modify: `docs/phases/P04/F04-14.md`
- Modify: `docs/MASTER_SCHEMA.md`
- Modify: `docs/DATABASE_SCHEMA.md`
- Modify: `docs/DECISIONS.md`
- Modify: generated `docs/ROADMAP.md`

**Interfaces:**
- The dashboard reads existing stores and does not change the database schema.
- F04-12 remains blocked; F04-14 depends only on DONE workspace, profile and activity features.

- [x] Run frontend tests, `npm run typecheck`, `npm run build`, `python3 scripts/track.py --check`, and `git diff --check`.
- [x] Inspect the rendered screen with computer use and record only observed behavior.
- [x] Request an independent code review, resolve findings, and rerun affected checks.
- [x] Mark F04-14 DONE only when every required check has evidence; otherwise leave it IN_PROGRESS and record every failed command/result/root cause/remediation/retest here.
