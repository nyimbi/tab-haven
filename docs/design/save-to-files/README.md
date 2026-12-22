# Save to files: transcripts, summaries, and pages with pictures

| Field | Entry |
|---|---|
| Status | Built (T1 to T5), 2026-12-23 |
| Decision | Tab Haven writes what it reads to ordinary files: a video's transcript or a Gemini summary of it, and the text and pictures of any set of tabs. Thuon can ask for all of it through the agent. |
| Where files go | `Downloads/tab-haven/` (video notes in `video/`, page sets in `saved/<stamp>/`, text from Thuon in `from-thuon/`) |
| Permissions | No new install-time permission. Downloads is already optional. YouTube access is requested on the click that saves a transcript |

## Goal

Make what Tab Haven can already see easy to keep, for a person at the popup and for Thuon through the agent:

1. Save a YouTube video's transcript, with timestamps, when captions exist.
2. Otherwise save a Gemini summary of the video, clearly labelled as a summary, not a transcript.
3. Save the text and pictures of one tab, several tabs, or every tab, into one folder that can be read offline: one Markdown file per page, its pictures beside it, and an index.
4. Let Thuon ask for any of these, and get back a path, never page content.

## Non-goals

* Downloading the video or its audio.
* Saving from pages Chrome will not let an extension read.
* Overwriting an earlier save. Every file is new, by folder stamp or `uniquify`.
* Transcripts for other video sites.

## Behaviour

### Video notes

The popup gains **Save transcript** on YouTube pages. On the click it asks for access to `https://www.youtube.com/*` if not already granted, then:

1. Reads the page. In the page's own world it takes the captions track from the player response when one is advertised, else clicks the page's own **Show transcript** control and reads the segments. Either way it returns `{t, text}` lines, or a refusal.
2. With no captions, and a Gemini key and model set, it asks Gemini for a summary of about 250 words plus the main claims, and labels it as Gemini's summary, not a transcript.
3. With neither, it says why and writes nothing.
4. Writes `Downloads/tab-haven/video/<stamp>-<videoId>-<slug>.md`: title, source link, date, then Summary (if any) and Transcript (if any).

Reading the transcript uses the page as it stands. If YouTube changes its player markup, the captions route and the panel route are both named in the file so the failure is easy to find.

### Page sets

The dashboard already has checkboxes, **Select all shown**, and **Pages to Markdown**, which joins everything into one file. It gains **Pages to a folder**:

* each page becomes `<nn>-<slug>/<title>.md` plus `<title>-images/`, written under `tab-haven/saved/<stamp>/`;
* picture references inside each file are relative to that file, so the folder can be moved or zipped and still opens correctly;
* `index.md` lists title, relative path and source address;
* a page Chrome will not read is reported and skipped; the rest still save;
* at most 50 tabs per run.

### Thuon

Four agent ops, all logged and all refused while the agent is paused:

| Op | What it saves | Who may call it | Guard |
|---|---|---|---|
| `save_page` | the front tab, text and pictures | trusted Thuon origin | the site must be allowed, as for reading |
| `save_video` | the front tab's transcript or summary | trusted Thuon origin | the site must be allowed |
| `save_pages` | named tabs, or all | trusted Thuon origin and Tab Haven's own pages | 50 tabs, web pages only, no content returned |
| `save_text` | text Thuon supplies | trusted Thuon origin | 1.5 MB, name sanitised into `from-thuon/` |

`save_pages` is the one widening of the agent policy: Thuon may ask for tabs it cannot read. It receives paths and counts only; the files stay on the machine, and the agent log records the call.

## Acceptance criteria

1. Three selected tabs produce three Markdown files, their image folders and an index under one stamped folder, and every picture link in the files opens.
2. A tab Chrome will not read is listed as failed; the other pages still save.
3. On a video with captions, Save transcript writes timestamped lines. With no captions and a key, it writes a labelled summary. With neither, it explains and writes nothing.
4. `save_page`, `save_pages`, `save_video` and `save_text` are refused without trust, without the site allowed (the first two), or while paused; each success returns only a path and counts.
5. File and folder names are sanitised: no separators, no leading dots, no traversal.
6. No new permission is asked at install; YouTube access is requested in the click.

