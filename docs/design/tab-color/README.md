# Color a tab from its right-click menu

## Spec

**Goal.** Right-click a tab, pick a color, and the tab is visibly that color, as a folder is in Finder.

**Substrate.** No Chrome API sets a tab's color. A script injected into an ordinary web page can mark that one tab with a favicon dot or a title emoji: it needs host access, fails on Chrome's own pages, and the title mark is lost on reload. Chrome can also color a tab group, and an untitled group shows as a colored dot and underline. A native menu cannot hold a row of swatches, so each color is its own entry with an emoji swatch. The tab context menu needs Chrome 150 or later.

**Behaviour.** A *color marker* is an untitled group holding exactly one tab.

- Menu: Color > Red, Orange, Yellow, Green, Blue, Purple, Grey, No color.
- A tab that is alone in its group (marker or named) has that group recolored. The name stays.
- Any other tab gets a marker of its own. A tab in a larger group leaves that group.
- Several highlighted tabs each get their own marker.
- Pinned tabs are skipped, because grouping would unpin them.
- No color dissolves a marker. It leaves named and larger groups alone.
- The toolbar icon shows `ok` only if every target could be handled.

Markers are not treated as groups by: Collapse all (it would hide the tab), merging this window's groups, moving groups to the start or end, and group rules or grouping by website run over all tabs.

**Acceptance.** Each bullet above is asserted in `tests/e2e.py` or `tests/core.js`.

**Non-goals.** Coloring the tab's background or favicon; keeping the color through archive, snooze or snapshot restore; a color picker in the dashboard or page menu; rejoining the old group after No color.

### Review log

1. First round: added the named one-tab group case (leaving it would dissolve a group the user named); added the pinned case.
2. Second round: listed the commands that would silently destroy or hide markers; moved restore of colors to non-goals, since an untitled multi-tab group and a marker store the same fields.

## Plan

One tranche.

| File | Change |
|------|--------|
| `core.js` | `markedTabIds(tabs, groups): Set<number>` (pure); menu items `tab-color` and `tab-color:<chrome color or none>` |
| `menus.js` | `colorTabs(tabIds, color)` through `enqueueRuleWork`; `color` case in `runMenu`; skip markers in `setAllGroupsCollapsed(true)` and `mergeHere` |
| `features.js` | `placeGroups` skips markers |
| `background.js` | `applyGroupRules` and `groupTabsByMode` without a tab scope skip markers |
| `tests/core.js`, `tests/e2e.py` | marker detection, menu entries, `check_tab_color` |
| `README.md` | one paragraph and the tab strip table row |

APIs, all already used in this codebase: `chrome.tabs.group` (with `createProperties.windowId`), `chrome.tabs.ungroup`, `chrome.tabGroups.query`, `chrome.tabGroups.update`. No new permission. Rollback: revert the commit; colored tabs remain ordinary Chrome groups.

### Review log

1. First round: `colorTabs` must read each tab again inside the queue, because grouping one target can change another's group size.
2. Second round: `chrome.tabs.group` on a tab inside a larger group moves it out in one call, so no separate `ungroup`; Chrome places the new group beside the old one. The e2e test checks that the rest of the group survives together.
