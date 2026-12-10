# Social Agent Studio

Local-first desktop social operations workspace. Profile management and browser session lifecycle are implemented; social account connections and social actions are not available yet. Architecture first, feature by feature.

Start with [Master schema](docs/MASTER_SCHEMA.md), [tracking dashboard](docs/ROADMAP.md), [database schema](docs/DATABASE_SCHEMA.md), [UI map](docs/DESIGN_SYSTEM.md), and [agent instructions](AGENTS.md). Original demo observations: [research](docs/research/loha_feature_inventory.md). Historical MVP notes in `docs/research/` predate the Tauri decision and are not authoritative.

## Development environment

F00-01 was built and launched on the available native development host: macOS 27.2, arm64. The F00-09 foundation release gate is limited to this target. Other OS versions and architectures are not yet verified or declared supported; see [the decision log](docs/DECISIONS.md).

The packaged sidecar uses Node.js 26.14.0 and Playwright 1.65.0; the development host accepts Node.js >=26.14.0 <27 and uses npm 11.21.3. Rust 1.95.0 is pinned. macOS desktop development requires Xcode Command Line Tools. Tauri's current [macOS prerequisites](https://v2.tauri.app/start/prerequisites/) document the native requirements.

The repository includes `.nvmrc` for Node version managers. This host already has the pinned Node and npm versions installed.

```sh
npm ci
npm run prepare:sidecar
npm test
npm run test:sidecar
npm run test:chrome
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run typecheck
npm run tauri:dev
```

The app runtime preparation downloads the official Node.js 26.14.0 macOS arm64 runtime after SHA-256 verification and prepares pinned Playwright 1.65.0 resources. It installs the exact Chromium build selected by Playwright under ignored `src-tauri/runtime-generated/browsers/`, then bundles that runtime as a Tauri resource. Profiles with approved extension assignments use this Chromium build; profiles without extensions use user-installed Google Chrome Stable. Neither browser uses the user's default profile. Automated browser tests prepare separate test-only Chromium under ignored `src-tauri/test-generated/`. `npm run test:chrome` smoke-tests installed Chrome against an isolated local page. This runtime setup and native app build are currently supported only on macOS 27.2 arm64. `tauri:dev` and `tauri:build` run app runtime preparation automatically.

Build the frontend with `npm run build`. For the local macOS 27.2 arm64 foundation artifact, run `npm run tauri:build -- --bundles app,dmg --no-sign`; this creates an unsigned `.app` and DMG for local verification only. On macOS 27.2 the bundled Finder layout AppleScript may stall after the `.app` is built. If it does, stop that build, then rerun the generated DMG helper from its bundle directory with `--skip-jenkins`:

```sh
cd src-tauri/target/release/bundle/macos
bash ../dmg/bundle_dmg.sh --volname 'Social Agent Studio' --icon 'Social Agent Studio.app' 180 170 --app-drop-link 480 170 --window-size 660 400 --hide-extension 'Social Agent Studio.app' --volicon ../dmg/icon.icns --skip-jenkins 'Social Agent Studio_0.1.0_aarch64.dmg' 'Social Agent Studio.app'
```

This omits Finder icon positioning and background only. Public macOS distribution requires code signing and notarization. The app currently shows an honest local shell; it has no connected social accounts or social actions.

## Workflow

1. Select the earliest eligible feature from its canonical Markdown frontmatter and review its specification.
2. Implement only that feature on a branch named `feature/<ID>-slug`. Write tests first for behavior changes, then implement and verify.
3. Run `python3 scripts/track.py` to regenerate the roadmap and `python3 scripts/track.py --check` to validate consistency.
4. Review the full diff and acceptance evidence. Commit the feature, tests, evidence, and status together. Mark `DONE` only after acceptance passes; do not present simulated data as real functionality.

First feature: [F00-01](docs/phases/P00/F00-01.md). Local MVP excludes Docker, cloud DB, and commercial billing.
