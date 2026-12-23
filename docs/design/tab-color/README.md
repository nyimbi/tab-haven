# Color a tab

## Spec

**Goal.** Right-click a tab, pick a color, and that tab is recognisably that color. Addresses can be given colors by rule, so two tabs of one site (production, staging) look different.

**Substrate.** No Chrome API colors a tab. The favicon can be redrawn by a script injected into the page. That needs access to the site, does not work on Chrome's own pages or its PDF viewer, and has to be applied again after a reload or navigation. The tab context menu needs Chrome 150 or later.

**Behaviour.**

- Tab menu: Color > Red, Orange, Yellow, Green, Blue, Purple, Black, Custom…, No color. Several highlighted tabs are colored together. The popup offers the same choice, for older Chrome.
- The mark is a dot in the corner of the site's own icon, or a wash over the whole icon (one setting for all). Any `#rrggbb`.
- A choice made on a tab belongs to that tab. It survives reload, navigation and browser restart.
- Rules on the color page (linked from Library settings): text or regular expression matched against the address, and a color. The first match wins. A color chosen on the tab beats every rule.
- No color restores the site's own icon at once, without reloading.
- Website access is asked for on first use. Without it only the current page can be marked, until it navigates. <!-- docs-qa: ignore SLOP010 reason="navigation is the domain term" -->
- A tab that cannot be marked (Chrome pages, sleeping tabs) reports failure; a sleeping tab is marked when it wakes.

**Acceptance.** Browser tests read the tab's `favIconUrl` pixels: menu choice, custom hex, rule, override over rule, reload, a page that rewrites its own icon, a cross-origin icon, a site with no icon, No color.

**Non-goals.** Coloring the tab background or title; syncing colors between computers.

## Plan

1. `shared.js`: `colorFor(url, tabChoice, rules)`, pure, with unit tests.
2. `tab-color.js` (injected): draws the mark, watches the page's icon links, keeps the originals so No color can put them back.
3. `colors.js` (service worker): stores choices, reads the icon there (so cross-origin icons do not taint the canvas), applies on `tabs.onUpdated`, on rule change and at startup.
4. `menus.js`, `popup.*`, dashboard rules form.
5. README, privacy policy, store notes.

Rollback: revert; reloading a tab restores its icon.

## Review log

1. First design (a one-tab group) was replaced by the icon mark at the owner's choice: it works on tabs inside groups and allows any color.
2. From the sample code the owner supplied: kept the dot and wash styles and the observer for pages that change their icon. Not kept: a script on every site from install (`<all_urls>`), deleting the page's icon links (No color then needed a reload), and per-site or per-address choices only (two tabs on one address could not differ).
3. Plan: per-tab choices are keyed by tab id and also saved with the address, because tab ids change on restart.
4. Build: No color puts the page's own picture back as a stand-in until the page next changes its icon. Restoring only the link did nothing where the icon could not be downloaded again, which the browser tests showed.
