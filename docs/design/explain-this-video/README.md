# Explain this video: spec and plan

| Field | Entry |
|---|---|
| Status | Built (T1 to T5), 2026-12-23 |
| Date | 2026-12-22 |
| Decision | Add an opt-in feature that takes a YouTube video, asks the Gemini API for the models and repositories it names, and links each one to Hugging Face or GitHub |
| Cost | One API call per video, cached 30 days; about USD 0.14 to 0.81 for a 30-minute video at Flash rates |
| Privacy | Off until a key is entered. On use, the video URL goes to Google, and the names found go to Hugging Face and GitHub. Nothing else leaves the machine |

## Goal

For an AI news video, produce a list of the models, repositories and tools it talks about, each with a short description and a link to the Hugging Face or GitHub page. A reader should be able to go from watching to the actual code in one click, without trusting a language model to invent a URL.

## Non-goals

* Summarising the video, or answering questions about it.
* Videos on sites other than YouTube, live streams that have not finished, private or unlisted videos.
* Papers and blog posts as a separate category. They may appear as unresolved names; they are not linked.
* Analysing anything in the background. Every call follows a click.

## User flow

1. On a YouTube watch page, the popup shows **Explain this video**. Without a key or model set, the button opens Settings instead.
2. The first time, Settings asks for a Gemini API key, lists the models the key can use, and asks which to use. Saving asks Chrome for permission to reach the three hosts.
3. The click sends the video URL and the tab title to Gemini with a JSON schema, asking for the named items. The answer is parsed and validated.
4. Each name is looked up on Hugging Face and GitHub. A link is taken only from an API answer, never built by hand. Unmatched names are kept and marked **No repository found**.
5. The list appears in the library at `#video`, one row per item: name, kind, description, stars or downloads, and an Open link. **Copy as Markdown** and **Run again** sit at the top.
6. Opening the same video later shows the stored list at no cost.

## Contract

### Settings

| Setting | Storage | Synced | Notes |
|---|---|---|---|
| `geminiKey` | `chrome.storage.local`, key `thGeminiKey` | No | Never in `config`; `LOCAL_ONLY` also gains the name as a second guard |
| `geminiModel` | `config.geminiModel` | No (`LOCAL_ONLY`) | Chosen from the live model list, not hardcoded |
| `githubToken` (optional) | `chrome.storage.local`, key `thGithubToken` | No | Raises the search limit from 10 to 30 a minute |

The model picker calls `GET /v1beta/models` with the key and lists entries whose `supportedGenerationMethods` include `generateContent`. If the call fails, the key is wrong or blocked and the message says so.

### Permissions

`optional_host_permissions` gains `https://generativelanguage.googleapis.com/*`, `https://huggingface.co/*` and `https://api.github.com/*`. They are requested from Settings on a click, after the key is saved. No new required permission; no content script on YouTube.

### The Gemini call

`POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key=...`

```json
{
  "contents": [{"parts": [
    {"file_data": {"file_uri": "https://www.youtube.com/watch?v=ID"}},
    {"text": "PROMPT"}
  ]}],
  "generationConfig": {
    "response_mime_type": "application/json",
    "responseJsonSchema": {
      "type": "object",
      "properties": {"items": {"type": "array", "items": {
        "type": "object",
        "properties": {
          "name": {"type": "string"},
          "kind": {"type": "string", "enum": ["model", "repo", "dataset", "tool"]},
          "description": {"type": "string"},
          "quote": {"type": "string"}
        },
        "required": ["name", "kind", "description"]
      }}},
      "required": ["items"]
    },
    "media_resolution": "MEDIA_RESOLUTION_LOW"
  }
}
```

The schema is sent as `responseJsonSchema` (full JSON Schema, in the current REST API); models that still take the older OpenAPI subset get `response_schema` with the same shape. The prompt says: the video is an AI news item; list every model, repository or tool it names, using the name as spoken or shown on screen; one short factual description each, taken from what the video says, not from memory; at most 25 items; no generic terms such as "transformer" or "the model". `media_resolution` is set low to keep the token count down (about 100 tokens a second at low against about 300 at high); it exists only on Gemini 3 and later, so a rejection is retried once without it. If the chosen model refuses a schema entirely, the text reply is parsed for a fenced JSON object instead.

The tab title goes in the prompt as context ("The page title is ..."), not the page body, because reading the page would need a content script and a `youtube.com` host permission.

### Resolving a name

Both lookups use the same normalisation: lower case, strip punctuation, collapse spaces, then compare against the last path segment of the repository id and against the full id.

* Hugging Face: `GET https://huggingface.co/api/models?search={q}&limit=8`. Rank by: exact normalised id or segment (strong), segment with the query's words in order (medium), otherwise none. Ties break on downloads, then likes. Model description prefers `pipeline_tag` plus the first sentence of the card where available; otherwise the model's own description is kept and marked as the video's words.
* GitHub: `GET https://api.github.com/search/repositories?q={q}+in:name&sort=stars&per_page=5`. Same ranking on `full_name`; ties break on stars, then most recent push; archived repositories are still linked but labelled.

