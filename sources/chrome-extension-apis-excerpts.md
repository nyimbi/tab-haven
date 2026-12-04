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
