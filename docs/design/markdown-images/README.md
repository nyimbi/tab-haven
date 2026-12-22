# Saving pictures and diagrams with a page

## Spec

**Goal.** A page saved as Markdown carries its pictures and diagrams, so it still reads when the site is gone.

**Before.** `page-markdown.js` linked to web images, dropped those without alt text, and skipped `svg` and `canvas`.

**Behaviour.**

- Pictures are files in `<page>-images/` beside `<page>.md` in Downloads, named by a hash of their content, so a later save never changes an older copy. The Markdown refers to them as `![alt][img-xxxx-1]` with the paths at the end; `xxxx` comes from the page address, so pages joined into one file do not collide.
- Without the optional `downloads` permission, the data sits in the file (`[img-xxxx-1]: data:image/...`).
- Saved: `img` (including `picture` and lazy `data-src`), inline `svg`, `canvas`.
- Left out: pixels of 2px or less, and pictures or drawings smaller than 48px on a side that have no description.
- A picture that cannot be read keeps its web address. So does anything over 5 MB, or past 30 MB per page.
- Saving asks for `downloads` and website access (to read pictures hosted on another site). Declining still saves the page.

**Acceptance.** The browser test saves a page with a local image, an image from another origin, an image without alt text, a CSS-styled SVG, a canvas, a tracking pixel and a broken image.

**Not covered.** Diagrams inside frames, CSS background images, video.

## Plan

1. `tests/e2e.py`: fixtures and assertions, seen failing.
2. `page-markdown.js`: `thPageMarkdown` becomes async, collects pictures during the walk, reads what the page itself may read, returns `{markdown, images}`.
3. `features.js` `pageMarkdown`: fetches the rest from the worker, writes the files with `chrome.downloads`, appends the definitions.
4. `menus.js`, `popup.js`: ask for website access as the first step of the click.
5. README, privacy policy, store notes.

Rollback: revert the commit; no stored data changes.

## Review log

1. Spec: first chose one file with embedded data. Changed to a folder at the owner's request; embedding stays as the fallback. A zip was rejected (needs unpacking).
2. Spec: added size limits and the icon and pixel rules.
3. Plan: the worker fetch is needed because the page cannot read most other-origin images.
4. Plan: labels derived from the address, because the dashboard joins several pages.
