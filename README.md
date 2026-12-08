# Social Agent Studio
Local-first desktop social operations workspace. Architecture first, feature by feature. **Planning repository only; no app has been built or tested.**

Start with [Master schema](docs/MASTER_SCHEMA.md), [tracking dashboard](docs/ROADMAP.md), [database schema](docs/DATABASE_SCHEMA.md), [UI map](docs/DESIGN_SYSTEM.md), and [agent instructions](AGENTS.md). Original demo observations: [research](docs/research/loha_feature_inventory.md). Historical MVP notes in `docs/research/` predate the Tauri decision and are not authoritative.

## Workflow
1. Select the earliest unblocked feature, review its Markdown and update status to `IN_PROGRESS`.
2. Implement only that feature on a branch `feature/<ID>-slug`. Commit changes, tests, evidence, and status together.
3. Run `python3 scripts/track.py` to regenerate roadmap; `python3 scripts/track.py --check` validates consistency.
4. Mark `DONE` only after its acceptance checks pass; do not mark simulated data as real functionality.

First feature: [F00-01](docs/phases/P00/F00-01.md). All future features remain planned. Local MVP excludes Docker, cloud DB and commercial billing.
