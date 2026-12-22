# Enhancements: spec and plan

Goal: build ideas 1 to 6 and 8 to 28 from the list of 28. Idea 7 (command palette) is dropped: Chrome already searches tabs by name.

## Behaviour and acceptance

| # | Behaviour | Accepted when |
|---|-----------|---------------|
| 1 | Triage can deal 20; S snoozes to next week | 20 stalest dealt, keys work |
| 2 | Per-window tab budget; badge and popup warn; archive the stalest excess | excess archived, active and pinned kept |
| 3 | Near duplicates by title, or by saved text | same article at two addresses is clustered |
| 4 | Finished tabs: search results, logins, meetings, order receipts | each kind detected, ordinary page is not |
| 5 | "Why is this open?" note in the popup | note follows the tab into archive and snooze |
| 6 | Trails: tabs grouped by the tab that opened them; group or archive a trail | child of a child joins the trail |
| 8 | Shortcut returns to the previous tab, across windows | |
| 9 | Recently closed tabs in search (optional permission) | |
| 10 | Search by meaning: on-device Prompt API adds related words | says so when the model is absent |
| 11 | Timeline: what was open and what was archived on a day | |
| 12 | Projects: save a window's tabs and groups, put away, reopen | groups come back |
| 13 | After three manual groupings of a site, suggest a rule | accepting adds the rule |
| 14 | Group loose tabs by date opened | |
| 15 | Windows view: name windows, move tabs and groups (drag, or a menu) | |
| 16 | Tabs of a long-collapsed group are put to sleep | off by default |
| 17 | Recent bulk actions, each reversible | |
| 18 | Weekly backup file in Downloads | off by default, needs downloads |
| 19 | Sync settings and notes through Chrome sync | off by default |
| 20 | Send tabs to the reading list and close them (optional permission) | |
| 21 | Keep page text when archiving, readable from the archive | off by default, needs website access |
| 22 | Right-click a selection to save a highlight | listed with its address |
| 23 | Save a group as a plain web page of links | titles are escaped |
| 24 | Weekly digest: opened, archived, never looked at | |
| 25 | Memory report: awake and asleep per site, heap where measured | |
| 26 | Welcome page on first install | |
| 27 | Settings for the new features and exclusions in Library > Settings | |
| 28 | Keyboard and screen reader pass; translatable name, description and menus | |

## Limits

- 19: deleting a note does not delete it elsewhere; the archive moves by backup file. Sync needs the same extension ID on both machines, which unpacked copies do not have.
- 25: Chrome does not report what sleeping saved, so no saving is claimed.
- 28: page text is not yet extracted into translation files.
- 15: window names last until Chrome restarts, because window ids do.

Non-goals: servers, accounts, shipped models.

## Plan

Batch A (1-6, 8, 9), B (12-17), C (10, 11, 18-23), D (24-28). Each batch: unit tests for pure logic, one browser check, commit, push.

- `insights.js`: pure functions (near duplicates, finished kind, date bucket, digest, share page), unit tested.
- `habits.js` (worker): batches A and B. `keep.js` (worker): batches C and D.
- `library-more.js`: new Library views, registered in `window.LibraryViews`.
- New IndexedDB stores `projects`, `highlights` (version 2; additive, so older rows are untouched). Rollback is reverting the commit; the extra stores are ignored.
- Security: all new page text goes through `UI.esc`; messages stay behind the existing `sender.id` check; new permissions are optional.

## Review log

1. Spec: cut the command palette; made 16, 18, 19 and 21 off by default; added the limits list.
2. Spec: 10 uses the Prompt API so nothing is shipped; 20 and 9 ask for optional permissions.
3. Plan: badge warning uses the global badge so per-tab "dup" marks still win.
4. Plan: 17 reuses existing undo messages instead of a second undo mechanism; 12 reuses snapshot restore.
