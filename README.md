# Tab Haven

<img src="icons/128.png" alt="Tab Haven icon: a little house whose floors are coloured tabs" width="96">

*A Chrome extension for people who keep every tab open, and have their reasons.*

## Confessions of a tab keeper

It starts innocently. One tab for the thing I'm doing. Another for the thing that explains the thing. A recipe. A flight. An article that looks important and about forty minutes long.

Two weeks later there are dozens of them, sometimes hundreds, each squeezed down to a sliver wide enough for an icon and a faint sense of guilt.

I could close them. But I might need them, and I am, to be frank, too lazy to go through and decide.

"Use bookmarks," says a reasonable person. I have bookmarks. Some of them are a dozen years old. I never look at them. A bookmark is where a link goes to be forgotten with dignity.

So the tab strip ends up as my to-read list, my to-do list and my memory, a job it was never interviewed for. I click through identical icons hunting for one page. I give up and open it again. Now there are two. Meanwhile Chrome is holding memory for a page I last saw some Tuesday ago.

Tab Haven is my peace treaty with the pile. It won't lecture you or ask you to build a filing system. It helps you **find** things, lets you **keep** them without keeping them open, and tidies up while you pretend not to notice.

| The voice in your head | What to tell it |
|------------------------|-----------------|
| "It's open somewhere, I swear." | [Search for it.](#chapter-3-where-on-earth-is-that-page) |
| "I can't close it. I might need it." | [Put it to sleep, or archive it.](#chapter-2-letting-go-without-letting-go) |
| "Didn't I already open this? Four times?" | [Close the duplicates.](#chapter-5-attack-of-the-clones) |
| "These all belong together." | [Group them.](#chapter-4-herding) |
| "I'd like this to be someone else's problem." | [Turn on the automatic bits.](#chapter-2-letting-go-without-letting-go) |

## Chapter 1: Moving in

Tab Haven isn't on the Chrome Web Store, so you let it in through the side door:

1. `git clone https://github.com/nyimbi/tab-haven.git`
2. Open `chrome://extensions`.
3. Switch on **Developer mode**.
4. Press **Load unpacked** and pick the `tab-haven` folder.

That's the whole ceremony. There's no build step, and you need Chrome 123 or later. A welcome page opens the first time with three things worth knowing and a link into your first tidy-up.

Other Chromium browsers — Edge, Brave, Arc, Vivaldi — should load the same files, since Tab Haven uses no Chrome-only store services; only Chrome itself is tested. Firefox is another engine entirely (no tab groups or side panel APIs), so there is no Firefox build.

### Keeping up

Press **Update** on the dashboard (or find **Updates** under the Library's settings). Tab Haven asks GitHub whether there's anything newer than the copy in your folder and lists what changed. It can't download files for you: run `git pull` in the folder, then press **Reload Tab Haven**. The extension restarts, your tabs, archive and settings stay put, and the page you were on comes back. Reload on its own is handy any time the files have changed.

If you've switched on memory measurement, `manifest.json` has a local edit that can make `git pull` complain. Run `npm run memory:off`, pull, then `npm run memory:on`.

A copy without a `.git` folder (a downloaded zip) can only compare version numbers.

### The tour

| Room | How to get in | What happens there |
|------|---------------|--------------------|
| **Popup** | The toolbar icon (bind a key at `chrome://extensions/shortcuts`) | Quick search, an optional note (fold it open to write one), **Archive this tab** and a snooze picker, with everything else under **Commands** (⌘K) and **More**. On a YouTube page it also offers **Explain this video** and **Save transcript** |
| **Dashboard** | **More > Dashboard** in the popup, or a bound key | Every tab you own, in one honest and slightly alarming table |
| **Side panel** | **More > Open side panel** in the popup | Search, your groups, and a note box that sits beside the page |
| **Library** | **More > Library** in the popup, or **Library** on the dashboard | The archive, triage, snoozed tabs, snapshots, bookmarks, settings |
| **Address bar** | Type `th`, then a space | Search everything without opening anything |

### Around the dashboard

Your tabs come first. Chrome's tab groups appear as coloured sections you can fold, and you can drag tabs (one, or the whole selection) from one to another, or onto **Not in a group** to set them free, with **Undo** if your aim was off. Prefer one flat list? Press **List**. Column headings sort. Choose **Groups first** or **Groups last** to decide which end your groups sit at (the plain list can also mix them in). None of this sorting or folding touches your real tab strip, until you ask: **Apply to tab strip** moves every window's groups to the start (after any pinned tabs) or the end, keeping their order, with **Undo**.

The counts along the top are also the filters: press **Duplicates** to see them, and the button for closing them appears right there. Tick some tabs and a bar floats up from the bottom with **Add to group**, **Archive**, **Snooze**, **Sleep**, **Close** and, under **More**, notes, exports and ungrouping. The occasional machinery (automatic grouping, exports, sorting, rules, the duplicate whitelist, memory) waits behind **Tools**. Tab Haven's own pages stay out of the list unless you ask for them under **View**.

You needn't touch the mouse. Arrow keys move, `x` selects, `e` archives, `g` groups, `Enter` goes there, and `Cmd+K` (or `Ctrl+K`) opens a command box that does nearly everything, including jumping to any tab by name.

It follows your system into dark mode, and on your first visit it offers a short reckoning (so many extra copies, so many tabs untouched for a fortnight) with a button for each. Ask again any time with the command **Where do I stand?**

If you keep your tabs down the side of the window, carry on. Tab Haven cares about tabs, groups and windows, not where Chrome draws them. A sorted group simply reads top to bottom. (The automated tests use tabs along the top.)

### Your first five minutes

1. Open the dashboard.
2. Take the offer to close the extra copies. Enjoy the cheapest victory available.
3. Switch to **List**, click **Last used** until the oldest are on top, and meet the ancients.
4. Select them. **Archive** the maybes and **Close** the what-was-I-thinkings.
5. Open **Tools > Group tabs automatically** and group the survivors by website.
6. Switch on **Auto-sleep** in **Library > Settings** and go make tea.

## Chapter 2: Letting go without letting go

Here's the trick that makes everything else work: a tab doesn't have to be open for you to keep it.

### Sleep: the nap

Sleeping a tab frees its memory but leaves it in its place, title and icon intact. Click it and it wakes up by reloading. Be warned that a half-typed form may not survive the nap.

**Auto-sleep**, in **Library > Settings**, does this for tabs you've ignored for a while (60 minutes unless you say otherwise). It leaves alone the active tab, pinned tabs, tabs making noise, tabs still loading and Chrome's own pages. A second switch sleeps the tabs inside a group you folded away and left folded for a set time (30 minutes by default): useful for a group you are keeping for later.

### Archive: the attic

**Archive** closes the tab and writes down everything worth knowing: title, address, group, window, dates and any note. It stays on your machine, in the **Library**, where one click brings it back, to its old window if that window still exists. Changed your mind two seconds later? The dashboard and Library offer **Undo**. Only web pages and files can go in the attic.

**Auto-archive** is the attic with legs. It's off until you ask for it in **Library > Settings**. Then tabs unused for 14 days (or your own number) quietly move up there. It never takes the active tab, pinned or noisy tabs, sites you've excluded, or the last tab in a window. Press **Preview** first to see who's about to be evicted. The **Archive** page shows what moved this week, and lets you take it back.

### Notes and snooze: messages to your future self

Ever stare at a tab and wonder what past you was up to? Leave a note from the popup (the box under the buttons), the dashboard or the side panel.

Or **snooze** it. The tab vanishes and returns in 3 hours, tomorrow, on Monday or in a week. If Chrome is closed when the moment arrives, the tab waits and comes back the next time Chrome runs.

### Triage: speed dating for old tabs

**Library > Triage** presents the ten tabs you've neglected longest, one at a time. Press `K` to keep (it won't pester you again for a week), `A` to archive, `S` to snooze, `C` to close or `J` to go and look. **Weekly review** deals twenty in the same way. Each card shows the tab's group and a box for your note, and `U` takes back your last verdict (a closed tab is reopened fresh). It's oddly satisfying.

### Snapshots: the safety net

Once a day, and before it closes five or more tabs at a go, Tab Haven takes a picture of your open windows. It keeps the last 30 automatic ones and, counted separately, the last 30 you took yourself. **Reopen** brings one back in new windows without touching what you have open now.

### Color a tab

Two tabs from the same site look identical, which is how things get typed into production. Right-click a tab, choose **Color**, and its icon gets a dot in that color: red, orange, yellow, green, blue, purple, black, or anything from the picker under **Custom**. Older Chrome: **More > Color this tab** in the popup.

The color stays with that tab through reloads and restarts. You can also color by address (**Library > Settings > Color tabs by address**), for example red for every address containing `prod.`, and choose a wash over the whole icon instead of a dot. A color picked on a tab beats the rules. **No color** takes it off.

Four **favorite colors** live in **Library > Settings**, painted on the active tab with `Alt+Shift+1`–`Alt+Shift+4`. Bind the matching **Jump to favorite color** commands at `chrome://extensions/shortcuts` and the same keys (or the dashboard's command box) leap to the next tab showing that color, wrapping around when they run out.

Chrome lets no extension paint the tab itself, so this works on the icon. The first time, it asks for website access. Chrome's own pages and its PDF viewer cannot be colored, and a sleeping tab gets its color when it wakes.

### Subgroups

Chrome's groups cannot hold groups, so Tab Haven fakes the second level. Select some tabs inside a group and choose **Tab groups > New subgroup…** from the tab menu (or **Add to group > New subgroup…** on the dashboard). "Work" gets a neighbour called "Work / API", in the same color.

From then on, collapsing, expanding, recoloring or renaming "Work" does the same to its subgroups, and moving all groups keeps them together. The name is the whole secret: call any group "Work / Docs" and it joins the family. Chrome still shows every label, there is no third level, and two parent groups in one window need different names.

## Chapter 3: Where on earth is that page?

One search box looks through open tabs, the archive, snoozed tabs, your notes and your saved highlights. You'll find it in the popup, side panel and Library, or type `th` and a space in the address bar. If you want your browsing history and bookmarks searched too, press **Include history** or **Include bookmarks** in the Library and say yes when Chrome asks.

### Searching inside pages

Sometimes all you remember is that the article mentioned pangolins. Switch on page text search and Tab Haven saves up to 10,000 characters of each page you load, on your machine, so the pangolin can be found.

It's off by default because it's nosy: it needs access to all websites. Mail and Google sign-in pages are excluded from the start. **Add your bank, health and work sites to that list.** Switching the feature off deletes the saved text.

### "You've already got one of those"

Open a page that's already open elsewhere and the toolbar icon shows `dup` while you're on it. The popup and side panel offer to take you to the original and close the newcomer.

## Chapter 4: Herding

Tab Haven uses Chrome's real tab groups, the coloured, collapsible ones in your tab strip. Automatic grouping needs at least two tabs to start a group, and pinned tabs are above all this.

### Add to group: the hands-on way

Search for something, say `github`, tick the box at the top of the list, then use **Add to group** in the bar that appears. Pick **New group** to name it and choose a colour, or pick a group you already have. One tab is plenty. If your selection is spread across windows, you choose whether to gather it into one or make a group in each. Adding to an existing group moves tabs to that group's window. **Undo** puts everything back where it was. Pinned tabs stay pinned and are left out.

### Merging: too many herds

Three groups called more or less "work"? Tick the group headings (or any tab in each), then press **Merge groups** in the selection bar. Choose whose name and colour survive; every tab of those groups moves in, including ones you didn't tick, and across windows if need be. **Undo** brings the old groups back. From the tab strip, **Tab groups > Merge this window's groups into this one** does it in one move, taking a snapshot first because a menu has no undo button.

### Group by

Under **Tools > Group tabs automatically**, one button brings instant order: group the selected tabs (or the lot) by website, type, age or the start of the title. Groups you already made are left as they are unless you select their tabs.

### Group rules: teach it once

Write a rule and stop sorting the same things forever.

| Match | Try this | And you'll catch |
|-------|----------|------------------|
| Title contains | `invoice` | Anything with "invoice" in the title |
| Title regex | `PROJ-\d+` | Ticket numbers |
| URL contains | `/pull/` | Pull requests |
| URL regex | `docs\.(python\|rust-lang)\.org` | Two sets of documentation |
| Domain | `github.com` | GitHub and its subdomains |

Capital letters don't matter. When two rules want the same tab, the one higher up wins, and the arrow button settles arguments. Leave the group name blank and a domain rule names the group after the website, while other rules use the pattern.

Rules live under **Tools > Group rules**. **Apply now** runs your rules on the selected tabs, or on everything. A rule marked **Auto** also catches pages as they load, but only ungrouped ones, so it won't undo your handiwork. Once a group exists, even a lone newcomer can join it.

Already have some groups and a long tail of loose tabs? Right-click any tab and choose **Group ungrouped tabs**. **By website** makes a group for each site with two or more loose tabs (or adds them to a group already named after that site) and leaves one-offs alone. **All into one group** sweeps the lot into "Other". It works on the window you clicked in, and your existing groups stay as they are.

### Group by topic: ask the robot

**Tools > Group by topic** asks Chrome's built-in model to sort your tabs by subject. It looks at your selected tabs, or else everything that isn't pinned or grouped. It only suggests: you tick what you like, and can ungroup the results afterwards. The model runs inside Chrome, so your tab titles stay home and the extension ships no model of its own.

The catch: Chrome only offers it to [fairly capable computers](https://developer.chrome.com/docs/ai/prompt-api) (about 22 GB of free disk, plus a good GPU or 16 GB of RAM), and downloads it on first use.

### Sorting inside a group

Open **Tools > Sort tabs within groups**, choose one group or all of them, and pick an order: title, website, recently used, longest unused, newest or oldest. The tabs shuffle in your actual tab strip while the groups stay put. **Undo** puts them back. The side panel offers the same orders on each group.

## Interlude: housekeeping that does itself (mostly)

All of these live in the **Library**.

**Cutting the pile.** **Triage > Weekly review** deals twenty old tabs, one card at a time: keep, archive, snooze or close. **Tidy** lists pages that look like copies of each other, pages you're probably done with (search results, sign-in screens, meeting links, receipts) and trails of tabs that opened one another. It also notices when you keep grouping a site by hand and offers a rule for it. Set a tab budget in **Settings** and the toolbar icon warns you when a window goes over.

**Keeping your place.** **Projects** saves a window's tabs and groups under a name, so you can close the lot and bring it back later. **History** undoes recent bulk actions. **Timeline** shows what was open on a given day.

**Keeping copies.** Select text on a page, right-click and choose **Save highlight**. **Settings** can write a backup file every week, keep the text of pages you archive, and sync settings and notes through Chrome. Sync needs the same extension ID on both computers, so it works with the store version, not with a copy loaded from source. **Tidy** can send tabs to Chrome's reading list, and any group can be saved as a plain web page of links.

**The rest.** **Insights** shows the week in numbers and which sites hold the most tabs. **Search by meaning** shows the keyword matches, then asks Chrome's built-in model which of them are actually about what you typed and puts those first, falling back to related words if it will not rank. Where Chrome has no model it says so and shows the keyword matches.

**Explain this video** appears in the popup on YouTube: it asks Google's Gemini, through your own API key, which models and repositories the video names, then links each one to its Hugging Face or GitHub page, and leaves a name unlinked rather than guessing when neither has it. It is off until you add a key in **Settings**, where you also pick the model; an optional GitHub token raises the lookup limit. Results are kept for 30 days, so a second visit to the same video costs nothing; **Run again** asks afresh, and **Copy as Markdown** takes the list away. **Save transcript** writes the video's captions, timestamps and all, to `Downloads/tab-haven/video/`, or a labelled Gemini summary when the video has no captions; the first save asks for access to YouTube and for downloads. Clippings carry the site, the date and time, a word count and a screenshot. In the dashboard, **Pages to a folder** saves every selected page as its own Markdown file, with its pictures, into one folder you can move or zip. To jump back to the tab you were just on, give **Go back to the tab you were just on** a shortcut at `chrome://extensions/shortcuts`.

## Interlude: the right-click shortcuts

Most of this is also a right-click away.

| Right-click | And you can |
|-------------|-------------|
| A tab in the tab strip (Chrome 150 or later) | Archive or snooze it, sort its group, gather every tab from the same website into a group, merge the window's other groups into this one (after taking a snapshot), collapse or expand all groups, or move all groups to the start or end. With several tabs highlighted, archive and snooze take the lot |
| A web page | Save it as Markdown, archive or snooze the tab, sort its group, copy the group's links, collapse or expand every group, allow duplicates of the site, or never auto-archive it |
| A link | Save it to the archive without even opening it |
| The Tab Haven toolbar icon | Open the dashboard, Library or side panel, close duplicates, sleep this window's idle tabs, or (under **All tab groups**) collapse or expand every group |

**Collapse all** and **Expand all** work across every window, so the whole strip folds up or opens out in one go.

A menu can't chat back, so the toolbar icon blinks `ok` or `no` for a couple of seconds. (`no` usually means the tab isn't in a group, or there was nothing to do.) **Close duplicate tabs** doesn't stop to ask, but it takes a snapshot first, in case you were fond of one.

On the tab strip, Chrome tucks these under a Tab Haven entry. Older versions of Chrome simply don't offer that one, and the other menus work as before.

## Chapter 5: Attack of the clones

Tab Haven knows that two addresses can be the same page in a false moustache. It ignores tracking junk (`utm_*`, `fbclid`, `gclid` and friends), `www.`, the order of the parameters and text highlights (`#:~:`). Any other fragment counts, because apps use it to name what you are looking at (`#inbox`, `#/settings`, a sheet's `#gid=`). Two copies of one article at different headings are therefore kept: better a spare tab than a closed one. So does `?ref=`, which some sites use to pick what you see.

When you close duplicates you choose the survivor: the most recent, the oldest, or the pinned or active one. Active and pinned tabs are never closed. Select some tabs first and only those are judged.

Some sites are *meant* to be open twice. Put them on the **Duplicate whitelist** (under **Tools**) and they're left in peace, subdomains and all.

A private tab is never counted as a copy of a normal one.

## Interlude: letting Thuon drive

If you run Thuon on your machine, it can read and act on the tab in front, on sites you have approved. Click **Agent** in the popup to open the control page: allow or revoke the site you were just on, pause everything, and read the log of what was asked.

The rules are strict on purpose. Only pages served from Thuon's address (`127.0.0.1:5111` or `localhost:5111`; you can change the port, but only addresses on your own machine are accepted) may ask. They can look, act, list your approved sites and hit pause. Allowing a site, reading the log or lifting the pause can only be done by you, on Tab Haven's own page. Fields that look like passwords, one-time codes, PINs or card details are never read or typed. That is judged from the field's type, name and label, plus anything that passes the card number check, so a site that disguises a secret field can still fool it: allow only sites you would let Thuon see.

## Chapter 6: Taking it with you

**Opening a list.** On the dashboard, open **Export or open links** and choose a file with one address per line (a Markdown or JSON export works too). The tabs open in the current window, grouped under the file's name unless you untick that. A list longer than 50 asks first, and 500 is the most it opens.

**Export links**, under **Tools**, hands you the addresses of all your tabs, the selected ones, the ones currently shown or a single group. Take them as a plain list, Markdown or JSON, copied to the clipboard or saved to a file. The side panel can copy or save any group, and the Library can export the archive.

For the whole household, **Library > Settings > Backup** saves your settings, archive, notes and snoozed tabs to one file and reads it back. Importing keeps any note you already have for a page, moves snoozed tabs whose time has passed into the archive instead of opening them, and never switches on page text search, auto-sleep, auto-archive or memory measurement behind your back.

### Saving a whole page

Links rot. If you want the words and pictures themselves, save the page as a Markdown file: right-click it and choose **Save page as Markdown**, or choose **More > Save page as Markdown** in the popup. For several at once, tick them on the dashboard and choose **More > Pages to Markdown**, and they arrive in one file. (The dashboard asks for access to websites first.)

You get the title, address and date, then the article or main part of the page: headings, lists, links, tables, quotes, code, pictures and diagrams. It reads the page as it is on screen, so hidden bits, buttons and scripts stay behind. Busy or unusual layouts may need a little tidying.

Pictures land in a folder beside the file, in Downloads: `Otters.md` comes with `Otters-images/`. Keep the two together. The first save asks for two permissions, downloads (to make the folder) and website access (to read pictures hosted elsewhere). Pictures from other sites are fetched without your cookies, and a public page cannot make Tab Haven fetch from your own machine or home network by naming it, so a few pictures behind a login may be left out. Say no and the page still saves, with the pictures it can read tucked inside the file and the rest left as links. Diagrams inside frames, background pictures and video aren't captured. Sleeping tabs need waking first, and Chrome's own pages and PDFs shown in its viewer aren't readable.

## Chapter 7: The bookmark excavation

Remember those bookmarks old enough to have opinions about the previous decade? Go to **Library > Bookmarks**. It asks for bookmark access first. Before your first big dig, export your bookmarks from Chrome's Bookmark manager. Archaeologists take photos too.

**Cleanup** finds extra copies, and bookmarks older than however many years you choose. **Move selected to archive** takes them out of Chrome and keeps them in the attic, and **Undo** puts them back in their folders. **Check listed links** visits up to 500 of them, without cookies, and reports the ones that look dead. It skips addresses on your private network, going by the name and number, though a public site could still redirect to one.

**The organizer** lets you browse and search the folder tree. It can also:

- file bookmarks into folders under **Other bookmarks**, using your group rules
- find folders with nothing in them
- merge same-named folders sitting side by side into the fullest one

You always see the list before anything moves, and nothing happens until you press **Apply ticked**. **Undo** walks back the last ten changes, newest first. Chrome's top-level folders, managed folders and the mirror folder are off limits.

**The mirror** is for people who like a spare. It's off by default. Switch it on and every archived tab is also copied into a **Tab Haven** bookmark folder, filed by group or month. The copies sync wherever your bookmarks do (yes, your phone) and survive removing the extension. Restore or delete an archived tab and its copy goes too, unless you've moved it elsewhere. Notes and dates stay behind in the archive. Switching the mirror off leaves the copies where they are.

## Appendix A: How heavy is that tab?

Chrome won't casually tell an extension how much memory a tab uses. The nearest thing needs the `debugger` permission, which is powerful enough to inspect and control pages. So it's absent unless you go and fetch it, and Chrome won't let an extension ask for it mid-flight:

1. Run `npm run memory:on` and reload the extension.
2. On the dashboard, open **Tools > Memory (debugger, opt-in)** and tick **Show JS heap column**.

Select tabs, press **Measure selected**, then sort by **JS heap**. When you're done, `npm run memory:off` takes the permission away.

Treat the numbers as clues. They count JavaScript memory only, not images or graphics. Tabs from one website may be sharing a figure, so don't add them up. Chrome shows a debugging banner while measuring. Sleeping tabs aren't measured, and internal pages or tabs already being debugged may show `n/a`.

## Appendix B: secret handshakes

| Keys | What they do |
|------|--------------|
| `Alt+Shift+1`–`4` | Color the active tab with favorite color 1–4 (favorites in **Library > Settings**) |
| Jump to favorite color | Leap to the next tab of that color (bind at `chrome://extensions/shortcuts`, or ask the dashboard's command box) |
| `th` + space | Search from the address bar |
| `K` `A` `C` `J` | Triage verdicts |
| `/` and `Esc` | Search the dashboard, then clear it |
| Arrows, `x`, `e`, `g`, `Enter` | Move, select, archive, group and open, on the dashboard |
| `Cmd+K` or `Ctrl+K` | Dashboard command box |
| `U` | Undo a triage verdict |

Chrome allows an extension only four suggested shortcuts, and Tab Haven spends them on the color favorites. Everything else — opening the popup, archive-and-next ("hold your nerve and tap along the strip"), sleeping idle tabs, opening the dashboard or Library, jumping back — is a command waiting for a key: assign yours at `chrome://extensions/shortcuts`. Chrome leaves a shortcut unset when something else has claimed it.

## Appendix C: What it's allowed to do

| Permission | Why it wants it |
|------------|-----------------|
| `tabs` | To read titles and addresses, and to focus, close, sleep and reopen tabs |
| `tabGroups` | To create and name groups |
| `storage`, `unlimitedStorage` | To keep your settings and archive on your machine |
| `alarms` | Auto-sleep, auto-archive, snooze and snapshots |
| `sidePanel` | The side panel |
| `contextMenus` | The right-click menu items |
| `activeTab`, `scripting` | Saving a page as Markdown, copying a group's links, and reading page text if you opt in to that |
| `history`, `bookmarks` | Optional: searching them, and mirroring, cleaning and organizing bookmarks |
| `downloads` | Optional: saved pages and their pictures, video notes, and the weekly backup |
| `readingList` | Optional: sending tabs to Chrome's reading list |
| Website access | Optional: coloring tabs, reading pictures for a saved page, page text search, link checks, saving several pages at once, and the sites you let Thuon use |
| Google, Hugging Face, GitHub | Optional: **Explain this video** and transcript summaries |
| `localhost`, `127.0.0.1` | Where Thuon's page lives, so it can talk to the extension |
| `debugger` | Only if you opt in to memory measurement |

No analytics, no accounts, and no server of its own; your tab list is not sent anywhere. If you allow a site for Thuon, the text of that page goes to Thuon when it asks. Otherwise it makes network requests only when you ask it to: favicons from the address Chrome reports, link checks, the update check (which names the commit you are on and nothing else), pictures fetched for a page you are saving, and the Google, Hugging Face and GitHub lookups behind **Explain this video** and video summaries. None of that runs until the matching feature is switched on and used.

The formal version is in the [privacy policy](PRIVACY.md).

Everything lives unencrypted in your Chrome profile. **Remove the extension and the archive goes with it**, so back up first. Incognito tabs are never archived, snapshotted or indexed.

## Appendix D: The fine print, cheerfully

- Close still means close. If there's any doubt, archive. Snapshots are a net, not a time machine.
- The archive doesn't travel. Settings and notes can sync through Chrome, the mirror syncs links, and the rest moves by backup file.
- There are no CPU or total memory figures, because Chrome's tab APIs don't share them.
- **Explain this video** spends your own Gemini quota: one call per video, kept for 30 days, and nothing is sent until you click it with a key saved. The free tier covers about 8 hours of video a day and needs no billing.
- Age belongs to the page, so two tabs showing the same address share a first-seen date.
- The robot is unproven. Topic grouping has only been tested with a stand-in model, and where Chrome's model is unavailable the button tells you.

## For tinkerers

```sh
npm test                 # logic checks: 296 of them
npm run lint             # ESLint; the shared global scope keeps no-undef off
npm run test:browser     # real browser; needs Python playwright and its Chromium
python3 tests/stress.py  # 400 tabs, every address must survive; TABS=1000 for more
npm run package          # Web Store zip in dist/, without the debugger option or Update button.
                         # The build verifies itself (every referenced file present, no debugger,
                         # no leftover markers) and writes a .sha256 next to the zip.
                         # Needs the system `zip` command (present on macOS and Linux).
npm run store            # Web Store status; "-- publish" releases (needs your own store credentials)
```

The extension has no runtime dependencies; `npm install` is only for the linter. The logic checks cover address cleanup and duplicates, rules, ages, auto-sleep and auto-archive choices, triage and snooze times, search ranking, ordering, export and import, bookmarks, tab colors, subgroups, snapshots, topic grouping, video links, page saving, packaging and the permission toggle. They fail if `manifest.json` still has `debugger` in it, so run `npm run memory:off` before committing.

The browser tests (37 checks) drive the real extension. They cannot accept permission prompts or type in the address bar, and they do not wait around for hourly or daily timers. Those need a human. GitHub Actions runs the lint, the logic checks and the package build (with its self-verification) on every push and pull request.

| File | What's inside |
|------|---------------|
| `shared.js`, `core.js` | Pure logic used everywhere, including the tests |
| `background.js` | Service worker: tab actions, auto-sleep, rules, memory readings, message routing |
| `features.js`, `db.js` | Archive, search, snooze, snapshots, opt-in features and the local database |
| `insights.js`, `habits.js`, `keep.js` | Tidy, history, backup, sync, reading list and the smaller background helpers |
| `menus.js`, `page-markdown.js` | Right-click menus and the page to Markdown converter |
| `agent*.js`, `agent.html`, `thuon-bridge.js` | Agent control for Thuon |
| `video.js`, `video-links.js` | Gemini calls and link resolution for Explain this video and transcript summaries |
| `update-ui.js` | Update check and reload |
| `organizer.js`, `bookmarks-ui.js`, `linkcheck.js` | Bookmark mirror, organizer, folder browser and link checks |
| `dashboard.*`, `popup.*` | The big table and the little window |
| `theme.css`, `palette.js`, `ui.js` | Light and dark colours, the command box and shared page helpers |
| `export-ui.js`, `topics-ui.js`, `sort-ui.js`, `group-ui.js` | Export, topic grouping, sorting and add-to-group |
| `colors.js`, `tab-color.js`, `color.html`, `color.js` | The colored dot and its picker page, favorite colors and jumping between them |
| `subgroups.js`, `subgroup.html`, `subgroup.js` | Subgroup naming and its small dialog |
| `library.*`, `sidepanel.*`, `welcome.html` | Library, side panel and the welcome tour |
| `tools/package.js`, `tools/publish.js` | Store build and release script |
| `tools/memory-permission.js` | Adds or removes the `debugger` permission |
| `tests/` | Logic checks, browser tests and the stress test |
| `eslint.config.js`, `.github/workflows/` | Lint rules and the CI that runs them with the logic checks |
| `docs/research/`, `docs/design/` | Why things are the way they are, and the specs they were built from |

## License

[MIT](LICENSE). Take it, tweak it, keep as many tabs open as you like.
