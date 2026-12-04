# Excerpts: side panel, omnibox

Retrieved 2026-12-05 through a page reader. Short quotes only; other statements are paraphrase. Chrome documentation is published by Google under CC BY 4.0.

## Side panel

<https://developer.chrome.com/docs/extensions/reference/api/sidePanel>

- Permission `sidePanel`; manifest key `side_panel.default_path`.
- > Opens the side panel for the extension. This may only be called in response to a user action.

## Omnibox

<https://developer.chrome.com/docs/extensions/reference/api/omnibox>

- Manifest key `omnibox.keyword`. Suggestion descriptions are XML: the five predefined entities must be escaped.
- `onInputEntered` dispositions: `currentTab`, `newForegroundTab`, `newBackgroundTab`.

## Prompt API

<https://developer.chrome.com/docs/ai/prompt-api>

- Global object `LanguageModel`; the page lists Chrome 138 for extensions.
- > To trigger the download and instantiate the language model, check for user activation.
- > The Prompt API isn't available in Web Workers for now
- `create()` takes `signal` and `monitor`; `prompt()` accepts a `responseConstraint` JSON Schema.
- Requirements as summarised: Windows 10 or 11, macOS 13+, Linux or Chromebook Plus; 22 GB free; more than 4 GB VRAM, or 16 GB RAM and 4 cores.
