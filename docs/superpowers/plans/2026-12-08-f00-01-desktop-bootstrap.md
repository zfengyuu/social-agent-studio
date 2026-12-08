# F00-01 Desktop Bootstrap Implementation Plan

> **For agentic workers:** Inline execution is authorized by the project owner. Keep this feature isolated on its own branch and stop at the documented review gate before starting another feature.

**Goal:** Build a runnable Tauri v2 desktop shell using React, TypeScript, and Vite, with pinned dependencies and reproducible native development commands.

**Architecture:** Use the official Tauri v2 React/TypeScript template, keep the renderer as a small UI shell, and keep Rust limited to the Tauri application entry point. Use package and Rust lockfiles to capture exact dependency resolution. The current development target is the existing macOS arm64 host; the release installer OS remains an owner decision.

**Tech Stack:** Tauri v2, React, TypeScript, Vite, Rust stable, npm, Vitest, macOS 27.2 arm64 for local native verification.

## Global Constraints

- Tauri v2, React, TypeScript, and Vite are required by F00-01.
- Pin compatible direct dependency versions and commit lockfiles.
- Keep browser profiles, tokens, cookies, user content, screenshots, and databases out of Git.
- Do not add business behavior, social actions, credentials, or fake metrics in this bootstrap.
- Do not claim native launch/build without recorded command output on the explicit development OS.

---

### Task 1: Record scope and safe repository defaults

**Files:**
- Create: `AUTONOMOUS_DEVELOPMENT.md`
- Create: `.gitignore`
- Modify: `docs/DECISIONS.md`
- Modify: `docs/phases/P00/F00-01.md`
- Regenerate: `docs/ROADMAP.md`

**Interfaces:**
- Records the autonomous development workflow and the host/release OS distinction for subsequent tasks.

- [x] Mark F00-01 `IN_PROGRESS` with the current date.
- [x] Record exact development host OS without deciding release OS.
- [x] Verify `python3 scripts/track.py --check`.

### Task 2: Scaffold and pin the Tauri project

**Files:**
- Create: `package.json`, `package-lock.json`, `index.html`, `src/`, `vite.config.ts`, TypeScript config files.
- Create: `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, Rust entry point and capability configuration.
- Create: `.nvmrc`, `rust-toolchain.toml`.

**Interfaces:**
- npm scripts expose `dev`, `typecheck`, `test`, `build`, `tauri:dev`, and `tauri:build`.
- Tauri serves the Vite application in development and bundles the built frontend for native packaging.

- [x] Scaffold from the official React/TypeScript Tauri v2 template.
- [x] Pin versions using verified official documentation and package metadata.
- [x] Install dependencies and generate committed lockfiles.

### Task 3: Test and implement the first real shell

**Files:**
- Create: `src/App.test.tsx`, `src/test/setup.ts`, `vitest.config.ts`.
- Modify: `src/App.tsx`, `src/App.css`, `src/main.tsx`.

**Interfaces:**
- `App` renders the Social Agent Studio identity and an honest first-launch state; it exposes no unimplemented social actions.

- [x] Add a focused render test and confirm it fails before implementation.
- [x] Implement the minimal shell and accessible document metadata.
- [x] Run the focused test and typecheck.

### Task 4: Native verification, review, and tracker evidence

**Files:**
- Modify: `README.md`, `docs/phases/P00/F00-01.md`, `docs/DECISIONS.md`.
- Regenerate: `docs/ROADMAP.md`.

- [x] Run a clean dependency install, tests, typecheck, and native build on macOS arm64.
- [x] Launch the native window and record verified evidence.
- [x] Review staged files for secrets and local state; inspect the complete diff.
- [x] Mark `DONE` after the acceptance evidence passed and regenerate roadmap.
- [x] Commit and push the feature branch; self-review the full diff before starting F00-02.
