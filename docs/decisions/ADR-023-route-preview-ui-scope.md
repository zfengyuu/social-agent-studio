# ADR-023: Complete planned route UI with clearly bounded previews

- Status: Accepted
- Date: 2026-12-13
- Decision owner: Product owner (requested complete UI and consolidate missing functions)

## Context

Ten registered navigation routes still rendered one generic placeholder. The user asked to finish the visible UI across the app and record functions that do not work in one Markdown file. Their owning features are blocked or deferred by dependencies recorded in the feature frontmatter. Several screens describe social writes, agent execution, analytics, and persistent revisions that must not be presented as working before their implementation and acceptance gates pass.

## Decision

Build a route-specific, responsive preview UI for each of the ten routes and make those previews reachable from the sidebar and route search. A preview may use local-only tabs, filters, and form state. Any fixture content must be labeled as a sample. Each page must clearly say that it is a preview and that its data is not connected or persisted. External writes, AI runs, campaign activation, and other unavailable operations stay disabled or absent.

Record every function awaiting implementation in [`../UI_FUNCTIONALITY_GAPS.md`](../UI_FUNCTIONALITY_GAPS.md). Keep every owning feature's frontmatter status and dependencies unchanged until that feature's full acceptance criteria pass. This ADR resolves the narrower UI-preview scope; it does not unblock or complete any feature.

## Consequences

- The route registry's `implemented` flag means a navigable screen exists; it does not mean the owning feature is functionally complete. Feature status in frontmatter and `docs/ROADMAP.md` remains authoritative for functional delivery.
- Route search may open preview pages and must label them as previews instead of disabling them.
- Preview interactions cannot claim save, send, publish, schedule, analyze, AI execution, or spend outcomes.
- E2E evidence may establish that the preview screens render and their local controls work; it does not establish social-provider or backend functionality.
