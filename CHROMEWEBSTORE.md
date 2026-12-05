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
Group tabs by website, by your own rules or by hand. Sort inside groups, merge groups, put groups first or last, and fold or unfold them all at once. Find duplicate pages and close the extras.

LET GO SAFELY
Archive tabs instead of losing them (Alt+Shift+A archives the tab you are on and moves to the next), snooze them until later, put idle ones to sleep, and take snapshots of your windows. A triage mode walks you through the tabs you have ignored longest.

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

## Releasing updates from the terminal

<!-- The "--" in npm commands is literal. -->
<!-- docs-qa: ignore-file TY003 -->

`npm run store` drives the Web Store API. It cannot create the item: upload the first version in the dashboard and fill in the listing and privacy fields there. The listing text and screenshots are also edited only in the dashboard; the script uploads and submits the package.

### One-time setup

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable the **Chrome Web Store API**.
2. Configure the OAuth consent screen as **External** and set its publishing status to **In production**. Left in **Testing**, the refresh token expires after 7 days.
3. Create an OAuth client of type **Web application** with the redirect URI `https://developers.google.com/oauthplayground`.
4. Open the [OAuth Playground](https://developers.google.com/oauthplayground), choose **Use your own OAuth credentials** in its settings, authorize the scope `https://www.googleapis.com/auth/chromewebstore` with the publisher's Google account, and exchange the code for tokens.
5. Run `npm run store -- init`, then fill in `~/.config/tab-haven/webstore.json`: the publisher ID (dashboard, under Publisher settings), the item ID (the 32 letter extension ID), the client ID, the client secret and the refresh token.
6. Run `npm run store` to check the connection.

Keep that file out of the repository. Each value can instead come from an environment variable of the same name. `CWS_ACCESS_TOKEN` replaces the three OAuth values if you obtain tokens another way.

### Each release

1. Raise `version` in `manifest.json` and `package.json`, add a row to the version history below, and commit.
2. `npm run store -- publish --dry-run` runs the checks and builds the zip without changing anything.
3. `npm run store -- publish` uploads and submits it, after you type `yes`. Add `--staged` to hold it after approval; `npm run store -- submit` then releases it.
4. `npm run store` shows where the review stands. `npm run store -- cancel` withdraws it.

The script refuses to upload with uncommitted changes, failing tests, a version that is not newer than the store's, or a submission already waiting.

## Version history

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.7.0 | 2026-12-05 | First store package; right-click actions on tabs; shortcut to archive and move on; merge tab groups | Draft |

## Review notes

* The zip from `npm run package` has no `debugger` permission and no Update button.
* Google's User Data FAQ asks for strong encryption of user data at rest. Tab Haven relies on the Chrome profile and does not add its own. The policy says so. If a reviewer objects, this is the thing to change.
