# Publishing to the Chrome Web Store

Checked 2026-12-05. Quotes are in [sources/chrome-web-store-excerpts.md](../../../sources/chrome-web-store-excerpts.md).

## Decisions

* Disclose data handling and publish a policy, although storage is local: the User Data FAQ requires both.
* Ship a padded 128 px icon (96 px artwork) in the store zip only. The toolbar icon in a source checkout stays full size.
* Strip the git-based Update button from the zip: the store delivers updates.
* Never ship `debugger` in the zip.
* Publish unlisted first.

## Open points

* Registration fee amount, contact email verification and the trader declaration were not stated on the pages read.
* No review time or effect of broad permissions was stated.
* The FAQ's encryption-at-rest wording may or may not be applied to data held only in the browser profile.
* The `tab` context menu type is in the API reference without a version; the extension skill's reference says Chrome 150. Chrome for Testing 159 accepts it.

## Rejected

* Raising `minimum_chrome_version` to 150 for the tab menu: older versions can skip those items.
