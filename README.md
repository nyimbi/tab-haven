# Tab Haven

A Chrome extension for people who keep every tab open.

## The problem

Over a couple of weeks I collect dozens, sometimes hundreds, of tabs. I'm too lazy to close them because I might need them. Bookmarks don't help: I never look at mine, and some of them are a dozen years old.

So the tab strip becomes the to-read list, the to-do list and the memory of what I was doing. That works badly:

- Tabs shrink to favicons, and finding one means clicking through them.
- The same page gets opened again and again because the first copy is lost.
- Chrome keeps using memory for pages I haven't looked at in days.
- Closing tabs means deciding about each one, so I don't.

## The approach

Tab Haven doesn't ask you to tidy up or file anything. It makes a large pile of tabs searchable, sortable and cheap to keep.

| If you think... | Do this |
|-----------------|---------|
| "I know I have it open somewhere." | Search by title, URL or website and click the result to jump there. |
| "I might need it, so I can't close it." | Put it to sleep. It stays in the tab strip, Chrome frees its memory, and it reloads when you return. |
| "I'm sure I opened this five times." | Close duplicates, keeping one copy of each. |
| "These all belong together." | Group by website, type, age or title, or save a rule that does it for you. |
| "What have I not touched in weeks?" | Triage the ten stalest tabs, or sort by last accessed. |
| "I want it gone but not lost." | Archive it, or snooze it until later. |
| "I don't want to think about it." | Turn on auto-sleep and auto-archive. |

## A five-minute cleanup

1. Open the dashboard with `Alt+Shift+D`.
2. Press **Close duplicates**. This is usually the easiest win.
3. Sort by **Last accessed** and switch the direction to **Oldest**.
4. Select the stale tabs. **Archive** the ones you might need and **Close** the ones you won't.
5. Press **Group by: Website** on what's left, then **Sort tabs within groups**.
6. Turn on **Auto-sleep** so the pile stays cheap from now on.

Once that's comfortable, try **Library > Triage** for a few minutes now and then, and preview **auto-archive**.

## Contents

