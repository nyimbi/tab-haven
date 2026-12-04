# Archive, search and the opt-in features

Sources are quoted in `sources/chrome-extension-apis-excerpts.md`.

## Decisions

- Archive, notes, snoozed tabs, snapshots, page text and tab ages live in IndexedDB, shared by the service worker and extension pages. `unlimitedStorage` keeps them from being evicted.
- History, bookmarks, scripting and web host access are optional permissions, requested from a button.
- The "already open" nudge is a toolbar badge plus a banner. It needs no content script and no notification permission.
- Link checks run from the library page with cookies omitted, skip private addresses and never delete anything by themselves.

- Bookmarks are a one-way, opt-in mirror of the archive. The organizer journals each step before making it, so an interrupted run can be undone.

- Topic grouping uses `LanguageModel` from the dashboard page, previews first, and by default only touches ungrouped tabs.

## Rejected

- Bookmarks as the only store: they hold no note, tab group, last-used date or batch for undo.
- Two-way bookmark sync: edits on either side would need conflict rules for little gain.

- `chrome.storage.local` for the archive: every read loads the whole list.
- A model shipped or downloaded by the extension, for topic grouping: size, build step and memory. Chrome's built-in `LanguageModel` ships nothing.
