# Master schema v1.0 (proposed)

Local-first modular monolith: Tauri v2 shell + React/TypeScript/Vite + shadcn/ui + Tailwind v4; TanStack Router/Query, Zustand only for local UI state, Zod validation. Rust commands/services/repositories own SQLite via SQLx. Node Playwright sidecar uses named persistent browser profiles, not the default Chrome directory. Versioned JSON RPC over stdio, no arbitrary shell execution from renderer. Rust owns job state, approval and audit; AI proposes typed actions, worker executes only approved actions. Provider interfaces separate browser, social APIs, LLM, search and media. SQLite FTS5 local search. OS keychain or Stronghold holds secret values; SQLite holds opaque references only. Secret retrieval stays in trusted Rust services and is never sent to the renderer or sidecar. Tauri commands use stable structured error envelopes; local Diagnostics stays available after database startup failure and exports only allowlisted non-user health fields. No remote crash reporting is enabled. Foundation pins and build target are documented in ADR-009/010; SQLx 0.9.1 is selected for the Rust 1.95.0 host in ADR-013. Remaining runtime dependencies are pinned by the feature that introduces them.

```mermaid
flowchart TD
 UI[React / shadcn UI] --> IPC[Tauri commands and permissions]
 IPC --> CORE[Rust services and SQLite]
 CORE --> JOB[Persistent queue and approval]
 JOB --> WORK[Playwright Node sidecar]
 JOB --> API[Authorized platform API adapters]
 CORE --> AI[LLM / search / knowledge interfaces]
 AI --> JOB
 WORK --> VERIFY[Evidence and reconciliation]
 API --> VERIFY
 VERIFY --> CORE
```

## Invariants
Workspace scoped records; browser profile != social account != actor != target. A user confirmation on an identity-target relationship is local state only: it is not platform verification or approval for a specific external write. Job plans and approved content revisions immutable. Queue has unique idempotency keys and one live lease per profile. State transitions: QUEUED -> RUNNING -> SUCCEEDED / FAILED / WAITING_HUMAN / UNKNOWN_RESULT / CANCELLED. A write that may have been sent is never retried without reconciliation. Publishing has separate PENDING_MODERATION, PLATFORM_SCHEDULED and PUBLISHED_VERIFIED outcomes. Local schedules require a running worker. Model text or website content cannot expand authorization. Only actual metrics or explicitly labeled fixtures.

F02-03 keeps the 57 W references in a workspace-independent local catalog with source-derived platform, status, dependencies and safeguards. The category taxonomy is app-derived and labeled as such. All current templates are `catalog_only`; JSON input schemas reject unknown properties, and named workspace drafts persist immutable versions without queue or execution capability. F02-04 provides a separate user-initiated queue for bounded `profile_read` jobs only. F02-05 adds a one-time, expiring local approval ledger for the exact `publish_post` and `reply_comment` scopes. Approval does not execute either action; no production social-write command or adapter exists. F02-06 schedules one bounded `profile_read` batch at a one-time IANA-local time; it snapshots UTC/timezone and runs only while the app is open with the profile's active worker lease and idle queue. Startup reconciliation gates dispatch and retries after transient errors; overdue or interrupted schedules become visible as missed and are never auto-run after restart. Any later write runner must atomically consume and revalidate exact actor/target/action authorization, current account readiness and approval payload, then reconcile unknown outcomes before retrying.

F02-07 provides a selected-workspace, append-only activity timeline and explicit audit rows for direct queue creation and pause/resume/cancel actions. Run detail uses durable `job_runs`/`step_runs` timestamps and bounded metadata; page content, accessibility snapshots, credentials, screenshots and source URLs are excluded from activity records and CSV. Source opening accepts workspace/job IDs only and revalidates the stored read URL in Rust before invoking the OS opener. Unknown outcomes remain distinct from success and failure; this feature adds no queue execution or social write path.

## Phases
P00 Foundation; P01 profiles; P02 runtime; P03 AI/knowledge; P04 Facebook vertical slice; P05 expansion; P06 advanced. See roadmap and individual specs. P01 profiles are workspace-scoped and may be organized into nested folders with multiple tags; profile name, selected folder (including descendants), and every selected tag combine with AND. Grid/list selection is a device-local preference. Platform filtering belongs to social accounts in F01-06 and must not add a platform field to `profiles` (ADR-021/022). The 57 observed workflows are catalog references, not verified implementations; some are deferred or restricted. Ads is an added module. Source notes: Loha demo 2.1.1, 132 observations; no real social actions tested. Prior Electron recommendation is superseded by Tauri. F00-09 selects macOS 27.2 arm64 for the P00 foundation release gate; all other release targets remain unverified (ADR-009/018).
