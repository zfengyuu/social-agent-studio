# Design system and navigation

Reference the observed Loha demo layout only; do not copy proprietary code or branding. The F00-02 foundation uses Tailwind CSS v4 with its official Vite plugin, locally editable shadcn/ui base-nova components on Base UI, Lucide icons and semantic CSS variables for light and dark themes. The root `data-theme` attribute selects the palette; the local React theme provider persists the choice in `localStorage` under `social-agent-studio-theme`.

F00-10 adds a local Vietnamese/English UI locale switcher using bundled resources. The fresh-install locale is Vietnamese and the English locale is available as a user choice. Persist only this app-wide UI preference in `localStorage` under `social-agent-studio-ui-locale`; it does not follow the selected workspace's default content-language setting and makes no remote requests (ADR-052).

Implemented primitives include sidebar, button, dialog, table, sheet, toast, status badge, alert, empty state, spinner, skeleton, input, separator and tooltip. Focus indicators are visible for keyboard users. The component preview has only local presentation state and makes no social or network writes. Contrast tests cover foreground/background, card foreground/card, muted foreground/muted, primary foreground/primary, destructive/background, sidebar foreground/sidebar and sidebar primary foreground/sidebar primary in both themes at WCAG AA 4.5:1 for text. The strict Tauri `style-src 'self'` policy is preserved: theme and sidebar widths are CSS tokens, with no inline style attributes in project-authored components.

Use the standard shadcn/ui Base Nova neutral theme tokens for light and dark modes, with the default semantic component variants and radius scale. Keep any colors role-based (for example, destructive/error); avoid decorative project-specific accent colors and gradients. The one contrast adjustment, light `muted-foreground`, stays at WCAG AA 4.5:1 against muted surfaces. Desktop navigation includes a compact, collapsible sidebar grouped around work areas, a header with breadcrumbs and route search, list/grid patterns, tabs, detail sheet, dialog, searchable table, calendar, toasts, accessible focus and empty states. App routes share a compact page frame, title hierarchy, and card spacing while keeping each task's controls and safeguards. The local workspace overview uses an action bar, actual stored profile count and recent redacted activity instead of simulated operational status. Preview routes use a compact, persistent disclosure strip so their unavailable data/actions remain clear without displacing the page controls. These are layout patterns only; do not copy third-party branding or artwork. Verify contrast and typography on each supported target OS. No mocked actions in released modules.

