# Tab Haven

MV3 Chrome extension for managing lots of tabs.

## What it does

- **Search/find**: instant filter over title + URL + domain.
- **Group**: group selected (or all) tabs by website, type, age bucket, or name prefix. Uses native Chrome tab groups.
- **Sort**: last accessed, first seen (age), website, title, window, status, duplicate count.
- **Sleep**: discard tabs to free memory (tabs stay in the strip). Optional auto-sleep for inactive tabs after N minutes.
- **Duplicates**: detect by canonical URL (tracking params stripped, hash ignored by default). Close duplicates while keeping the most recent / oldest / pinned-active tab.
- **Types/badges**: active, pinned, audible, sleeping/discarded, grouped, duplicate.

## Surfaces

- **Dashboard** (`options_ui`, opens in a tab): full table for hundreds of tabs, multi-select, bulk actions.
- **Popup**: quick search/jump, sleep active tab, group by domain, close duplicates.

## Load locally

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. **Load unpacked** → select this folder (`tooling/tab_haven`)

## Notes / limits

- **CPU / memory / per-tab size are not exposed** by Chrome's extension APIs (the old `chrome.processes` API is not broadly available). Tab Haven shows the signals Chrome does expose: last accessed, first seen, discarded/sleeping, audible, pinned, grouped, duplicate.
- **Age**: "Last accessed" comes from `tab.lastAccessed` (Chrome 121+). "First seen" is recorded by the extension from the time it is installed/running; tabs that existed before install get their first-seen approximated from last-accessed on first observation.
- Auto-sleep never discards the active, pinned, audible, loading, or `chrome://` tabs.
- No host permissions, no content scripts, no network access. Permissions: `tabs`, `tabGroups`, `storage`, `alarms`.

## Tests

```sh
node tests/run.js
```

Covers the pure logic in `shared.js` (URL canonicalization, duplicate detection, sorting, grouping keys, age formatting).