A strong or medium match becomes the link. Otherwise the row keeps the name, the video's description and **No repository found**. The same project found on both hosts yields one row with two links, merged by normalised name.

Caps: at most 12 names resolved per video, at most 6 GitHub searches, requests spaced 150 ms apart. The GitHub search limit without a token is 10 a minute, so a burst is impossible by construction. Any 403 or 429 stops further GitHub lookups and marks the remaining rows unresolved rather than failing the whole result.

### Storage

`THDB` gains store `videos`: `{key: videoId, at, model, items}`. Database version goes from 2 to 3; the existing upgrade path creates missing stores, so no migration code is needed. Records older than 30 days are recomputed on open. **Run again** recomputes regardless.

### Errors and states

| State | What is shown |
|---|---|
| No key or model | Settings, with one line saying what is missing. No request is made |
| Host permission not granted | Settings asks for it on a click; the explain button stays disabled |
| Not a YouTube watch page | "This works on YouTube videos." |
| Bad key | The API's message, plus "check the key in Settings" |
| Quota or 429 from Google | The message, plus "try again later"; nothing is cached |
| Private, unlisted or live video | "Google could not read this video" |
| Reply not valid JSON, or no items | "Nothing found in this video"; nothing cached |
| Network failure | The error text; keyword search and the rest of the extension are unaffected |

## Acceptance criteria

1. On a YouTube watch page with a key and model set, one click produces a list of at least one item when the video names one.
2. Every link points at a page the Hugging Face or GitHub API returned for that name. No URL is assembled from strings.
3. A name with no plausible match is shown as an item with no link, not dropped and not guessed.
4. A second visit to the same video makes no Gemini, Hugging Face or GitHub request until the cache expires or **Run again** is pressed.
5. With no key, no model, or no host permission, the feature sends no request at all.
6. The key is absent from every synced payload and from any export or backup file.
7. All new hosts are optional permissions; the install prompt does not change.
8. `npm test` and the browser checks pass, and `docs-qa` reports zero errors.
9. The list renders as semantic markup, with links that have discernible names, and works at 320 px width.

## Spec review, round 1

| Finding | Change |
|---|---|
| v1 trusted the model's URLs | Removed. Links come only from the HF and GitHub APIs; the model supplies names and descriptions |
| Cache keyed by page URL | Keyed by video id, so `youtu.be`, `/shorts/`, `embed`, playlist and timestamp parameters all hit one record |
| Ambiguous names (Gemma against Gemma 3) | Added the tab title to the prompt, normalised matching, and the rule that a wrong link is worse than no link |
| Cost unbounded | One call per video, item cap of 25, 30-day cache, low media resolution |
| Failure of GitHub rate limit would fail everything | GitHub failures degrade rows to unresolved; HF and Gemini results still shown |

## Spec review, round 2

| Finding | Change |
|---|---|
| Key could ride along on the existing settings sync | `keep.js` syncs every config key except `LOCAL_ONLY`. The key now lives outside `config` entirely, and `LOCAL_ONLY` gains the model id. Acceptance criterion 6 and a test were added |
| A hardcoded model name will rot | The model comes from the live list at setup; nothing is hardcoded |
| The video URL input is a preview feature of the API | Recorded as the main external risk, with the fallback spelled out in Risks |
| Empty and duplicate results were unspecified | Merge rule added; duplicates across hosts become one row |
| 320 px and screen reader use were unstated | Acceptance criterion 9 |

## Plan

### T1: pure helpers (`video-links.js`), tests first

`TH.videoId(url)` for `watch?v=`, `youtu.be/`, `/shorts/`, `/embed/`, `/live/`, and `m.` hosts. `TH.parseItems(reply)` unwraps fenced JSON, validates each item (name, kind in the enum, description), caps at 25, de-duplicates by normalised name. `TH.pickCandidate(name, candidates, host)` returns `{id, url, score}` or null. `TH.mergeItems(items)` joins the same project across hosts. `TH.itemsMarkdown(items)`.

Tests in `tests/core.js`: eight URL forms; JSON inside a fence, with a preamble, and malformed; exact against partial matches; an ambiguous name resolving to nothing; cross-host merge; Markdown escaping.

### T2: settings, permissions, key storage

`manifest.json` optional hosts; a Settings section with key, model list, optional token and a test button; `chrome.storage.local` for secrets; `LOCAL_ONLY` updated; `keep.js` test that the synced text has no key. No network before the permission is granted.

### T3: service worker (`video.js`)

Handlers `videoExplain` and `videoGet`, merged into `FEATURES`. `videoExplain` validates the key, model and permission; calls Gemini; parses; resolves through HF and GitHub with the caps; writes the cache; returns `{items, cached, error}`. `fetchJson` is injectable so the error mapping can be tested without the network.

Tests: key absent, permission absent, 401, 429, unreadable video, schema rejection and retry, non-JSON reply, GitHub stop-on-403, cache hit does no fetch.