The application route registry follows the groups and feature ownership in the table below. Shell links use hash paths such as `/#/profiles` so the embedded Tauri frontend can load its packaged `index.html` on every navigation; the Vite preview also accepts direct paths such as `/profiles/42`. Tauri embeds assets from `frontendDist` and uses `index.html` as its frontend entry point, so the shell does not depend on a server-side history fallback ([configuration](https://v2.tauri.app/reference/config/), [frontend configuration](https://v2.tauri.app/start/frontend/)). The Inbox, Content, Posts, Analysis, Agent, Office, Brain, Products, Skills and Ads destinations have route-specific UI previews. Each preview clearly states that data, persistence and external actions are unavailable. `previewOnly` in the route registry means the screen is navigable; it does not change the owning feature's frontmatter status or acceptance gates. See [ADR-023](decisions/ADR-023-route-preview-ui-scope.md) and the consolidated [UI and functionality gaps](UI_FUNCTIONALITY_GAPS.md).

| Route | Screen | Main feature |
|---|---|---|
| / | Dashboard | F04-12 |
| /profiles | Accounts | F01-01 |
| /profiles/:id | Profile details | F01-07 |
| /automation | Workflow registry, catalog-only drafts, local fixture recordings and one-time scheduler | F02-03 / F02-06 / F02-08 |
| /automation/recorder/:id | Local fixture recorder, redacted step review and deterministic fixture replay | F02-08 |
| /jobs | User-initiated queue for read-only profile jobs | F02-04 |
| /activity | Runs and logs | F02-07 |
| /inbox | Inbox and CRM | F04-10 / F04-11 |
| /approvals | Exact action approvals; approving a record never executes it | F02-05 / F04-06 |
| /content | Content library | F04-04 / F05-01 |
| /posts | Published posts/calendar | F04-09 |
| /targets | Workspace-scoped Facebook Page/group allowlist, manual access review, group membership notes and transient Page post/comment reader | F04-01 / F04-02 |
| /analysis | Sources and analysis | F04-03 |
| /agent | Chat and tools | F03-06 |
| /office | Agent roles | F06-02 |
| /brain | Company knowledge | F03-02 / F06-01 |
| /products | Product knowledge | F03-03 |
| /skills | Skills | F03-08 |
| /ads | Ads drafts/metrics | F05-09 |
| /network | Network settings | F01-08 |
| /extensions | Extensions | F01-09 |
| /integrations | Providers | F03-01 / F05-06 |
| /settings | Settings and backup | F00-05 / F06-03 |
| /diagnostics | Local health and redacted diagnostics | F00-07 |

Global search: Ctrl/Cmd+K opens a local route palette that searches registered navigation routes by label, group, path and feature ID. UI preview destinations are navigable and labeled “Preview”; their screens disclose disconnected functions. FTS and data search remain future work. Browser view is a separate controlled window or screenshot preview, not a live embedded browser promise. The System group includes local Diagnostics with a database health view and a user-initiated, allowlisted report; it omits paths, credentials and workspace content. Existing concept PNGs are illustrative; review actual UI against demo when implementing each feature.

F02-03 Automation searches the local 57-entry reference catalog by title, platform and app-derived category. BLOCKED/DEFERRED status, declared dependencies and safeguard notes remain visible. Entries are catalog-only and cannot run; a local form can save a named workspace draft with the currently empty, strict input schema. F02-03 adds no social action or schedule execution; F02-06 adds its separate one-time local read scheduler.

F02-04 Job queue accepts a profile and 1–20 supported HTTPS page URLs for sequential reads. It requires a profile browser session that the user has already opened in this app with worker control enabled; the queue never opens a browser. The page displays queue state and pause/resume/cancel controls. Returned page text and accessibility snapshots are transient and visibly labeled `Untrusted page content`; clearing or leaving the page discards them. There is no publish/write action, workflow-template execution, or schedule in this screen. The 57 reference templates and their drafts remain catalog-only.

F02-05's `/approvals` screen displays the selected workspace's actor, target URL, allowlisted action, exact typed payload and expiration for each local approval request. Pending requests require an explicit approve or reject action; approvals can be consumed once by trusted future Rust adapters only while the same identity-target link and verified account remain ready. Facebook Page approvals additionally require an exact Page-ID match and the manual Page URL attestation. The UI must state that approval records permission for one exact action scope and does not send anything.

F04-01 `/targets` stores Facebook Pages and groups in the selected workspace. The form accepts Facebook HTTPS URLs but never opens them. Page IDs must match the selected Page identity and the user explicitly confirms the URL-to-ID relationship; the UI states this is not verified by Meta. The screen separately labels identity-target confirmation, manually recorded access/posting state and group membership with their source/timestamp. Group membership starts pending; a manual check must choose joined or not-member, and Save stays disabled without a result. Read/post readiness is a local checklist only; it does not probe Meta and cannot authorize an external write. Keep repeated target controls uniquely named by URL and render saved URLs/notes as text rather than navigable links.

F02-06 adds one-time schedules beside F02-03's catalog/drafts in `/automation`. The scheduler shows the selected workspace timezone, resolved local and UTC time, bounded profile-read URLs, due/dispatch state, allowlisted missed/failed reason and a cancel control while still scheduled. A schedule runs only with the app open and an active worker session and idle queue; it never starts a browser and never performs a social write. Missed work is visible and requires an explicit new schedule or user-run queue action.

F02-08 adds a distinct local recorder-draft section in `/automation`; those drafts are separate from the 57 catalog templates. `/automation/recorder/:id` hosts the single embedded sample fixture, Start/Stop recording, a redacted ordered step review, Save version and Replay fixture controls. The password, one-time-code, email, file, hidden, autocomplete-sensitive and unregistered fields never enter the step list. Replay replaces safe text with a fixed sample and changes only local fixture state. The page has no profile, URL, browser, queue, approval or social-write controls.

F02-07's `/activity` screen lists the selected workspace's redacted queue, run, step and direct user-action history, newest first, with profile/event/outcome filters and a filtered CSV download. Run detail distinguishes success, failure and `unknown_result`, shows durable timestamps/duration and bounded step metadata, and offers an explicit source-page button backed by Rust URL validation. Keep page content, screenshots, credentials, raw source URLs and unrestricted opener access out of this screen.

F03-01's `/integrations` screen shows the configured provider/model, safe connection state, selected workspace and recent token counts/latency. Reuse the existing Keychain-only API-key panel; never render a key or its opaque reference. Before a user-triggered connection test, explain that the fixed small probe sends no workspace content and may incur token charges. Keep loading, missing-key, invalid-key, rate-limit, timeout and provider/network error states visible without raw provider messages. Do not make provider calls during app startup or workspace switching.

F04-02 extends `/targets` only for manually read-ready Pages. The masked access-token field is transient, with a per-session authorization checkbox and explicit read buttons; no request occurs on load. Results are untrusted text held in view memory, with partial-read labels and raw requested fields in disclosure panels. Groups have no reader.
