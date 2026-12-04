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
| "What have I not touched in weeks?" | Sort by last accessed, oldest first. |
| "I don't want to think about it." | Turn on auto-sleep. |

## A five-minute cleanup

1. Open the dashboard with `Alt+Shift+D`.
2. Press **Close duplicates**. This is usually the easiest win.
3. Sort by **Last accessed** and switch the direction to **Oldest**.
4. Select the stale tabs. **Sleep** the ones you might need and **Close** the ones you won't.
5. Press **Group by: Website** on what's left.
6. Turn on **Auto-sleep** so the pile stays cheap from now on.

## Install

Tab Haven is not on the Chrome Web Store. Load it from source:

1. Clone the repository: `git clone https://github.com/nyimbi/tab-haven.git`
2. Open `chrome://extensions`.
3. Turn on **Developer mode**.
4. Press **Load unpacked** and select the `tab-haven` folder.

There is no build step. "Last accessed" needs Chrome 121 or later.

## Features

### Dashboard

A full-page table of every tab in every window, with the website, window number, last access, first time seen and status (active, pinned, audible, sleeping, grouped, duplicate).

- **Search** filters as you type. Press `/` to focus it and `Esc` to clear it.
- **Sort** by last accessed, first seen, website, title, window, status or duplicate count.
- **Filter** to duplicates, sleeping, audible, pinned, grouped or plain tabs.
- **Select** rows, then sleep, close or ungroup them together. Closing more than one asks first.

### Popup

`Alt+Shift+T` opens a small search box over your 60 most recently used matches. It can also sleep the inactive tabs in the current window, group by domain and close duplicates.

### Sleeping tabs

Sleep uses Chrome's tab discarding. The tab keeps its place, title and icon. It reloads when you click it, so anything typed into a form and not submitted may be lost.

**Auto-sleep** discards tabs you haven't used for a set number of minutes (60 by default). It skips active, pinned, audible and loading tabs, and Chrome's internal pages.

### Duplicates

Two tabs are duplicates when their URLs match after cleanup: tracking parameters (`utm_*`, `fbclid`, `gclid` and similar) are removed, `www.` and parameter order are ignored, and so is the `#fragment`.

When closing them you choose which copy survives: the most recent, the oldest, or the pinned or active one. Active and pinned tabs are never closed. If you have tabs selected, only those are considered.

### Duplicate whitelist

Some sites are meant to be open twice, or use the `#fragment` to tell pages apart. Add a domain under **Duplicate whitelist**, or select some tabs and press **Add domains of selected tabs**. Tabs on that domain and its subdomains are then never counted or closed as duplicates.

### Groups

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

### Memory column (optional)

This is off by default, and the shipped manifest doesn't request the `debugger` permission. Chrome doesn't allow that permission to be requested at runtime, so opting in takes two steps:

1. Run `npm run memory:on`, then reload the extension in `chrome://extensions`.
2. In the dashboard, open **Memory** and tick **Show JS heap column**.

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
| `/` and `Esc` | Focus and clear the dashboard search |

Change the first three at `chrome://extensions/shortcuts`.

## Permissions and privacy

| Permission | Why |
|------------|-----|
| `tabs` | Read titles and URLs, focus, close and sleep tabs |
| `tabGroups` | Create and name groups |
| `storage` | Save settings, rules, whitelist and first-seen times on your machine |
| `alarms` | Run auto-sleep once a minute |
| `debugger` | Only after you opt in to the memory column |

There are no host permissions, content scripts, analytics or servers, and the extension doesn't send your tab list anywhere. The dashboard does load its fonts from Google Fonts, and showing a tab's favicon fetches it from the address Chrome reports.

## Limits

- **Closing is closing.** Tab Haven keeps no archive. If you might need a tab, sleep it.
- **No CPU or total memory figures.** Chrome's tab APIs don't expose them.
- **First seen is approximate.** It starts when the extension first sees a tab. Chrome assigns new tab IDs after a restart, so the value is then re-estimated from last access.

## Development

```sh
npm test               # or: node tests/run.js
```

The tests cover URL cleanup, duplicate detection, the whitelist, rule matching, sorting, grouping keys, formatting and the permission toggle. They fail if `manifest.json` still has `debugger` in it, so run `npm run memory:off` before committing.

| File | Contents |
|------|----------|
| `shared.js` | Pure logic used by every surface and by the tests |
| `background.js` | Service worker: tab actions, auto-sleep, rules, memory readings |
| `dashboard.*` | Full-page table |
| `popup.*` | Toolbar popup |
| `tools/memory-permission.js` | Adds or removes the `debugger` permission |
| `docs/research/`, `sources/` | Decisions and archived references |

## License

[MIT](LICENSE). The archived third-party files in `sources/` keep their own licenses, listed in `sources/INDEX.md`.