- [Install](#install)
- [Where things are](#where-things-are)
- [Keeping tabs without keeping them open](#keeping-tabs-without-keeping-them-open)
- [Finding things](#finding-things)
- [Grouping and sorting](#grouping-and-sorting)
- [Duplicates](#duplicates)
- [Export and backup](#export-and-backup)
- [Bookmarks](#bookmarks)
- [Memory column (optional)](#memory-column-optional)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Permissions and privacy](#permissions-and-privacy)
- [Limits](#limits)
- [Development](#development)

## Install

Tab Haven is not on the Chrome Web Store. Load it from source:

1. Clone the repository: `git clone https://github.com/nyimbi/tab-haven.git`
2. Open `chrome://extensions`.
3. Turn on **Developer mode**.
4. Press **Load unpacked** and select the `tab-haven` folder.

There is no build step. Chrome 121 or later is required. To update, run `git pull` and press the reload button on Tab Haven's card in `chrome://extensions`.

## Where things are

| Place | Open it with | What's there |
|-------|--------------|--------------|
| **Popup** | `Alt+Shift+T` or the toolbar icon | Search; sleep inactive tabs in this window; group by domain; close duplicates; archive this tab; open the side panel or Library |
| **Dashboard** | `Alt+Shift+D` | A table of every tab, bulk actions, groups, export and settings for rules and duplicates |
| **Side panel** | **Side panel** in the popup | Search, your groups, and a note, archive and snooze box for the current tab |
| **Library** | **Library** in the popup or dashboard | Search, archive, triage, snoozed tabs, snapshots, bookmarks and settings |
| **Address bar** | Type `th`, then a space | Search everything |

### The dashboard table

Each row shows the website, window number, last access, first time seen and status (active, pinned, audible, sleeping, grouped, duplicate).

- **Search** filters as you type. Press `/` to focus it and `Esc` to clear it.
- **Sort** by last accessed, first seen, website, title, window, status or duplicate count. This changes the table only; see [Grouping and sorting](#grouping-and-sorting) to move tabs.
- **Filter** to duplicates, sleeping, audible, pinned, grouped or plain tabs.
- **Select** rows, then archive, snooze, add a note, export, sleep, ungroup or close. Closing more than one asks first.

### Tabs down the side

Tab Haven works with tabs, groups and windows, so it doesn't depend on where Chrome draws the tab strip. With a vertical strip, a sorted group reads top to bottom. The browser tests use the default horizontal layout.

## Keeping tabs without keeping them open

### Sleep

Sleep uses Chrome's tab discarding. The tab keeps its place, title and icon. It reloads when you click it, so anything typed into a form and not submitted may be lost.

**Auto-sleep** discards tabs you haven't used for a set number of minutes (60 by default). It skips active, pinned, audible and loading tabs, and Chrome's internal pages.

### Archive

**Archive** closes a tab and keeps its title, address, tab group, window, dates and note on your machine. Find it under **Library**, where one click reopens it, in its old window if that window still exists. The dashboard and Library offer **Undo** straight after. Only web and file pages can be archived.

**Auto-archive** (off by default, in **Library > Settings**) archives tabs unused for 14 days, or whatever you set. It skips active, pinned and audible tabs, your excluded domains, and the last tab in a window. Press **Preview** before turning it on. The **Archive** page shows what moved this week, with undo.

### Notes and snooze

Add a note from the dashboard or side panel to record why you kept a page. Snoozing closes a tab and reopens it in 3 hours, tomorrow, Monday or in a week. If Chrome is closed then, it returns the next time Chrome runs.

### Triage

**Library > Triage** shows the ten tabs you have left longest, one at a time. `K` keeps (it won't be offered again for a week), `A` archives, `C` closes, `J` jumps to it.

### Snapshots

Tab Haven saves your open windows once a day and before it closes five or more tabs, keeping the last 30. **Reopen** opens a snapshot in new windows and leaves your current tabs alone.

## Finding things

### Search everything

One box searches open tabs, the archive, snoozed tabs and notes. It is in the popup, the side panel and the Library. In the address bar, type `th`, then a space. Press **Include history** or **Include bookmarks** in the Library to add those; Chrome asks for permission.

### Search inside page text

Off by default. When on, Tab Haven saves up to 10,000 characters of each page you load, on your machine, so you can search for words in an article. It needs access to all websites. Mail and Google sign-in pages are excluded to start with; **add your bank, health and work sites**. Turning it off deletes the saved text.

### Already open

When you open a page that is already open elsewhere, the toolbar icon shows `dup` on that tab. The popup and side panel offer to jump to the first copy and close the new one.

## Grouping and sorting

### Group by

**Group by** puts the selected tabs (or all of them) into native Chrome tab groups by website, type, age or the start of the title. A group needs at least two tabs. Pinned tabs are left alone.

### Group rules

Save a pattern once and Tab Haven groups matching tabs for you.

| Match | Example pattern | Catches |
|-------|-----------------|---------|
| Title contains | `invoice` | Any title with "invoice" in it |
| Title regex | `PROJ-\d+` | Ticket numbers |
| URL contains | `/pull/` | Pull requests |
| URL regex | `docs\.(python\|rust-lang)\.org` | Two documentation sites |
| Domain | `github.com` | GitHub and its subdomains |

- Matching ignores case.
- The first matching rule wins. Use the arrow button to reorder.
- If you leave the group name empty, a domain rule names the group after the website. Other rules use the pattern.
- **Apply now** runs all enabled rules on the selected tabs, or on every tab if none are selected.
- A rule marked **Auto** also runs as pages load. It only moves tabs that aren't in a group, so your manual grouping stays put.
- A new group needs two matching tabs in the same window. After that, single matches join it.

### Group by topic

**Group by topic** on the dashboard asks Chrome's built-in model to suggest groups by subject. It takes your selected tabs, or else all tabs that aren't pinned or already grouped. You see the suggestions first, and can ungroup them afterwards. The model runs inside Chrome on your machine, so nothing is shipped with the extension and tab titles aren't sent anywhere. Chrome offers it only on [capable desktop machines](https://developer.chrome.com/docs/ai/prompt-api) (about 22 GB of free disk, and a good GPU or 16 GB of RAM) and downloads it the first time.

### Sort within groups

Press **Sort tabs within groups** on the dashboard, pick one group or all of them, and an order: title, website, recently used, longest unused, newest or oldest. The tabs move in your tab strip while each group stays where it is. **Undo** restores the previous order. The side panel has the same choices on each group.

## Duplicates

Two tabs are duplicates when their URLs match after cleanup: tracking parameters (`utm_*`, `fbclid`, `gclid` and similar) are removed, `www.` and parameter order are ignored, and so is the `#fragment`.

When closing them you choose which copy survives: the most recent, the oldest, or the pinned or active one. Active and pinned tabs are never closed. If you have tabs selected, only those are considered.

### Whitelist

Some sites are meant to be open twice, or use the `#fragment` to tell pages apart. Add a domain under **Duplicate whitelist**, or select some tabs and press **Add domains of selected tabs**. Tabs on that domain and its subdomains are then never counted or closed as duplicates.

## Export and backup

### Export links

Press **Export links** on the dashboard and choose all tabs, the selected ones, the ones shown, or one group. **Copy** puts them on the clipboard; **Download** saves a file. Pick links only (one address per line), Markdown or JSON. The side panel can copy or save each group, and the Library exports the archive.

### Backup

**Settings > Backup** saves your settings, archive, notes and snoozed tabs to a file and imports it again. An import never turns on page text, auto-archive or memory measurement.

## Bookmarks

All of this is under **Library > Bookmarks** and asks for bookmark access first. Export your bookmarks from Chrome's Bookmark manager before your first big change.

### Cleanup

It finds extra copies and bookmarks older than a number of years you choose. **Move selected to archive** removes them from Chrome and keeps them in the archive; **Undo** recreates them in their folders.

**Check listed links** contacts up to 500 listed addresses, without cookies, and shows those that look dead or unreachable. It skips private network addresses by name and address pattern, though a public site could still redirect to one.

### Mirror

Off by default. When on, each archived tab is also copied into a **Tab Haven** folder in your bookmarks, filed by tab group or month. The copies sync wherever your bookmarks sync, to your phone too, and stay if you remove the extension. Restoring or deleting an archived tab removes its copy, unless you've moved the copy out of that folder. Notes, dates and undo details stay in the archive. Turning the mirror off leaves existing copies.

### Organizer

- **Browse** the folder tree, or search it by title, address or folder name.
- **File by group rules** moves matching bookmarks into folders under **Other bookmarks**, named after each rule's group. It uses the rules you saved on the dashboard.
- **Find empty folders** lists folders with no bookmarks anywhere inside.
- **Find duplicate folders** lists folders with the same name side by side and merges them into the fullest one.

Each one shows a list first, and nothing changes until you press **Apply ticked**. **Undo** reverses the last ten changes, newest first. Chrome's own top-level folders, managed folders and the mirror folder are left alone.

## Memory column (optional)

This is off by default, and the shipped manifest doesn't request the `debugger` permission. Chrome doesn't allow that permission to be requested at runtime, so opting in takes two steps:

1. Run `npm run memory:on`, then reload the extension in `chrome://extensions`.
2. In the dashboard, open **Memory (debugger, opt-in)** and tick **Show JS heap column**.

Select tabs and press **Measure selected**. You can then sort by **JS heap**. `npm run memory:off` removes the permission again.

Read the numbers with care:

- They are JavaScript heap, not total tab memory. Images and GPU memory aren't counted.
- Treat tabs from the same website as possibly sharing a figure, and don't add the column up.
- Chrome shows a debugging banner while the extension is attached.
- Sleeping tabs aren't measured. Internal pages, and tabs that already have a debugger attached, may show `n/a`.

The `debugger` permission is powerful: it lets an extension inspect and control pages. Leave it off unless you want this column.

## Keyboard shortcuts

| Keys | Action |
|------|--------|
| `Alt+Shift+T` | Open the popup |
| `Alt+Shift+D` | Open the dashboard |
| `Alt+Shift+S` | Sleep inactive tabs in the current window |
| `th` + space in the address bar | Search everything |
| `K` `A` `C` `J` | Triage choices |
| `/` and `Esc` | Focus and clear the dashboard search |

Change the first three at `chrome://extensions/shortcuts`, where you can also give the Library its own shortcut.

## Permissions and privacy

| Permission | Why |
|------------|-----|
| `tabs` | Read titles and URLs, focus, close, sleep and reopen tabs |
| `tabGroups` | Create and name groups |
| `storage`, `unlimitedStorage` | Keep settings and the archive on your machine |
| `alarms` | Auto-sleep, auto-archive, snooze and snapshots |
| `sidePanel` | Show the side panel |
| `history`, `bookmarks` | Optional: search them, and mirror, clean up and organize bookmarks |
| `scripting` and website access | Optional: page text search. Website access alone is used for link checks |
| `debugger` | Only after you opt in to the memory column |

There are no analytics or servers, and the extension doesn't send your tab list anywhere. It makes network requests only to show favicons from the address Chrome reports, and to check links when you ask.

Everything is stored in your Chrome profile, unencrypted. **Removing the extension deletes the archive**, so export a backup first. Incognito tabs are never archived, snapshotted or indexed.

## Limits

- **Close still means close.** Use **Archive** for anything you might want. Snapshots are a safety net, not a history.
- **The archive doesn't sync.** The bookmark mirror syncs links only; move everything else with a backup file.
- **No CPU or total memory figures.** Chrome's tab APIs don't expose them.
- **Ages are matched by address.** Two tabs on the same page share a first-seen date.
- **Topic grouping depends on your machine.** Where Chrome's built-in model is unavailable, the button says so. It has been tested with a stand-in model only.

## Development

```sh
npm test                 # logic checks
npm run test:browser     # real browser; needs Python playwright and its Chromium
npm run package          # Web Store zip in dist/, without the debugger option
```

The logic checks cover URL cleanup, duplicates, rules, ages, auto-archive choices, search ranking, snooze times, ordering, export and import, bookmarks, packaging and the permission toggle. They fail if `manifest.json` still has `debugger` in it, so run `npm run memory:off` before committing.

The browser test can't accept permission prompts or type in the address bar, and doesn't wait for the hourly or daily timers. Check those by hand.

| File | Contents |
|------|----------|
| `shared.js`, `core.js` | Pure logic used by every surface and by the tests |
| `features.js`, `db.js` | Archive, search, snooze, snapshots and the opt-in features; local database |
| `export-ui.js`, `topics-ui.js`, `sort-ui.js` | Link export, topic grouping and group sorting panels |
| `organizer.js`, `bookmarks-ui.js` | Bookmark mirror, organizer and folder browser |
| `library.*`, `sidepanel.*` | Library page and side panel |
| `background.js` | Service worker: tab actions, auto-sleep, rules, memory readings |
| `dashboard.*` | Full-page table |
| `popup.*` | Toolbar popup |
| `tools/memory-permission.js` | Adds or removes the `debugger` permission |
| `docs/research/`, `sources/` | Decisions and archived references |

## License

[MIT](LICENSE). Quoted third-party material in `sources/` keeps its own license, noted in the excerpt file.
