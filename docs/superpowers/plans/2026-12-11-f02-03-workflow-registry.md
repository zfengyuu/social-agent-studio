# F02-03 Workflow Registry Implementation Plan

> **For agentic workers:** Follow the owner's autonomous task loop and test-first development. Record every failed acceptance or verification check with its command, observed result, root cause, remediation and retest outcome in `docs/phases/P02/F02-03.md`.

**Goal:** Provide a local searchable registry for all 57 documented workflow references, with truthful capability states and schema-validated local drafts.

**Architecture:** Keep each W feature document as the source for ID, title, platform, derived category, status, dependencies and safeguards. Generate a checked-in catalog JSON from those documents; Rust seeds it into SQLite, serves filtered queries and saves workspace-local immutable draft versions. The Automation route displays every entry and may save a named draft, but execution stays disabled because the references are blocked/deferred and no action input schema is established.

**Tech Stack:** Existing Rust 1.95, Tauri 2.13, SQLx 0.9.1/SQLite, serde_json, React/TypeScript, Vitest and the existing shadcn primitives. No new runtime dependency.

## Global Constraints

- Only catalog and local draft writes are in scope; no browser, platform, API, social or scheduling action is executed.
- Keep all 37 BLOCKED and 20 DEFERRED W statuses unchanged; never mark a reference runnable.
- Label the six catalog categories as an app-derived taxonomy, not observed source metadata.
- Use an empty JSON Schema object with `additionalProperties: false` until a template has an approved, evidenced input contract.
- Scope saved drafts to the selected workspace; keep versions immutable and reject invalid inputs before persistence.
- Do not stage user-copy files, credentials, browser profiles, test data or screenshots.
- Native verification target is the existing macOS arm64 Tauri app; report only commands that actually pass.

---

## File Map

- `docs/phases/P05/W001.md` … `W057.md`: explicit platform and derived category metadata used by the generator.
- `scripts/generate_workflow_catalog.py`, `src-tauri/resources/workflow_catalog.json`: deterministic catalog generation from the feature files.
- `src-tauri/migrations/14_create_workflow_registry.sql`: catalog, workspace drafts and immutable versions.
- `src-tauri/src/workflow_registry.rs`: seed, filter/search, schema validation, workspace isolation and draft persistence.
- `src-tauri/src/lib.rs`, `src-tauri/src/errors.rs`, `src-tauri/capabilities/default.json`: Tauri API and error mapping.
- `src/features/automation/AutomationPage.tsx` and `.test.tsx`: searchable/filterable catalog, honest states and draft form.
- `src/App.tsx`: connect `/#/automation` to the feature page.
- `src-tauri/src/database.rs`, `docs/MASTER_SCHEMA.md`, `docs/DATABASE_SCHEMA.md`, `docs/DESIGN_SYSTEM.md`, `docs/DECISIONS.md`: migration/schema and scope decisions.
- `docs/phases/P02/F02-03.md`, this plan, `docs/HANDOFF.md`, generated `docs/ROADMAP.md`: acceptance log and current next task.

## Work Breakdown

1. **Record source metadata and decision.** Add `platform` and `catalog_category` to all 57 W frontmatters; append ADR-033 stating that categories are app-derived and catalog execution remains disabled. Update F02-03 to IN_PROGRESS and remove its stale F02-02 gate.
2. **Build the generator first.** Add deterministic parsing of required frontmatter and H1 titles, reject missing/duplicate IDs, unknown platform/category/status, or non-contiguous W001–W057; write sorted JSON and support `--check`. Add Python unit tests for count, duplicates, bad metadata, and stale generated output; run them before database implementation.
3. **Write database red tests.** Add tests that a fresh DB migrates to v14 and seeds exactly 57 entries with 37 blocked/20 deferred, search/platform/category filters compose, invalid filters are rejected, drafts are workspace-scoped, unknown JSON properties are rejected, and saved versions reject UPDATE/DELETE.
4. **Implement the registry.** Create v14 tables with CHECK/FK/JSON constraints, seed generated records transactionally, expose bounded search/filter commands, and save only validated local draft version 1. Tauri errors must not reveal SQL or user paths.
5. **Write UI red tests.** Test all 57 visible entries, search/platform/category filters, blocked/deferred copy and dependencies, empty-input schema explanation, draft name validation, errors, and absence of any Run/Execute action.
6. **Implement the Automation page.** Replace the placeholder at `/automation`; load real Tauri data, render badges and dependency reasons, search locally through the Rust command, and provide a named-draft form only. Show that saved drafts cannot run yet.
7. **Run the full verification matrix.** Run generator tests/check, Rust tests, frontend tests/typecheck/build, Clippy/rustfmt, tracker, migration/capability checks, `git diff --check`, secret/untracked audit and unsigned macOS arm64 app build. Record each failed check and retest in F02-03.
8. **Review and close.** Request a fresh read-only code/security review; fix and retest findings. Update schemas, decisions, handoff and generated roadmap. Mark DONE only if every F02-03 acceptance check passes, commit the feature, and fast-forward/push verified commits to `main` per owner authorization before starting F02-04.

## Acceptance Checks

- All 57 IDs load from persisted SQLite data and are searchable by title/platform/category.
- Platform and category filters compose with search; malformed, oversized or unsupported filter values return a typed validation error.
- Every card exposes source status, dependencies, and `catalog only` execution state; no card offers execution.
- Draft names are trimmed and bounded, input is validated against the template schema, selected workspace is enforced, and each persisted version is immutable.
- Generator output exactly matches all W files and a clean migration seeds the expected 57 records.
- App tests/build, Rust tests/lints, sidecar suite, tracker, capability audit and unsigned native build pass; reviewer has no unresolved finding.

## Execution / Review

- [x] Catalog source metadata and scope decision complete.
- [x] Generator red-green cycle complete.
- [x] Rust registry red-green cycle complete.
- [x] UI red-green cycle complete (including stale selected-workspace Retry recovery).
- [x] Full verification and native build complete.
- [x] Independent review complete and findings resolved.
- [x] Feature evidence and generated roadmap updated; accepted commit `0548024` synced to `main`.
