# Design system and navigation
Reference Loha demo layout, not proprietary code or brand. Use shadcn/ui current compatible release, Lucide and Tailwind semantic tokens, light/dark. Desktop sidebar, header, breadcrumbs, list/grid, tabs, detail sheet, dialog, searchable table, calendar, toasts, accessible focus and empty states. Proposed neutral background #FAFAFA, foreground #18181B, border #E4E4E7, primary #2563EB. Verify contrast and typography on target OS. No mocked actions in released modules.

| Route | Screen | Main feature |
|---|---|---|
| / | Dashboard | F04-12 |
| /profiles | Accounts | F01-01 |
| /profiles/:id | Profile details | F01-07 |
| /automation | Catalog and schedules | F02-03 / F02-06 |
| /activity | Runs and logs | F02-07 |
| /inbox | Inbox and CRM | F04-10 / F04-11 |
| /approvals | Approvals | F04-06 |
| /content | Content library | F04-04 / F05-01 |
| /posts | Published posts/calendar | F04-09 |
| /targets | Group/Page registry | F04-01 |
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

Global search: Ctrl/Cmd+K route palette first; FTS data later. Browser view is a separate controlled window or screenshot preview, not a live embedded browser promise. Existing concept PNGs are illustrative; review actual UI against demo when implementing each feature.