### T4: the view

`views.video` in `library-more.js`: rows, badges, counts, Open links, **Copy as Markdown**, **Run again**, cache age. Popup button on YouTube watch pages that opens `library.html#video`. Empty, loading and error states.

### T5: docs and checks

`PRIVACY.md` (three hosts, what is sent, what is stored, the key), `README.md`, this note updated with what shipped, `CHROMEWEBSTORE.md` permission justification (local file). Browser checks: the settings field round trips; on a non-video tab the message appears; with no key the explain path opens Settings and makes no request.

### T6: not in v1

Papers and blog posts with an arXiv or vendor link; multi-video requests; transcript-only mode using Chrome's built-in model, which would need a transcript source that YouTube no longer offers reliably without automation.

## Plan review, round 1

| Finding | Change |
|---|---|
| A database bump could disturb existing stores | Existing upgrade path creates only missing stores; version 2 to 3 adds `videos` and leaves the rest alone. Stated, with a check that existing data survives |
| GitHub unauthenticated search at 10 a minute | Cap at 6 searches per video, space requests, and stop cleanly on 403 |
| Schema support differs by model and API version | Retry without `mediaResolution`; parse a fenced JSON reply when the schema is refused |
| Popup cannot show a long list | Results live in the library view; the popup button opens it |
| Tests would need the network | `fetchJson` injected; no network in `npm test` |

## Plan review, round 2

| Finding | Change |
|---|---|
| The key would be read by the settings loader and echoed into the page | The key field is populated from `storage.local` separately, is `type=password`, and is never rendered in a synced or exported payload |
| Model list is paginated and may include non-chat models | Follow `nextPageToken` up to 3 pages; filter on `generateContent`; hide embedding models |
| A video with no items would be cached forever | Nothing is cached on an empty or failed reply |
| Merging could hide a second, different repository with the same name | Merge only when host and normalised name agree; otherwise two rows with a **similar name** note |
| The cost estimate could be wrong on a long video | The settings line shows the measured token count after the first call, so the user sees what it cost before trusting the estimate |

## Risks and open decisions

1. **The YouTube URL input is a preview.** If Google withdraws it, the only alternative is uploading the file to the Files API, which means downloading the video, which the YouTube terms do not allow. The feature would then stop. This is the largest external risk.
2. **Key custody.** A key in `chrome.storage.local` is readable by anything with access to the profile. That is acceptable for a personal tool and should be said plainly in Settings.
3. **Free tier quota.** The free tier allows 8 hours of YouTube video a day. Paid keys have no such cap.
4. **Model churn.** Removing the hardcoded model moves the churn to the picker, where a retired model shows as a validation error, not a broken build.
5. **Open:** whether to resolve arXiv papers in v1. Recommendation: no, because the GitHub and HF lookups already cover the common case and a third host doubles the failure modes.
6. **Open:** whether the popup button or a right-click entry is the better trigger. Recommendation: popup, with a menu entry later if it is used.

## Sources

* Gemini API, video understanding: <https://ai.google.dev/gemini-api/docs/video-understanding>
* Gemini API, structured output: <https://ai.google.dev/gemini-api/docs/structured-output>
* Gemini API, pricing: <https://ai.google.dev/gemini-api/docs/pricing>
* Hugging Face Hub API: <https://huggingface.co/docs/hub/api>
* GitHub REST, search repositories: <https://docs.github.com/en/rest/search/search>

Copies of the four pages that carried the facts above are archived under `sources/video-models/` (gitignored, on the publisher's machine), listed in `sources/INDEX.md`. The Hugging Face hub page renders by script and could not be archived as text; its endpoint was checked by hand and the search parameters used here (`search`, `limit`) are the ones the API takes.

## What shipped, and where it differs from the plan

* `video-links.js` holds every pure part: video ids, parsing the reply, matching an API answer, the request body, error codes and the resolution loop. It is loaded by the service worker, the library page and the popup, and tested in node with no browser.
* `video.js` is the service-worker half and adds `videoExplain`, `videoGet` and `videoModels` to the features map.
* The key, the chosen model and the optional GitHub token are all in `chrome.storage.local`. The plan put the model in `config` with `LOCAL_ONLY`; config only stores booleans, numbers and arrays, so a string would have been discarded by the sanitiser. Keeping all three secrets away from config is simpler and closes the sync risk without touching `keep.js`.
* `library.js` renders the settings section. The key is saved before the permission ask, so a refused or failed prompt cannot lose it, and **Show saved key** reveals it on request (password field by default, cleared when you leave Settings). The model list comes from the service worker.
* The library gained a `hashchange` listener: a same-tab link to `library.html#video` (as opposed to a new tab from the popup) previously left the view where it was.
* The database moved to version 3 for the `videos` store; the existing upgrade path creates missing stores only.
* Tests: twelve node checks over the helpers, including the GitHub stop-on-403 rule, and one browser check that walks the no-key, Settings link and not-a-video paths without any network call.