## Spec review, round 1

| Finding | Change |
|---|---|
| A new Save view in the library duplicated the dashboard's selection | Reuse the dashboard: its checkboxes, filters and Select all shown already cover one, several or all tabs. Added a folder variant instead of a new view |
| Picture links would break once files are nested | The save path and the link inside the document are now separate: download to `dir/images`, link as `images/` |
| A 50-tab run could write hundreds of downloads | Existing per-page picture cap and total budget apply; the run is capped at 50 tabs |
| Two writers could collide | A stamped folder per run, `uniquify` on every download, and picture names from content hashes |

## Spec review, round 2

| Finding | Change |
|---|---|
| Agent policy says only the active tab | `save_pages` is allowed only for trusted origins and own pages, returns no content, and is logged. Stated explicitly as the one widening |
| A Gemini summary must not be mistaken for a transcript | The file heading calls it a summary, not a transcript |
| Paused agent could still write files | All four ops honour the pause switch |
| Huge markdown in a data URL | 1.5 MB cap with a clear refusal |

## Plan

* **T1, pure parts** in `video-links.js`: `safeName`, `fileStamp`, `notesMarkdown`, `summaryRequest`. Node tests for each.
* **T2, saving pages** in `features.js`: `downloadText`, `pageMarkdown(tabId, folder)` and `withPictures(..., folder)` with relative links, `savePages`. Dashboard button plus a permission ask in the click.
* **T3, video notes** in `video.js`: `grabTranscript` injected into the page, `extractTranscript`, `videoSave` with the summary fallback. Popup button, permission ask in the click.
* **T4, Thuon** in `agent.js`: the four ops, pause honoured, one log line each.
* **T5, checks**: node tests, a browser check that saves two local pages into a folder and reads the files back, a check that a non-video tab refuses, a check that `save_text` from an extension page writes a file.

## Plan review, round 1

| Finding | Change |
|---|---|
| Downloading text from the service worker needs a URL | Encoded `data:` URL, capped; the same mechanism the image saver already uses |
| Injected transcript code cannot see page globals from the isolated world | The extractor runs in the page's own world with `world: 'MAIN'` |
| Captions alone are unreliable | Panel route as a second attempt, with a deadline |
| An image whose download fails would leave a broken link | Existing fallback keeps the data or the address in the file |

## Plan review, round 2

| Finding | Change |
|---|---|
| `save_text` could write anywhere with a crafted name | Sanitised to letters, digits and hyphens, fixed folder, no path separators |
| Index links with spaces break Markdown | Relative paths are URL-encoded in the index |
| A download failure after the page is read loses the work | The error names the page; other pages continue |
| The popup closes before a long save finishes | The save runs in the worker; the popup reports the start and the file arrives in Downloads |

## What shipped

* **Metadata on every clip**: title, source address, website (host), saved date and time to the minute, word count, and the page text. `page-markdown.js` writes the header; no caller assembles it.
* **Screenshot**: `captureShot` raises the tab, calls `chrome.tabs.captureVisibleTab`, and puts the previously active tab back. The png is written into the page's image folder and referenced after the metadata. A batch takes screenshots only up to 12 tabs, so a fifty-tab run does not flip through fifty tabs; the index says when they were skipped. In the headless test browser the capture is refused, so the browser check accepts either outcome; on a normal Chrome window it works.
* **Pictures inside a saved folder** are downloaded to `<page>/<title>-images/` and linked as `<title>-images/...`, relative to the file.
* **Agent ops**: `save_page`, `save_video`, `save_pages`, `save_text`; all refuse while paused; the first two require the site to be allowed, the last two are for trusted Thuon or Tab Haven's own pages; `save_text` names go through `safeName`, so a crafted name cannot leave `from-thuon/`. None returns page content.
* **Tests**: five node checks over the new helpers, and one browser check that saves two local pages, decodes the downloaded files, checks the metadata, relative picture links and index, confirms a non-video refuses, and confirms `save_text` sanitises a traversal name.
* **Not covered by the checks**: a real YouTube transcript (the test site has neither the player nor captions), the summary fallback against a live key, and a screenshot in a headless window.
