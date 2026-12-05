# Listing text for Tab Haven

Last updated: 2026-12-05. Copy each field into the developer dashboard.

## Store listing

**Name:** Tab Haven

**Short description** (taken from the manifest): Search, group, sleep, archive and dedupe hundreds of tabs.

**Category:** Productivity

**Language:** English

**Detailed description:**

```text
Tab Haven is for people who collect tabs faster than they close them.

FIND
Search every open tab across all windows, along with your archive and, if you allow it, your history, bookmarks and the text of your pages.

TIDY
Group tabs by website, by your own rules or by hand. Sort inside groups, put groups first or last, and fold or unfold them all at once. Find duplicate pages and close the extras.

LET GO SAFELY
Archive tabs instead of losing them, snooze them until later, put idle ones to sleep, and take snapshots of your windows. A triage mode walks you through the tabs you have ignored longest.

BOOKMARKS TOO
Search, check for dead links, remove duplicates and reorganize years of bookmarks.

TAKE IT WITH YOU
Export lists of links, save any web page as a Markdown file, and back everything up to a file.

HOW TO START
Click the Tab Haven icon and open the dashboard. Many actions are also on the right-click menu of a tab, a page, a link or the toolbar icon. Right-click actions on tabs need Chrome 150 or later.

PRIVACY
No account, no ads, no analytics. What Tab Haven saves stays on your computer. History, bookmarks and website access are asked for only when you use the features that need them.

Support: https://github.com/nyimbi/tab-haven/issues
```

## Graphics

| Asset | Size | File |
|-------|------|------|
| Store icon | 128 x 128 (96 artwork) | `store/icon-128.png`, already inside the zip |
| Screenshot: dashboard | 1280 x 800 | `store/screenshots/1-dashboard.png` |
| Screenshot: acting on a selection | 1280 x 800 | `store/screenshots/2-selection.png` |
| Screenshot: command box, dark | 1280 x 800 | `store/screenshots/3-commands.png` |
| Screenshot: triage | 1280 x 800 | `store/screenshots/4-triage.png` |
| Screenshot: archive, dark | 1280 x 800 | `store/screenshots/5-archive.png` |
| Small promo tile | 440 x 280 | `store/promo-440x280.png` |

The screenshots show invented tabs. Regenerate all artwork with `python3 store/make-assets.py`.

## Privacy tab

**Single purpose:** Helps you manage large numbers of browser tabs: find, organize, set aside and restore them.

**Permission justifications:**

| Permission | Justification |
|------------|---------------|
| `tabs` | Reads tab titles and addresses to list, search, group, sort and deduplicate tabs, and to close, sleep and restore them at the user's request. |
| `tabGroups` | Creates, names, colors, collapses, expands and moves tab groups. |
| `storage` | Saves the user's settings and rules. |
| `unlimitedStorage` | The user's tab archive, snapshots and optional page text can outgrow the default quota. |
| `alarms` | Runs scheduled auto-sleep, auto-archive, snooze wake-ups and snapshots. |
| `sidePanel` | Shows the tab list in the side panel. |
| `contextMenus` | Adds archive, snooze, sort, group and save actions to right-click menus. |
| `activeTab` | Gives access to the page the user acts on when saving it as Markdown or copying a group's links. |
| `scripting` | Reads the page's content to produce a Markdown file or link list, and page text when the user switches on page text search. |
| `history` (optional) | Includes history matches in search, only after the user grants it. |
| `bookmarks` (optional) | Searches, checks, deduplicates, organizes and mirrors bookmarks, only after the user grants it. |
| Host access `http://*/*`, `https://*/*` (optional) | Requested when the user turns on page text search, checks bookmark links or saves several pages at once. The pages and links can be on any site. |

**Remote code:** No, I am not using remote code.

**Data usage:** tick **Web history** (tab addresses and titles, and history and bookmarks if granted) and **Website content** (page text and saved pages). Google requires disclosure even though the data stays on the device. Leave the other categories unticked.

**Certifications:** tick all three (no selling or third-party transfer outside approved uses, no unrelated use, no creditworthiness or lending use).

**Privacy policy URL:** <https://github.com/nyimbi/tab-haven/blob/main/PRIVACY.md>

## Distribution

**Visibility:** Unlisted for the first release.
**Regions:** All. **Price:** Free.

## Test instructions

No account or login is needed. Open several tabs, click the toolbar icon and choose Dashboard. History, bookmarks and website access are requested from the Library's Settings and Bookmarks sections.

## Only the publisher can do these

* Register and pay the one-time fee; turn on 2-step verification.
* Choose the publisher name and contact email, and verify the email if asked.
* Answer any trader declaration shown for your account.
* Upload the zip, review the fields and submit.

## Version history

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.6.0 | 2026-12-05 | First store package; right-click actions on tabs | Draft |

## Review notes

* The zip from `npm run package` has no `debugger` permission and no Update button.
* Google's User Data FAQ asks for strong encryption of user data at rest. Tab Haven relies on the Chrome profile and does not add its own. The policy says so. If a reviewer objects, this is the thing to change.
