# Chrome Web Store: excerpts

Retrieved 2026-12-05. Short quotes from Google's developer documentation (CC BY 4.0).

## https://developer.chrome.com/docs/webstore/register

> Before you can publish items on the Chrome Web Store, you must register as a CWS developer and pay a one-time registration fee. You must provide a developer email when you create your developer account; here are some tips about which email to choose:

> After an account is created, you cannot change its email address. If you need to change an email address, you'll need to create a new account and transfer your Chrome Web Store items to it. To transfer an item, use this form.

## https://developer.chrome.com/docs/webstore/program-policies/two-step-verification

> To ensure the security of Chrome Web Store accounts, 2-Step Verification is required for all developer accounts prior to publishing an extension or updating an existing extension. Developers can activate 2-Step Verification for their Google accounts here. More information on Google's 2-Step Verification features can be found here.

## https://developer.chrome.com/docs/webstore/images

> Only the store icon and at least one screenshot are mandatory.

> The actual icon size should be 96x96 (for square icons); an additional 16 pixels per side should be transparent padding, adding up to 128x128 total image size. For details, see Icon

> 1280x800 or 640x400 pixels

## https://developer.chrome.com/docs/webstore/publish

> Note: The maximum supported file size for an extension package is 2GB. Zip files larger than 2GB will be rejected.

> Key point: Once the review is complete, you will have up to 30 days to publish. After that period expires, the staged submission will revert to a draft which will have to be submitted again for

## https://developer.chrome.com/docs/webstore/cws-dashboard-privacy

> You must disclose how your extension collects and uses user data. These disclosures include:

> Add a link to the privacy policy for your extension. The policy should include how data is collected, used, and disclosed. See the User Data FAQ for details.

## https://developer.chrome.com/docs/webstore/program-policies/user-data-faq

> Yes. Extensions are required to disclose how they handle user data, even when data is processed or stored locally on a user's device and is not transmitted to external servers or third parties.

> Yes. This policy requires all Products that handle user information to post a privacy policy. Users may not easily be able to tell which apps or extensions save information locally or transmit it back to their servers. Your privacy policy, however, may not need to be long or

> Extensions must transmit user data over a secure connection (e.g. HTTPS, WSS) and stored at rest using a strong encryption method such as RSA or AES. You should not use any

## Web Store API (v2)

### https://developer.chrome.com/docs/webstore/using-api

> The API can not create new items. Upload the first version of your extension in the Developer Dashboard and fill out the Store listing and Privacy tabs. After that, you can

> If the response's uploadState is IN_PROGRESS, poll fetchStatus until the upload has finished.

> Items are always published with the existing visibility settings. If you have manually changed the settings in the Developer Dashboard, you won't be able to publish using the API until you have manually published with the new visibility

> Send the ZIP file as the request body to the /upload/ URI. The method takes no other parameters.

### https://developer.chrome.com/docs/webstore/api/reference/rest/v2/publishers.items/publish

> The item will be submitted for review unless skipReview is set to true, or the item is staged from a previous submission with publishType set to STAGED_PUBLISH.

### https://developers.google.com/identity/protocols/oauth2

> external user type and a publishing status of "Testing" is issued a refresh token expiring in 7 days, unless the only OAuth scopes requested are a subset of name, email address, and user profile (through the
