# Tab Haven privacy policy

Last updated: 23 December 2026

Tab Haven helps you find, group, put to sleep, archive and deduplicate browser tabs. It has no accounts, analytics or advertising, and its developer runs no server for it. Your data is not sent to the developer.

## What it handles

| Data | When | What it is used for |
|------|------|---------------------|
| Titles, addresses, icons and groups of your open tabs | While installed | Listing, searching, grouping, sorting and finding duplicates |
| When a page was first seen and last used | While installed | Showing age, triage, auto-sleep and auto-archive |
| Archived and snoozed tabs, notes, rules and settings | When you, or a rule you switched on, create them | Restoring tabs and applying your choices |
| Snapshots of the addresses in your windows | Automatically (you can switch this off) or when you take one | Getting windows back |
| Browsing history | Only if you grant the optional history permission | Showing matches when you search. Tab Haven does not keep a copy of your history |
| Bookmarks | Only if you grant the optional bookmarks permission | Searching, checking, organizing and mirroring bookmarks |
| Title, address, text and form values of the tab in front | Only on a site you allowed on the Agent page, when Thuon asks. Fields recognised as passwords, one-time codes, PINs or card details are masked | Letting Thuon read the page and act on it |
| Colors you give tabs, with the tab's address, and your color rules | When you color a tab or add a rule | Keeping the color after a reload or restart. Private tabs are not written down |
| Agent log: time, site, request and outcome | When a page asks to use agent control | Showing you what was asked; the last 500 entries are kept |
| Which page opened which, how often you group a site by hand, how many tabs you open each day, recent bulk actions, window names | While installed | Trails, rule suggestions, the weekly digest and undo. Private tabs are not counted |
| Saved projects and highlighted passages | When you create them | Reopening projects and finding passages again |
| Text of web pages | Only if you switch on page text search or offline copies, or ask to save pages as Markdown or copy a group's links | Searching inside pages, or producing the file or list you asked for |

## Where it is kept

Everything Tab Haven saves stays in your Chrome profile on your device. It is not encrypted by Tab Haven. Private (Incognito) tabs are never archived, snapshotted or text-indexed.

Saved page text is removed when you switch page text search off. Text of pages that are neither open nor archived is removed after 90 days.

Removing the extension deletes what it stored. Files you exported, and bookmarks it created, remain until you delete them.

## What leaves your device

* Settings and notes sync: off unless you switch it on. It sends your settings, rules, and notes, with the addresses of the pages they belong to (including pages whose note you deleted), through Chrome sync to your Google account under Google's privacy policy.
* Reading list: tabs you send there are kept by Chrome, and sync if Chrome sync is on.
* Weekly backup: off unless you switch it on. It writes a file to your Downloads folder.
* Search by meaning: your query and the titles of the pages that match it go to the language model built into Chrome, which runs on your device.
* Explain this video: off until you add a Gemini API key. When you click it on a YouTube page, the video's address and the page title go to Google's Gemini API, and the names it returns go to Hugging Face and GitHub to find their pages. The key, the optional GitHub token and the results are kept on this device, never synced; you can view the saved key in Settings. Results are cached for 30 days. **Forget key** in Settings removes the key and the chosen model. Chrome downloads that model itself the first time (a few GB); tab-haven asks before starting that.
* Saving a page as Markdown: its pictures are requested again from the sites that host them, without your cookies (pictures the page itself can already read are read by the page), and written to your Downloads folder. Nothing is sent anywhere else.
* Agent control: what Thuon asks for is handed to the Thuon page on your own machine (`127.0.0.1` or `localhost`). What Thuon does with it after that is up to Thuon and its settings. Nothing is handed over for a site you have not allowed, or while the agent is paused.
* Coloring a tab: the site's icon is fetched again from its own address, without cookies, and redrawn on your device.
* Link checks: when you ask Tab Haven to check bookmarks, your browser contacts those addresses, without cookies, to see whether they still respond.
* Tab lists display each tab's icon from the address Chrome reports for it.
* If you use the bookmark mirror or organizer and have Chrome sync switched on, Chrome syncs those bookmarks with your Google account under Google's privacy policy.
* Exported files and copied lists go only where you put them.
* Saving files: pages, pictures, screenshots, transcripts and summaries are written to your Downloads folder under `tab-haven/`. Saving a transcript reads the page's own captions and sends nothing. Saving a summary sends the video's address to Gemini as Explain this video does. Thuon may ask for a page, a set of pages, a video's notes or text it supplies to be saved; it receives the file path, never the page content. Each such call is recorded on the Agent page.
* A copy loaded from the source code has a button that asks GitHub whether a newer version exists. The request includes the version you are running and nothing about your tabs. The Chrome Web Store version has no such button.

Topic grouping, where available, uses the language model built into Chrome, which runs on your device.

## Sharing and use

Tab Haven does not sell user data or transfer it to third parties. It does not use or transfer it for anything unrelated to the features above, or to judge creditworthiness or for lending. Its use of information received from Chrome follows the Chrome Web Store User Data Policy, including the Limited Use requirements.

## Your choices

Optional permissions are requested only when you use the related feature, and you can withdraw them on the extension's page in Chrome. You can delete archived items and snapshots in the Library, or remove the extension to delete everything it stored.

## Changes and questions

Changes appear on this page with a new date. Ask questions by opening an issue at <https://github.com/nyimbi/tab-haven/issues>. Issues are public, so leave personal details out.
