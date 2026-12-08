# Decision log
| ID | Decision | Status |
|---|---|---|
| ADR-001 | Tauri desktop replaces earlier Electron suggestion | User direction |
| ADR-002 | SQLite local, no cloud backend initially | User direction |
| ADR-003 | Architecture first; one feature at a time | User direction |
| ADR-004 | React/shadcn/ui, SQLx, Node Playwright sidecar | Proposed; validate compatibility in F00 |
| ADR-005 | Private repo, slug social-agent-studio | Proposed |
| ADR-006 | OS target not yet confirmed; do not assume native build available | Open |
| ADR-007 | 57 reference workflows tracked separately; no full parity claim, defer artificial engagement/evasion | Proposed scope |
| ADR-008 | Ads local draft first, explicit spend authorization later | Proposed |
| ADR-009 | F00-01 native development verification uses the available macOS 27.2 arm64 host; release installer OS remains open | Implementation scope; release target open |
| ADR-010 | Pin F00-01 to Node 26.14.0/npm 11.21.3, Rust 1.95.0, Tauri CLI/API and crate 2.13.0, tauri-build 2.8.0, React 19.3.1, TypeScript 7.0.2, and Vite 8.4.2; direct npm and Rust dependencies are locked | Implemented; revalidate on dependency upgrades |
| ADR-011 | F00-02 uses shadcn/ui base-nova on Base UI with Tailwind v4 semantic tokens, Lucide, and a local React theme provider backed by localStorage; avoid next-themes scripts, generated sidebar cookies and inline style attributes under the strict Tauri CSP/local-only preference contract | Implemented; exact UI package versions are pinned |
| ADR-012 | Use hash paths for shell navigation so the Tauri app always loads its embedded `index.html`; also accept direct pathname routes in the Vite development preview | Implemented in F00-03; verified against the official [Tauri configuration](https://v2.tauri.app/reference/config/) and [frontend configuration](https://v2.tauri.app/start/frontend/) docs reviewed 2026-12-09 |


F00-01 version selection was checked against the [Tauri v2 macOS prerequisites](https://v2.tauri.app/start/prerequisites/), [Tauri project creation guide](https://v2.tauri.app/start/create-project/), [Vite requirements](https://vite.dev/guide/), [Node.js release schedule](https://nodejs.org/en/about/previous-releases), and [React 19.3 release](https://react.dev/blog/2026/09/09/react-19-3) on 2026-12-08. Registry and crates.io versions are pinned in the manifests and lockfiles.

F00-02 implementation followed the [Tailwind CSS Vite guide](https://tailwindcss.com/docs/installation/using-vite), [Tailwind dark mode guide](https://tailwindcss.com/docs/dark-mode), [shadcn Vite guide](https://ui.shadcn.com/docs/installation/vite), [shadcn Sidebar component](https://ui.shadcn.com/docs/components/sidebar), [shadcn Dialog component](https://ui.shadcn.com/docs/components/dialog), [shadcn Sheet component](https://ui.shadcn.com/docs/components/sheet), and [Lucide React guide](https://lucide.dev/guide/react/) reviewed on 2026-12-08. The generated `next-themes` provider was removed because it injects an inline script that conflicts with the strict Tauri `script-src 'self'` policy; generated sidebar cookies and inline style attributes were removed to preserve the local preference and strict style policy. Theme and layout sizes use stylesheet tokens. A small local React provider owns the theme and persists it in localStorage. Dependency pins are in `package.json` and `package-lock.json`.
