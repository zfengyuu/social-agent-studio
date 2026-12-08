# F00-02 Design Tokens and Primitives Implementation Plan

> For autonomous workers: Inline execution is authorized. Keep F00-02 on its own feature branch and review the full diff before starting another feature.

**Goal:** Establish a reusable, accessible Tailwind v4 and shadcn/ui visual foundation with persisted light and dark themes.

**Architecture:** Use the official shadcn CLI with the current Base UI based base-nova style to generate local, editable components. Define the app's own semantic CSS variables from docs/DESIGN_SYSTEM.md; keep all F00-02 interactions local and present an explicitly labeled component preview without product or social actions.

**Tech Stack:** Tailwind CSS/@tailwindcss-vite 4.3.5, shadcn CLI 4.24.1, Base UI 1.9.0, Lucide React 1.89.0, class-variance-authority 0.7.1, clsx 2.1.1, tailwind-merge 3.7.3, tw-animate-css 1.4.0, Sonner 2.0.8, local React theme context and localStorage, React 19.3.1, Vitest 5.1.2, macOS 27.2 arm64 for native app build verification.

## Global Constraints

- docs/phases/P00/F00-02.md is the source of truth; F00-01 must remain DONE.
- Use semantic tokens and the approved neutral palette: background #FAFAFA, foreground #18181B, border #E4E4E7, primary #2563EB.
- Do not add social actions, business state, database storage, network writes, credentials, or fake metrics.
- Generated component sources remain local project code; do not add third-party branding or proprietary demo code.
- Keep text contrast at or above WCAG AA 4.5:1 and provide visible focus indicators.
- Use exact dependency versions and commit package-lock.json; verify the Tauri app only on the available macOS 27.2 arm64 host.

---

### Task 1: Prove the F00-02 contract with tests first

**Files:**
- Create: src/design-tokens.test.ts
- Modify: src/App.test.tsx

**Interfaces:**
- Theme preference is light or dark and persists under social-agent-studio-theme.
- Theme application sets document.documentElement.dataset.theme to light or dark.
- Token tests parse src/App.css, verify required semantic tokens in both themes, and calculate contrast ratios.

- [x] Write red tests expecting the preview/sidebar/theme control, persistent theme, dialog focus return, toast and semantic text contrast.
- [x] Run npm test -- --reporter=verbose; the current shell fails on the missing preview/sidebar/theme/dialog/toast, and current CSS lacks the required semantic tokens.
- [x] Re-run after implementation: 7 tests pass, including both contrast themes, theme persistence and invalid-value fallback, dialog focus return, and local toast.

### Task 2: Pin and configure the UI foundation

**Files:**
- Modify: package.json, package-lock.json, vite.config.ts, vitest.config.ts, tsconfig.json, tsconfig.node.json
- Create: components.json, src/lib/utils.ts
- Modify: src/App.css
- Create: generated src/components/ui support components and src/hooks/use-mobile.ts

**Interfaces:**
- Vite's Tailwind plugin compiles the semantic tokens and utility classes.
- cn(...inputs) combines conditional classes and merges Tailwind conflicts.
- shadcn uses aliases @/components, @/components/ui, and @/lib/utils with base-nova and Lucide.

- [x] Install exact versions from this plan and generate the package lockfile; remove the generated next-themes dependency after the strict Tauri CSP test exposed its inline script.
- [x] Configure the @ alias consistently in Vite, Vitest and both TypeScript configs.
- [x] Add official shadcn base-nova CLI configuration and the cn class helper.
- [x] Define complete light/dark semantic tokens in src/App.css and import Tailwind v4 plus tw-animate-css.
- [x] Run npm run typecheck and npm run build.

TypeScript 7.0.2 rejects baseUrl; paths entries resolve from their tsconfig files, so no baseUrl is set.

### Task 3: Add tested primitives and the local preview

**Files:**
- Create: generated src/components/ui/sidebar.tsx, button.tsx, dialog.tsx, sheet.tsx, table.tsx, badge.tsx, empty.tsx, spinner.tsx, alert.tsx, sonner.tsx, input.tsx, separator.tsx, skeleton.tsx, and tooltip.tsx; src/hooks/use-mobile.ts
- Create: src/components/theme-provider.tsx, src/components/theme-toggle.tsx
- Modify: src/App.tsx, src/App.test.tsx, src/design-tokens.test.ts, src/main.tsx

**Interfaces:**
- ThemeProvider owns persisted light/dark state; ThemeToggle exposes a labeled native button.
- App shows an in-page component catalog with working local dialog, sheet and toast interactions; navigation links target visible sections in the same preview.
- Empty, loading and error states are descriptive and never claim external work occurred.

- [x] Run a shadcn CLI dry run, pin its dependencies, and generate the specified components plus their sidebar support components.
- [x] Inspect generated imports, remove cookie persistence from the sidebar template, and retain exact locked dependencies.
- [x] Implement the theme provider/toggle so invalid saved values fall back to light and every change updates storage and the root data-theme attribute.
- [x] Build the preview using semantic component variants; label sample rows as component descriptions, not user data.
- [x] Use Base UI dialog and sheet behavior for focus handling and Escape dismissal; test dialog focus restoration.
- [x] Run the tests from Task 1 and confirm they pass.

### Task 4: Verify contrast, renderer appearance, and review gate

**Files:**
- Modify: docs/phases/P00/F00-02.md, docs/DESIGN_SYSTEM.md, docs/DECISIONS.md, docs/ROADMAP.md, this plan.

**Interfaces:**
- Feature evidence records commands and the macOS host; no release OS claim is added.
- python3 scripts/track.py regenerates the roadmap from feature frontmatter.

- [x] Run `npm ci`, `npm test -- --reporter=dot` (8/8), `npm run typecheck`, `npm run build`, `npm audit --audit-level=moderate` (0 vulnerabilities), and `python3 scripts/track.py --check` (120 features consistent).
- [x] Build the macOS `.app` on macOS 27.2 arm64 (4.03 MiB). A packaged launch and `tauri dev` each yielded a process with zero visible windows in this session; review light/dark renderer screenshots and keyboard interactions through the local Vite preview, without staging screenshots.
- [x] Review changed source, generated components and locked dependency changes; verify the ignore rules and scan staged paths for credentials and local state.
- [x] Mark F00-02 DONE after acceptance and diff review; commit/push this feature branch and prepare its PR.
- [x] Complete implementation review before opening the next feature.

## Plan self-review

- Spec coverage: sidebar, button, dialog, table, sheet, toast, status and empty/loading/error states appear in Task 3; keyboard/focus, contrast, persisted themes and renderer screenshot review appear in Tasks 1 and 4.
- Placeholder scan: no unresolved implementation placeholders; all dependency versions and planned paths are specified.
- Type consistency: the local ThemeProvider and ThemeToggle share the light/dark preference; Tailwind's dark utility variant follows the persisted data-theme attribute; token tests read the same App.css stylesheet that Tailwind compiles.
